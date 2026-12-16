/**
 * Atomic consumption of a BitLab proof: Phase 3 hardening (P0.2).
 *
 * Problem: `/api/quests/[code]/progress` read then updated the proof
 * `bitLabProof.consumed`. Two concurrent `mission_submit` calls could
 * both see the same `consumed: false` proof and grant the rewards
 * twice (mission XP, completion bonus, sats, QUEST_COMPLETED event).
 *
 * Fix: read + conditional updateMany (`where: { id, consumed: false }`).
 * The SQL engine guarantees only one of the two transactions sees
 * count = 1; the others see count = 0 and are treated as DUPLICATE.
 *
 * Deliberately minimal API (Prisma-compatible signature, no hard
 * dependency on the Prisma client) to ease unit testing with mocks.
 */

export interface BitLabProofRow {
  id: string;
  userId: string;
  questCode: string;
  kind: string;
  network: string;
  payload: string;
  verifiedAt: Date;
  consumed: boolean;
}

export interface BitLabProofDelegate {
  findFirst: (args: {
    where: { userId: string; questCode: string; consumed?: boolean };
    orderBy?: { verifiedAt: "desc" | "asc" };
  }) => Promise<BitLabProofRow | null>;
  updateMany: (args: {
    where: { id: string; consumed: false };
    data: { consumed: true };
  }) => Promise<{ count: number }>;
}

export type ConsumeBitlabProofResult =
  | { status: "CONSUMED"; proof: BitLabProofRow }
  | { status: "DUPLICATE"; existing: BitLabProofRow }
  | { status: "NO_PROOF" };

/**
 * Tries to consume the most recent BitLab proof (all kinds)
 * for `(userId, questCode)`.
 *
 * - `CONSUMED`: proof found and marked `consumed: true` by this call.
 *   The caller may grant the rewards.
 * - `DUPLICATE`: a proof exists but was already consumed (by this
 *   concurrent call or a previous one). The caller MUST NOT grant, and
 *   should log a `DUPLICATE` audit outcome.
 * - `NO_PROOF`: no proof recorded for this quest. The learner
 *   must first post via `/api/bitlab/proof`.
 */
export async function consumeBitlabProof(
  bitLabProof: BitLabProofDelegate,
  userId: string,
  questCode: string,
): Promise<ConsumeBitlabProofResult> {
  const candidate = await bitLabProof.findFirst({
    where: { userId, questCode, consumed: false },
    orderBy: { verifiedAt: "desc" },
  });

  if (!candidate) {
    // No candidate: either there was never a proof, or all are consumed.
    // We distinguish so the caller can audit DUPLICATE.
    const existing = await bitLabProof.findFirst({
      where: { userId, questCode },
      orderBy: { verifiedAt: "desc" },
    });
    if (existing) return { status: "DUPLICATE", existing };
    return { status: "NO_PROOF" };
  }

  const claim = await bitLabProof.updateMany({
    where: { id: candidate.id, consumed: false },
    data: { consumed: true },
  });

  if (claim.count === 0) {
    // Race: another concurrent call consumed the proof between the findFirst
    // and the updateMany. Still returned as DUPLICATE so that
    // the audit remains possible, but we do NOT grant rewards.
    return { status: "DUPLICATE", existing: candidate };
  }

  return { status: "CONSUMED", proof: { ...candidate, consumed: true } };
}
