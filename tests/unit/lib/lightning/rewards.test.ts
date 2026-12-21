import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* ============================================================
 * Hoisted mocks: Prisma, feature flag, bolt11 decoder, LND config.
 * Never touches the real network (neither LND nor Redis).
 * ============================================================ */

const dbMock = vi.hoisted(() => ({
  lightningReward: {
    create: vi.fn(),
    update: vi.fn(),
    aggregate: vi.fn(),
  },
  // "Simulated" rails: never touched by sendReward (asserted by tests
  // d'isolation stricte plus bas — manifesto GandalNexus).
  user: { update: vi.fn() },
  walletTransaction: { create: vi.fn() },
  userEvent: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: dbMock }));

const flagMock = vi.hoisted(() => ({
  isFeatureEnabled: vi.fn(),
}));
vi.mock("@/lib/feature-flag", () => flagMock);

const bolt11Mock = vi.hoisted(() => ({
  decodeInvoice: vi.fn(),
}));
vi.mock("@/lib/bitlab/bolt11", () => bolt11Mock);

const lndMock = vi.hoisted(() => ({
  getLndConfig: vi.fn(),
}));
vi.mock("@/lib/bitlab/lnd", () => lndMock);

// We mock the separate LND wire layer; no need to touch
// the global `node:https` (Prisma / Vitest depend on it).
const lndRouterSendMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/lightning/rewards-lnd", () => ({ lndRouterSend: lndRouterSendMock }));

import { sendReward, SendRewardFailure } from "@/lib/lightning/rewards";

const USER_ID = "user-abc";
const INVOICE = "lntb10u1somemockinvoice";

let originalLive: string | undefined;

beforeEach(() => {
  dbMock.lightningReward.create.mockReset();
  dbMock.lightningReward.update.mockReset();
  dbMock.lightningReward.aggregate.mockReset();
  dbMock.lightningReward.aggregate.mockResolvedValue({ _sum: { amountMsat: 0 } });
  flagMock.isFeatureEnabled.mockReset();
  bolt11Mock.decodeInvoice.mockReset();
  lndMock.getLndConfig.mockReset();
  lndRouterSendMock.mockReset();

  dbMock.lightningReward.create.mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    id: "reward-id",
    ...args.data,
  }));
  dbMock.lightningReward.update.mockImplementation(async (args: { where: { id: string }; data: Record<string, unknown> }) => ({
    id: args.where.id,
    ...args.data,
  }));

  originalLive = process.env.LND_SEND_REWARDS_LIVE;
  delete process.env.LND_SEND_REWARDS_LIVE;
});

afterEach(() => {
  if (originalLive === undefined) delete process.env.LND_SEND_REWARDS_LIVE;
  else process.env.LND_SEND_REWARDS_LIVE = originalLive;
  vi.clearAllMocks();
});

describe("sendReward — gardes", () => {
  it("refuse si le feature flag est OFF", async () => {
    flagMock.isFeatureEnabled.mockResolvedValue(false);
    const res = await sendReward({ userId: USER_ID, invoiceBolt11: INVOICE });
    expect(res.status).toBe("FAILED");
    expect(res.failureReason).toBe(SendRewardFailure.FLAG_DISABLED);
    expect(dbMock.lightningReward.create).toHaveBeenCalledOnce();
    expect(lndRouterSendMock).not.toHaveBeenCalled();
  });

  it("refuse une invoice non décodable", async () => {
    flagMock.isFeatureEnabled.mockResolvedValue(true);
    bolt11Mock.decodeInvoice.mockImplementation(() => {
      throw new Error("Invoice BOLT11 mal formée.");
    });
    const res = await sendReward({ userId: USER_ID, invoiceBolt11: "garbage" });
    expect(res.status).toBe("FAILED");
    expect(res.failureReason).toBe(SendRewardFailure.INVOICE_INVALID);
    expect(lndRouterSendMock).not.toHaveBeenCalled();
  });

  it("refuse une invoice mainnet", async () => {
    flagMock.isFeatureEnabled.mockResolvedValue(true);
    bolt11Mock.decodeInvoice.mockReturnValue({
      amountSats: 10,
      amountMsat: 10_000,
      network: "mainnet",
      timestamp: 0,
      expiry: 3600,
      paymentHash: null,
      description: null,
      payeeNodeKey: "",
    });
    const res = await sendReward({ userId: USER_ID, invoiceBolt11: INVOICE });
    expect(res.status).toBe("FAILED");
    expect(res.failureReason).toBe(SendRewardFailure.INVOICE_MAINNET);
  });

  it("refuse une invoice sans montant", async () => {
    flagMock.isFeatureEnabled.mockResolvedValue(true);
    bolt11Mock.decodeInvoice.mockReturnValue({
      amountSats: null,
      amountMsat: null,
      network: "testnet",
      timestamp: 0,
      expiry: 3600,
      paymentHash: null,
      description: null,
      payeeNodeKey: "",
    });
    const res = await sendReward({ userId: USER_ID, invoiceBolt11: INVOICE });
    expect(res.status).toBe("FAILED");
    expect(res.failureReason).toBe(SendRewardFailure.INVOICE_NO_AMOUNT);
  });

  it("refuse une invoice au-dessus du plafond", async () => {
    flagMock.isFeatureEnabled.mockResolvedValue(true);
    bolt11Mock.decodeInvoice.mockReturnValue({
      amountSats: 1_000_000,
      amountMsat: 1_000_000_000,
      network: "testnet",
      timestamp: 0,
      expiry: 3600,
      paymentHash: null,
      description: null,
      payeeNodeKey: "",
    });
    const res = await sendReward({ userId: USER_ID, invoiceBolt11: INVOICE, maxMsat: 100_000 });
    expect(res.status).toBe("FAILED");
    expect(res.failureReason).toBe(SendRewardFailure.INVOICE_OVER_CAP);
  });

  it("refuse si plafond 24h dépassé (sum existing + new > daily cap)", async () => {
    flagMock.isFeatureEnabled.mockResolvedValue(true);
    bolt11Mock.decodeInvoice.mockReturnValue({
      amountSats: 10,
      amountMsat: 10_000,
      network: "testnet",
      timestamp: 0,
      expiry: 3600,
      paymentHash: null,
      description: null,
      payeeNodeKey: "",
    });
    // Already 9,500 msat credited (PAID + PENDING) over 24h: the new
    // demande de 10 000 msat → 19 500 > maxDailyMsat 15 000.
    dbMock.lightningReward.aggregate.mockResolvedValueOnce({
      _sum: { amountMsat: 9_500 },
    });
    const res = await sendReward({
      userId: USER_ID,
      invoiceBolt11: INVOICE,
      maxDailyMsat: 15_000,
    });
    expect(res.status).toBe("FAILED");
    expect(res.failureReason).toBe(SendRewardFailure.INVOICE_OVER_DAILY_CAP);
    expect(lndRouterSendMock).not.toHaveBeenCalled();
  });

  it("refuse si plafond 7j dépassé (daily OK, weekly KO)", async () => {
    flagMock.isFeatureEnabled.mockResolvedValue(true);
    bolt11Mock.decodeInvoice.mockReturnValue({
      amountSats: 10,
      amountMsat: 10_000,
      network: "testnet",
      timestamp: 0,
      expiry: 3600,
      paymentHash: null,
      description: null,
      payeeNodeKey: "",
    });
    // 1st aggregate call = 24h window → 5,000 (OK with maxDailyMsat 20,000)
    // 2nd aggregate call = 7d window → 90,000 (+10,000 = 100,000 > 50,000)
    dbMock.lightningReward.aggregate
      .mockResolvedValueOnce({ _sum: { amountMsat: 5_000 } })
      .mockResolvedValueOnce({ _sum: { amountMsat: 90_000 } });
    const res = await sendReward({
      userId: USER_ID,
      invoiceBolt11: INVOICE,
      maxDailyMsat: 20_000,
      maxWeeklyMsat: 50_000,
    });
    expect(res.status).toBe("FAILED");
    expect(res.failureReason).toBe(SendRewardFailure.INVOICE_OVER_WEEKLY_CAP);
    expect(lndRouterSendMock).not.toHaveBeenCalled();
  });

  it("refuse si LND n'est pas configuré", async () => {
    flagMock.isFeatureEnabled.mockResolvedValue(true);
    bolt11Mock.decodeInvoice.mockReturnValue({
      amountSats: 10,
      amountMsat: 10_000,
      network: "testnet",
      timestamp: 0,
      expiry: 3600,
      paymentHash: null,
      description: null,
      payeeNodeKey: "",
    });
    lndMock.getLndConfig.mockReturnValue(null);
    const res = await sendReward({ userId: USER_ID, invoiceBolt11: INVOICE });
    expect(res.status).toBe("FAILED");
    expect(res.failureReason).toBe(SendRewardFailure.LND_UNCONFIGURED);
  });

  it("refuse si le kill-switch live est éteint", async () => {
    flagMock.isFeatureEnabled.mockResolvedValue(true);
    bolt11Mock.decodeInvoice.mockReturnValue({
      amountSats: 10,
      amountMsat: 10_000,
      network: "testnet",
      timestamp: 0,
      expiry: 3600,
      paymentHash: null,
      description: null,
      payeeNodeKey: "",
    });
    lndMock.getLndConfig.mockReturnValue({
      url: "https://lnd:8080",
      macaroonHex: "cafe",
      tlsInsecure: true,
      tlsCa: null,
    });
    const res = await sendReward({ userId: USER_ID, invoiceBolt11: INVOICE });
    expect(res.status).toBe("FAILED");
    expect(res.failureReason).toBe(SendRewardFailure.LIVE_MODE_OFF);
    expect(lndRouterSendMock).not.toHaveBeenCalled();
  });

  it("toutes les gardes matérialisent une ligne LightningReward (audit)", async () => {
    flagMock.isFeatureEnabled.mockResolvedValue(false);
    await sendReward({ userId: USER_ID, invoiceBolt11: INVOICE });
    expect(dbMock.lightningReward.create).toHaveBeenCalledOnce();
    const call = dbMock.lightningReward.create.mock.calls[0]?.[0] as {
      data: { userId: string; status: string; failureReason: string };
    };
    expect(call.data.userId).toBe(USER_ID);
    expect(call.data.status).toBe("FAILED");
    expect(call.data.failureReason).toBe(SendRewardFailure.FLAG_DISABLED);
  });
});

describe("sendReward — chemin LND live (mocké)", () => {
  function mockLndSuccess(preimage: string, feeMsat: number) {
    lndRouterSendMock.mockResolvedValue({
      status: 200,
      body: { status: "SUCCEEDED", payment_preimage: preimage, fee_msat: feeMsat },
    });
  }

  function mockLndFailure(status: string, reason: string) {
    lndRouterSendMock.mockResolvedValue({
      status: 200,
      body: { status, payment_preimage: "", failure_reason: reason },
    });
  }

  beforeEach(() => {
    flagMock.isFeatureEnabled.mockResolvedValue(true);
    bolt11Mock.decodeInvoice.mockReturnValue({
      amountSats: 10,
      amountMsat: 10_000,
      network: "testnet",
      timestamp: 0,
      expiry: 3600,
      paymentHash: null,
      description: null,
      payeeNodeKey: "",
    });
    lndMock.getLndConfig.mockReturnValue({
      url: "https://lnd:8080",
      macaroonHex: "cafe",
      tlsInsecure: true,
      tlsCa: null,
    });
    process.env.LND_SEND_REWARDS_LIVE = "1";
  });

  it("paiement LND réussi → PAID + preimage + feeMsat persisté", async () => {
    const preimage = "a".repeat(64);
    mockLndSuccess(preimage, 42);
    const res = await sendReward({ userId: USER_ID, invoiceBolt11: INVOICE });
    expect(res.status).toBe("PAID");
    expect(res.preimageHex).toBe(preimage);
    expect(res.feeMsat).toBe(42);
    expect(dbMock.lightningReward.create).toHaveBeenCalledOnce();
    expect(dbMock.lightningReward.update).toHaveBeenCalledOnce();
    const updateArgs = dbMock.lightningReward.update.mock.calls[0]?.[0] as {
      data: { status: string; preimageHex: string; paidAt: Date };
    };
    expect(updateArgs.data.status).toBe("PAID");
    expect(updateArgs.data.preimageHex).toBe(preimage);
    expect(updateArgs.data.paidAt).toBeInstanceOf(Date);
  });

  it("paiement LND échoué (FAILED_NO_ROUTE) → FAILED avec reason préfixée", async () => {
    mockLndFailure("FAILED", "NO_ROUTE");
    const res = await sendReward({ userId: USER_ID, invoiceBolt11: INVOICE });
    expect(res.status).toBe("FAILED");
    expect(res.failureReason).toMatch(/^LND_/);
  });

  // GandalNexus manifesto, strict separation of simulated vs real sat
  // flows. sendReward() must NEVER update User.sats, nor create
  // a WalletTransaction (simulated accounting), nor an UserEvent (simulated
  // SATS_EARNED type). The only audit rail for real sats is
  // LightningReward. Any regression here would open a sim/real
  // accounting-confusion vector: block it head-on.
  it("isolation stricte : ne touche ni User.sats ni WalletTransaction ni UserEvent", async () => {
    const preimage = "b".repeat(64);
    mockLndSuccess(preimage, 10);
    const res = await sendReward({ userId: USER_ID, invoiceBolt11: INVOICE });
    expect(res.status).toBe("PAID");
    expect(dbMock.user.update).not.toHaveBeenCalled();
    expect(dbMock.walletTransaction.create).not.toHaveBeenCalled();
    expect(dbMock.userEvent.create).not.toHaveBeenCalled();
  });
});
