import { authenticate, unauthorized } from "@/lib/bitquest/session";
import { db } from "@/lib/db";

/**
 * GET /api/me/attestations: list of the user's Attestations
 * current (LOT 26, follow-up to LOT 25).
 *
 * Returns:
 *   { items: [{ id, kind, targetCode, targetTitle, metadata,
 *               issuedAt }] }
 *
 * - `kind`: "QUEST" | "COURSE" | "BADGE_EARNED" (only QUEST is
 *   currently written by the handlers; the others are reserved).
 * - `targetTitle`: enriched title via a secondary lookup (quest
 *   deleted: falls back to targetCode).
 * - `metadata`: parsed JSON (xpEarned, satsEarned, ...), null if
 *   the payload is malformed.
 *
 * No rate-limit: read-only endpoint, user scope.
 */
export async function GET(req: Request): Promise<Response> {
  const user = await authenticate(req);
  if (!user) return unauthorized();

  const rows = await db.attestation.findMany({
    where: { userId: user.id },
    orderBy: { issuedAt: "desc" },
    take: 100,
    select: {
      id: true,
      kind: true,
      targetCode: true,
      metadata: true,
      issuedAt: true,
    },
  });

  // Enriched questTitle lookup for kind=QUEST (one batch query
  // instead of N+1, like bitlab-stats).
  const questCodes = Array.from(
    new Set(rows.filter((r) => r.kind === "QUEST").map((r) => r.targetCode)),
  );
  const quests =
    questCodes.length > 0
      ? await db.quest.findMany({
          where: { code: { in: questCodes } },
          select: { code: true, title: true },
        })
      : [];
  const titleByCode = new Map(quests.map((q) => [q.code, q.title]));

  const items = rows.map((r) => {
    let metadata: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(r.metadata) as unknown;
      if (parsed && typeof parsed === "object") {
        metadata = parsed as Record<string, unknown>;
      }
    } catch {
      metadata = null;
    }
    return {
      id: r.id,
      kind: r.kind,
      targetCode: r.targetCode,
      targetTitle:
        r.kind === "QUEST"
          ? titleByCode.get(r.targetCode) ?? r.targetCode
          : r.targetCode,
      metadata,
      issuedAt: r.issuedAt.toISOString(),
    };
  });

  return Response.json({ items });
}
