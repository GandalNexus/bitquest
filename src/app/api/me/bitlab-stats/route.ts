import { authenticate, unauthorized } from "@/lib/bitquest/session";
import { db } from "@/lib/db";

/**
 * GET /api/me/bitlab-stats: BitLab activity stats of the current user
 * for the dashboard "Missions pratiques" tile (I4).
 *
 * Returns:
 *   - proofCount: total number of verified BitLab proofs
 *   - consumedCount: subset that led to a reward (quest
 *     completed)
 *   - lastProof: latest proof enriched with the quest title
 *     (or null if the user never submitted one)
 *
 * No dedicated rate limit: read-only endpoint, user scope.
 * The pattern follows the existing `/api/me/*` convention.
 */
export async function GET(req: Request) {
  const user = await authenticate(req);
  if (!user) return unauthorized();

  const [proofCount, consumedCount, lastProof] = await Promise.all([
    db.bitLabProof.count({ where: { userId: user.id } }),
    db.bitLabProof.count({ where: { userId: user.id, consumed: true } }),
    db.bitLabProof.findFirst({
      where: { userId: user.id },
      orderBy: { verifiedAt: "desc" },
      select: {
        questCode: true,
        kind: true,
        network: true,
        verifiedAt: true,
        consumed: true,
      },
    }),
  ]);

  // No FK between BitLabProof.questCode and Quest.code, so we do a
  // secondary lookup if a latest proof exists. If the quest was
  // deleted on the admin side, keep the raw questCode as title.
  let lastProofEnriched: {
    questCode: string;
    questTitle: string;
    kind: string;
    network: string;
    verifiedAt: string;
    consumed: boolean;
  } | null = null;
  if (lastProof) {
    const quest = await db.quest.findUnique({
      where: { code: lastProof.questCode },
      select: { title: true },
    });
    lastProofEnriched = {
      questCode: lastProof.questCode,
      questTitle: quest?.title ?? lastProof.questCode,
      kind: lastProof.kind,
      network: lastProof.network,
      verifiedAt: lastProof.verifiedAt.toISOString(),
      consumed: lastProof.consumed,
    };
  }

  return Response.json({
    proofCount,
    consumedCount,
    lastProof: lastProofEnriched,
  });
}
