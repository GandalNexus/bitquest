import { db } from "@/lib/db";
import { logger } from "@/lib/log";

const log = logger("bitlab-audit");

/**
 * Audit log of /api/bitlab/proof attempts.
 *
 * Each handler call produces exactly one entry (success or refusal).
 * Writes are fire-and-forget: if the database fails (e.g. table not
 * migrated yet), we log a warn and continue: never
 * break the user flow over an audit entry.
 */

export type ProofOutcome =
  | "ACCEPTED"
  | "REJECTED"
  | "NOT_FOUND"
  | "UNAVAILABLE"
  | "INVALID_JWT"
  | "MEMPOOL"
  | "BAD_REQUEST"
  | "RATE_LIMITED"
  /**
   * Attempted double consumption of a proof already `consumed: true`.
   * Emitted from `/api/quests/[code]/progress` when a `mission_submit`
   * is repeated while rewards were already granted.
   */
  | "DUPLICATE";

export interface RecordProofAttemptInput {
  userId: string;
  questCode: string;
  kind: string;
  network: string;
  outcome: ProofOutcome;
  reasonMessage?: string | null;
  startedAt: number; // Date.now() au début du handler
}

export async function recordProofAttempt(input: RecordProofAttemptInput): Promise<void> {
  try {
    await db.bitLabProofAttempt.create({
      data: {
        userId: input.userId,
        questCode: input.questCode,
        kind: input.kind,
        network: input.network,
        outcome: input.outcome,
        reasonMessage: input.reasonMessage ?? null,
        latencyMs: Math.max(0, Date.now() - input.startedAt),
      },
    });
  } catch (err) {
    log.warn(
      {
        err: err instanceof Error ? err.message : String(err),
        userId: input.userId,
        questCode: input.questCode,
        outcome: input.outcome,
      },
      "audit record failed (continuing)",
    );
  }
}

/**
 * Synchronous fire-and-forget version: used in HTTP handlers
 * to avoid blocking the response on the audit write. Any error
 * is logged via recordProofAttempt (already captured there).
 */
export function fireProofAttempt(input: RecordProofAttemptInput): void {
  void recordProofAttempt(input);
}
