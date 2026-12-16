import { db } from "@/lib/db";
import { logger } from "@/lib/log";
import { isFeatureEnabled } from "@/lib/feature-flag";
import { decodeInvoice } from "@/lib/bitlab/bolt11";
import { getLndConfig, type LndConfig } from "@/lib/bitlab/lnd";
import { captureBusinessWarning } from "@/lib/obs/sentry";
import { lndRouterSend } from "./rewards-lnd";

const log = logger("lightning-rewards");

/* ============================================================
 * sendReward: P4, REAL Lightning payment to an invoice provided
 * by the learner. Strictly isolated from simulated sats (`User.sats`,
 * `WalletTransaction`). Never mix the two accounting flows
 * (GandalNexus manifesto, strict-separation section).
 *
 * Stacked guards, each must pass for a real sat to leave the
 * LND node:
 *   1. Feature flag `lightning.rewards` (per user or global).
 *   2. LND configured (LND_REST_URL + LND_MACAROON_HEX).
 *   3. `LND_SEND_REWARDS_LIVE=1` (explicit kill-switch: allows a
 *      dry-run in staging without touching real sats).
 *   4. bolt11 invoice decodable, non-mainnet, amount ≤ cap.
 *
 * Always creates a LightningReward row (ops traceability). Status:
 *   - PENDING: created, LND not yet called.
 *   - PAID: LND returned a preimage.
 *   - FAILED: LND returned an error OR a guard blocked the flow.
 *
 * ⚠️ Always log via `logger("lightning-rewards")` and NEVER
 * use `logger("bitquest")` or `logger("audit")` for these events
 * (strict separation of sim vs real logs).
 * ============================================================ */

/** Per-invoice cap. */
const DEFAULT_MAX_MSAT = 100_000_000; // 100 000 sats

/**
 * Rolling cap per user. The window covers PAID + PENDING
 * (anti-race defense: an in-flight payment counts in the envelope as long
 * as it is not marked FAILED). An LND incident therefore stays bounded by
 * these caps even if a code bug calls sendReward() in a loop.
 */
const DEFAULT_MAX_DAILY_MSAT = 50_000_000; // 50 000 sats / 24h
const DEFAULT_MAX_WEEKLY_MSAT = 200_000_000; // 200 000 sats / 7d

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

export interface SendRewardInput {
  userId: string;
  invoiceBolt11: string;
  /** Free-form context (JSON): questCode, triggeredBy, etc. */
  context?: Record<string, unknown>;
  /** Per-invoice cap override (default DEFAULT_MAX_MSAT). */
  maxMsat?: number;
  /** 24h rolling cap override (default DEFAULT_MAX_DAILY_MSAT). */
  maxDailyMsat?: number;
  /** 7d rolling cap override (default DEFAULT_MAX_WEEKLY_MSAT). */
  maxWeeklyMsat?: number;
}

export type SendRewardStatus = "PAID" | "FAILED";

export interface SendRewardResult {
  status: SendRewardStatus;
  rewardId: string;
  amountMsat: number;
  feeMsat: number | null;
  preimageHex: string | null;
  failureReason: string | null;
}

/** Stable error codes (for tests + UI). */
export const SendRewardFailure = {
  FLAG_DISABLED: "FLAG_DISABLED",
  LND_UNCONFIGURED: "LND_UNCONFIGURED",
  LIVE_MODE_OFF: "LIVE_MODE_OFF",
  INVOICE_INVALID: "INVOICE_INVALID",
  INVOICE_MAINNET: "INVOICE_MAINNET",
  INVOICE_NO_AMOUNT: "INVOICE_NO_AMOUNT",
  INVOICE_OVER_CAP: "INVOICE_OVER_CAP",
  INVOICE_OVER_DAILY_CAP: "INVOICE_OVER_DAILY_CAP",
  INVOICE_OVER_WEEKLY_CAP: "INVOICE_OVER_WEEKLY_CAP",
  LND_ERROR: "LND_ERROR",
  LND_NO_PREIMAGE: "LND_NO_PREIMAGE",
} as const;
export type SendRewardFailureCode =
  (typeof SendRewardFailure)[keyof typeof SendRewardFailure];

/** Checks the live env kill-switch (inlined for mockability). */
function isLiveModeEnabled(): boolean {
  return process.env.LND_SEND_REWARDS_LIVE === "1";
}

/**
 * Triggers a Lightning reward payment. Always creates a
 * `LightningReward` row even if a guard refuses the payment: it
 * materializes the attempt in the separate audit.
 */
export async function sendReward(input: SendRewardInput): Promise<SendRewardResult> {
  const { userId, invoiceBolt11 } = input;
  const maxMsat = input.maxMsat ?? DEFAULT_MAX_MSAT;
  const maxDailyMsat = input.maxDailyMsat ?? DEFAULT_MAX_DAILY_MSAT;
  const maxWeeklyMsat = input.maxWeeklyMsat ?? DEFAULT_MAX_WEEKLY_MSAT;
  const context = input.context ?? {};
  const contextJson = JSON.stringify(context);

  // Guard 1: feature flag
  const flagOn = await isFeatureEnabled("lightning.rewards", userId);
  if (!flagOn) {
    return failReward(userId, invoiceBolt11, 0, contextJson, SendRewardFailure.FLAG_DISABLED);
  }

  // Guard 2: decodable invoice + non-mainnet
  let amountMsat: number;
  try {
    const decoded = decodeInvoice(invoiceBolt11);
    if (decoded.network === "mainnet") {
      return failReward(
        userId,
        invoiceBolt11,
        0,
        contextJson,
        SendRewardFailure.INVOICE_MAINNET,
      );
    }
    if (decoded.amountMsat === null || decoded.amountMsat <= 0) {
      return failReward(
        userId,
        invoiceBolt11,
        0,
        contextJson,
        SendRewardFailure.INVOICE_NO_AMOUNT,
      );
    }
    amountMsat = decoded.amountMsat;
  } catch {
    return failReward(userId, invoiceBolt11, 0, contextJson, SendRewardFailure.INVOICE_INVALID);
  }

  // Guard 3: per-invoice cap
  if (amountMsat > maxMsat) {
    return failReward(
      userId,
      invoiceBolt11,
      amountMsat,
      contextJson,
      SendRewardFailure.INVOICE_OVER_CAP,
    );
  }

  // Guard 3b: 24h rolling cap (PAID + PENDING)
  const now = Date.now();
  const dailySinceMsat = await sumRewardsSince(userId, new Date(now - DAY_MS));
  if (dailySinceMsat + amountMsat > maxDailyMsat) {
    return failReward(
      userId,
      invoiceBolt11,
      amountMsat,
      contextJson,
      SendRewardFailure.INVOICE_OVER_DAILY_CAP,
    );
  }

  // Guard 3c: 7-day rolling cap
  const weeklySinceMsat = await sumRewardsSince(userId, new Date(now - WEEK_MS));
  if (weeklySinceMsat + amountMsat > maxWeeklyMsat) {
    return failReward(
      userId,
      invoiceBolt11,
      amountMsat,
      contextJson,
      SendRewardFailure.INVOICE_OVER_WEEKLY_CAP,
    );
  }

  // Guard 4: LND configured
  const lnd = getLndConfig();
  if (!lnd) {
    return failReward(
      userId,
      invoiceBolt11,
      amountMsat,
      contextJson,
      SendRewardFailure.LND_UNCONFIGURED,
    );
  }

  // Guard 5: live kill-switch
  if (!isLiveModeEnabled()) {
    return failReward(
      userId,
      invoiceBolt11,
      amountMsat,
      contextJson,
      SendRewardFailure.LIVE_MODE_OFF,
    );
  }

  // All guards passed: persist PENDING, then attempt the LND payment.
  const row = await db.lightningReward.create({
    data: {
      userId,
      invoiceBolt11,
      amountMsat,
      status: "PENDING",
      attemptContext: contextJson,
    },
  });

  log.info({ userId, rewardId: row.id, amountMsat }, "lightning reward dispatching to LND");

  const outcome = await payViaLnd(lnd, invoiceBolt11);
  if (!outcome.ok) {
    await db.lightningReward.update({
      where: { id: row.id },
      data: { status: "FAILED", failureReason: outcome.reason },
    });
    log.warn({ userId, rewardId: row.id, reason: outcome.reason }, "lightning reward failed");
    // LOT 31: capture in Sentry: an LND failure after passing
    // all guards (flag, caps, live-mode) is abnormal and
    // deserves ops inspection.
    captureBusinessWarning(
      "lightning reward LND failure",
      { scope: "lightning-rewards", outcome: "LND_FAILURE" },
      { userId, rewardId: row.id, reason: outcome.reason, amountMsat },
    );
    return {
      status: "FAILED",
      rewardId: row.id,
      amountMsat,
      feeMsat: null,
      preimageHex: null,
      failureReason: outcome.reason,
    };
  }

  const updated = await db.lightningReward.update({
    where: { id: row.id },
    data: {
      status: "PAID",
      preimageHex: outcome.preimageHex,
      feeMsat: outcome.feeMsat,
      paidAt: new Date(),
    },
  });
  log.info(
    { userId, rewardId: row.id, amountMsat, feeMsat: outcome.feeMsat },
    "lightning reward paid",
  );
  return {
    status: "PAID",
    rewardId: updated.id,
    amountMsat,
    feeMsat: outcome.feeMsat,
    preimageHex: outcome.preimageHex,
    failureReason: null,
  };
}

/**
 * Sum in msat of PAID or still-PENDING rewards issued by `userId`
 * since `since`. Used to apply the 24h / 7d rolling caps.
 * PENDING is included to prevent a bug or attack from forcing N concurrent
 * sendReward() calls before any flips to PAID.
 */
async function sumRewardsSince(userId: string, since: Date): Promise<number> {
  const agg = await db.lightningReward.aggregate({
    _sum: { amountMsat: true },
    where: {
      userId,
      status: { in: ["PAID", "PENDING"] },
      createdAt: { gte: since },
    },
  });
  return agg._sum.amountMsat ?? 0;
}

/**
 * Records a failure in `LightningReward` and returns the normalized
 * result. Used by each guard to materialize the attempt
 * in the audit (never a silent guard).
 */
async function failReward(
  userId: string,
  invoiceBolt11: string,
  amountMsat: number,
  contextJson: string,
  code: SendRewardFailureCode,
): Promise<SendRewardResult> {
  const row = await db.lightningReward.create({
    data: {
      userId,
      invoiceBolt11,
      amountMsat,
      status: "FAILED",
      failureReason: code,
      attemptContext: contextJson,
    },
  });
  log.warn({ userId, rewardId: row.id, code, amountMsat }, "lightning reward blocked");
  return {
    status: "FAILED",
    rewardId: row.id,
    amountMsat,
    feeMsat: null,
    preimageHex: null,
    failureReason: code,
  };
}

/* ============================================================
 * Interpretation of the LND /v2/router/send response. The HTTP fetch
 * itself lives in `rewards-lnd.ts` (kept separate so it can be mocked
 * without touching the global `node:https`, part of the runtime
 * Prisma / Vitest).
 * ============================================================ */

interface LndPayResult {
  ok: boolean;
  reason: string;
  preimageHex: string;
  feeMsat: number | null;
}

interface LndPaymentResponse {
  status?: string;
  payment_preimage?: string;
  fee_msat?: string | number;
  failure_reason?: string;
}

async function payViaLnd(cfg: LndConfig, invoice: string): Promise<LndPayResult> {
  try {
    const resp = await lndRouterSend(cfg, invoice);
    if (resp.status !== 200 || !resp.body || typeof resp.body !== "object") {
      return {
        ok: false,
        reason: `LND_ERROR_${resp.status}`,
        preimageHex: "",
        feeMsat: null,
      };
    }
    const body = resp.body as LndPaymentResponse;
    const status = typeof body.status === "string" ? body.status.toUpperCase() : "";
    const preimage = typeof body.payment_preimage === "string" ? body.payment_preimage : "";
    const feeMsat = parseLndMsat(body.fee_msat);
    if (status === "SUCCEEDED" && preimage.length === 64) {
      return { ok: true, reason: "", preimageHex: preimage, feeMsat };
    }
    if (preimage.length !== 64) {
      return { ok: false, reason: "LND_NO_PREIMAGE", preimageHex: "", feeMsat: null };
    }
    const failReason =
      typeof body.failure_reason === "string" && body.failure_reason.length > 0
        ? `LND_${body.failure_reason}`
        : `LND_STATUS_${status || "UNKNOWN"}`;
    return { ok: false, reason: failReason, preimageHex: "", feeMsat };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? `LND_ERROR_${err.message}` : "LND_ERROR_UNKNOWN",
      preimageHex: "",
      feeMsat: null,
    };
  }
}

function parseLndMsat(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && /^\d+$/.test(raw)) return Number(raw);
  return null;
}
