import { db } from "@/lib/db";
import { logger } from "@/lib/log";

const log = logger("mission-attempt");

export type AttemptState =
  | "CREATED"
  | "IN_PROGRESS"
  | "PROOF_PENDING"
  | "VERIFYING"
  | "COMPLETED"
  | "FAILED"
  | "EXPIRED"
  | "ABANDONED";

export const TERMINAL_STATES: readonly AttemptState[] = [
  "COMPLETED",
  "FAILED",
  "EXPIRED",
  "ABANDONED",
];

export const ACTIVE_STATES: readonly AttemptState[] = [
  "CREATED",
  "IN_PROGRESS",
  "PROOF_PENDING",
  "VERIFYING",
];

const ALLOWED_TRANSITIONS: Record<AttemptState, AttemptState[]> = {
  CREATED: ["IN_PROGRESS", "ABANDONED", "EXPIRED"],
  IN_PROGRESS: ["PROOF_PENDING", "ABANDONED", "EXPIRED"],
  PROOF_PENDING: ["VERIFYING", "FAILED", "ABANDONED", "EXPIRED"],
  VERIFYING: ["COMPLETED", "FAILED"],
  COMPLETED: [],
  FAILED: [],
  EXPIRED: [],
  ABANDONED: [],
};

/** Default attempt TTL: 2h. Long quests can extend it via opts. */
export const DEFAULT_TTL_MS = 2 * 60 * 60 * 1000;

export interface CreateAttemptInput {
  userId: string;
  questId: string;
  questCode: string;
  kind: string;
  network: string;
  returnTo?: string | null;
  ttlMs?: number;
}

/**
 * Creates an attempt in the `CREATED` state. Called from `/api/bitlab/deep-link`
 * before the URL is signed. The returned `id` is embedded in the URL
 * then in the challenge JWT to link all steps.
 */
export async function createAttempt(input: CreateAttemptInput): Promise<{
  id: string;
  expiresAt: Date;
}> {
  const ttl = input.ttlMs ?? DEFAULT_TTL_MS;
  const expiresAt = new Date(Date.now() + ttl);
  const row = await db.missionAttempt.create({
    data: {
      userId: input.userId,
      questId: input.questId,
      questCode: input.questCode,
      kind: input.kind,
      network: input.network,
      state: "CREATED",
      expiresAt,
      returnTo: input.returnTo ?? null,
    },
    select: { id: true, expiresAt: true },
  });
  log.info(
    { attemptId: row.id, userId: input.userId, questCode: input.questCode, kind: input.kind },
    "mission attempt created",
  );
  return row;
}

/**
 * Fetches an attempt scoped by userId (IDOR defense).
 * Returns null if not found or owned by another user.
 */
export async function getAttemptForUser(
  attemptId: string,
  userId: string,
): Promise<AttemptRecord | null> {
  if (!attemptId || !userId) return null;
  const row = await db.missionAttempt.findFirst({
    where: { id: attemptId, userId },
  });
  if (!row) return null;
  return toRecord(row);
}

export interface AttemptRecord {
  id: string;
  userId: string;
  questId: string;
  questCode: string;
  kind: string;
  network: string;
  state: AttemptState;
  launchedAt: Date;
  expiresAt: Date;
  completedAt: Date | null;
  abandonedAt: Date | null;
  failedAt: Date | null;
  failReason: string | null;
  proofId: string | null;
  resultJson: string | null;
  returnTo: string | null;
}

function toRecord(row: {
  id: string;
  userId: string;
  questId: string;
  questCode: string;
  kind: string;
  network: string;
  state: string;
  launchedAt: Date;
  expiresAt: Date;
  completedAt: Date | null;
  abandonedAt: Date | null;
  failedAt: Date | null;
  failReason: string | null;
  proofId: string | null;
  resultJson: string | null;
  returnTo: string | null;
}): AttemptRecord {
  return { ...row, state: row.state as AttemptState };
}

export interface TransitionInput {
  attemptId: string;
  userId: string;
  to: AttemptState;
  from?: AttemptState | AttemptState[];   failReason?: string;
  proofId?: string;
  resultJson?: string;
}

export type TransitionOutcome =
  | { ok: true; state: AttemptState }
  | { ok: false; reason: "NOT_FOUND" | "ILLEGAL_TRANSITION" | "EXPIRED" };

export async function transitionAttempt(
  input: TransitionInput,
): Promise<TransitionOutcome> {
  const current = await getAttemptForUser(input.attemptId, input.userId);
  if (!current) return { ok: false, reason: "NOT_FOUND" };

  const now = new Date();
  const expired =
    !(TERMINAL_STATES as readonly string[]).includes(current.state) &&
    current.expiresAt.getTime() < now.getTime();
  if (expired) {
    // Marks EXPIRED idempotently, ignores the requested transition.
    await db.missionAttempt.updateMany({
      where: { id: current.id, state: { in: ACTIVE_STATES as unknown as string[] } },
      data: { state: "EXPIRED" },
    });
    return { ok: false, reason: "EXPIRED" };
  }

  const allowedFrom = input.from
    ? Array.isArray(input.from)
      ? input.from
      : [input.from]
    : (Object.entries(ALLOWED_TRANSITIONS).flatMap(([src, dests]) =>
        dests.includes(input.to) ? [src as AttemptState] : [],
      ) as AttemptState[]);

  if (allowedFrom.length === 0 || !allowedFrom.includes(current.state)) {
    return { ok: false, reason: "ILLEGAL_TRANSITION" };
  }

  const data: Record<string, unknown> = { state: input.to };
  if (input.to === "COMPLETED") data.completedAt = now;
  if (input.to === "FAILED") {
    data.failedAt = now;
    if (input.failReason) data.failReason = input.failReason;
  }
  if (input.to === "ABANDONED") data.abandonedAt = now;
  if (input.proofId) data.proofId = input.proofId;
  if (input.resultJson) data.resultJson = input.resultJson;

  const res = await db.missionAttempt.updateMany({
    where: {
      id: current.id,
      userId: current.userId,
      state: { in: allowedFrom as unknown as string[] },
    },
    data,
  });

  if (res.count === 0) {
    // Lost race: another handler already transitioned the row.
    return { ok: false, reason: "ILLEGAL_TRANSITION" };
  }

  log.info(
    {
      attemptId: input.attemptId,
      userId: input.userId,
      from: current.state,
      to: input.to,
    },
    "mission attempt transitioned",
  );
  return { ok: true, state: input.to };
}

/**
 * Finds the most recent ACTIVE attempt for a (user, questCode) pair.
 * Used to bind a proof submission to the in-flight attempt when the
 * client does not pass an explicit attemptId (backward compat).
 */
export async function findLatestActiveAttempt(
  userId: string,
  questCode: string,
  kind?: string,
): Promise<AttemptRecord | null> {
  const row = await db.missionAttempt.findFirst({
    where: {
      userId,
      questCode,
      ...(kind ? { kind } : {}),
      state: { in: ACTIVE_STATES as unknown as string[] },
    },
    orderBy: { launchedAt: "desc" },
  });
  return row ? toRecord(row) : null;
}

export async function snapshotAttemptResult(input: {
  userId: string;
  questCode: string;
  result: Record<string, unknown>;
}): Promise<number> {
  const serialized = JSON.stringify(input.result);
  // Strict filter: COMPLETED state (normal path after /proof) AND
  // resultJson null (anti-override). We target only ONE row (the most
  // recent one) via findFirst: updateMany without a limit would risk
  // updating several old COMPLETED attempts if any existed by mistake.
  const target = await db.missionAttempt.findFirst({
    where: {
      userId: input.userId,
      questCode: input.questCode,
      state: "COMPLETED",
      resultJson: null,
    },
    orderBy: { launchedAt: "desc" },
    select: { id: true },
  });
  if (!target) return 0;
  const res = await db.missionAttempt.updateMany({
    where: { id: target.id, resultJson: null },
    data: { resultJson: serialized },
  });
  if (res.count > 0) {
    log.info(
      { attemptId: target.id, userId: input.userId, questCode: input.questCode },
      "mission attempt resultJson snapshotted",
    );
  }
  return res.count;
}

export async function expireStaleAttempts(): Promise<number> {
  const res = await db.missionAttempt.updateMany({
    where: {
      state: { in: ACTIVE_STATES as unknown as string[] },
      expiresAt: { lt: new Date() },
    },
    data: { state: "EXPIRED" },
  });
  if (res.count > 0) {
    log.info({ expired: res.count }, "mission attempts expired");
  }
  return res.count;
}
