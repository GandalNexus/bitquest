import { createHmac, timingSafeEqual } from "node:crypto";
import { PROTOCOL_VERSION } from "./protocol";

export type BitlabDeepLinkKind = "TX" | "BLOCK" | "INVOICE" | "CHANNEL" | "ADDRESS";

const MAX_SIG_AGE_SECONDS = 60 * 60;

interface CanonicalArgs {
  userId: string;
  questCode: string;
  kind: BitlabDeepLinkKind;
  network: string;
  ts: number;
  v?: number;
}

/**
 * Canonical format of the payload to sign.
 * - v1 : `${v}|${userId}|${questCode}|${kind}|${network}|${ts}`
 * - legacy (no v): `${userId}|${questCode}|${kind}|${network}|${ts}`
 */
function canonical(args: CanonicalArgs): string {
  const base = `${args.userId}|${args.questCode}|${args.kind}|${args.network}|${args.ts}`;
  return args.v === undefined ? base : `${args.v}|${base}`;
}

/**
 * Computes the base64url HMAC-SHA256 signature of the canonical payload.
 * By default, emits in `v: PROTOCOL_VERSION` format. To emit a legacy
 * payload (compat tests), pass `v: undefined` explicitly.
 */
export function signDeepLinkPayload(args: {
  userId: string;
  questCode: string;
  kind: BitlabDeepLinkKind;
  network: string;
  ts: number;
  secret: string;
  /** Protocol version. Defaults to the current PROTOCOL_VERSION. */
  v?: number;
}): string {
  const v = "v" in args ? args.v : PROTOCOL_VERSION;
  return createHmac("sha256", args.secret)
    .update(canonical({ ...args, v }))
    .digest("base64url");
}

function compareSignatures(expectedBase64url: string, providedBase64url: string): boolean {
  let expectedBuf: Buffer;
  let providedBuf: Buffer;
  try {
    expectedBuf = Buffer.from(expectedBase64url, "base64url");
    providedBuf = Buffer.from(providedBase64url, "base64url");
  } catch {
    return false;
  }
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function verifyDeepLinkPayload(args: {
  userId: string;
  questCode: string;
  kind: BitlabDeepLinkKind;
  network: string;
  ts: number;
  sig: string;
  secret: string;
  nowMs?: number;
  /** Version read from the URL/payload. If absent, tries current then legacy. */
  v?: number;
}): boolean {
  const now = args.nowMs ?? Date.now();
  const ageSeconds = Math.floor((now - args.ts * 1000) / 1000);
  if (ageSeconds < 0 || ageSeconds > MAX_SIG_AGE_SECONDS) return false;

  const tryWith = (v: number | undefined): boolean => {
    const expected = signDeepLinkPayload({
      userId: args.userId,
      questCode: args.questCode,
      kind: args.kind,
      network: args.network,
      ts: args.ts,
      secret: args.secret,
      v,
    });
    return compareSignatures(expected, args.sig);
  };

  if (args.v !== undefined) {
    if (!Number.isInteger(args.v) || args.v < 1) return false;
    if (args.v > PROTOCOL_VERSION) return false;
    return tryWith(args.v);
  }

  // `v` absent from the URL: try current versioned check then legacy fallback.
  return tryWith(PROTOCOL_VERSION) || tryWith(undefined);
}

export interface DeepLinkOptions {
  /** Base URL (e.g. https://bitlab.example/mission). */
  base: string;
  questCode: string;
  kind: BitlabDeepLinkKind;
  network: string;
  /** Absolute URL to which BitLab sends the learner back. */
  returnTo: string;
  /**
   * Additional parameters (missionConfig, correlation nonce, ...).
   * undefined values are ignored.
   */
  extra?: Record<string, string | number | undefined>;
}

export function buildBitlabDeepLink(opts: DeepLinkOptions): string {
  const url = new URL(opts.base);
  url.searchParams.set("questCode", opts.questCode);
  url.searchParams.set("kind", opts.kind);
  url.searchParams.set("network", opts.network);
  url.searchParams.set("returnTo", opts.returnTo);
  if (opts.extra) {
    for (const [k, v] of Object.entries(opts.extra)) {
      if (v === undefined || v === null) continue;
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

/**
 * Parsed result of a BitLab return (`?bitlab_result=1&...`).
 * Returns null if the params do not match the protocol.
 */
export interface BitlabReturnPayload {
  kind: BitlabDeepLinkKind;
  network: string;
  value: string; // txid or hash (hex64)
}

/** Name of the query param to read from the returnTo, per kind. */
const RETURN_PARAM_BY_KIND: Record<BitlabDeepLinkKind, string> = {
  TX: "txid",
  BLOCK: "hash",
  INVOICE: "bolt11",
  CHANNEL: "scid",
  ADDRESS: "address",
};

function isValidReturnValue(kind: BitlabDeepLinkKind, raw: string): boolean {
  const value = raw.trim();
  if (value.length === 0) return false;
  switch (kind) {
    case "TX":
    case "BLOCK":
      return /^[0-9a-f]{64}$/i.test(value);
    case "INVOICE":
      return /^ln[a-z0-9]{10,}$/i.test(value);
    case "CHANNEL":
      return /^\d+x\d+x\d+$/.test(value) || /^\d{10,24}$/.test(value);
    case "ADDRESS":
      return /^[a-zA-Z0-9]{10,100}$/.test(value);
  }
}

export function parseBitlabReturn(
  params: URLSearchParams,
): BitlabReturnPayload | null {
  if (params.get("bitlab_result") !== "1") return null;
  const kindRaw = params.get("kind") ?? "";
  const kind = (["TX", "BLOCK", "INVOICE", "CHANNEL", "ADDRESS"] as const).find(
    (k) => k === kindRaw,
  );
  if (!kind) return null;
  const network = params.get("network") ?? "";
  if (!network) return null;
  const returnParam = RETURN_PARAM_BY_KIND[kind];
  const raw = params.get(returnParam) ?? "";
  if (!isValidReturnValue(kind, raw)) return null;
  // Normalize case only for hex (txid, hash); the others
  // (bolt11, scid, address) are case-sensitive or have their own normalization.
  const normalized =
    kind === "TX" || kind === "BLOCK" ? raw.trim().toLowerCase() : raw.trim();
  return { kind, network, value: normalized };
}
