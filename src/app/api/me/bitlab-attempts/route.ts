import { authenticate, clientIp, rateLimit, unauthorized } from "@/lib/bitquest/session";
import { ACTIVE_STATES } from "@/lib/bitlab/attempt";
import { db } from "@/lib/db";

/**
 * GET /api/me/bitlab-attempts: lists the user's BitLab attempts.
 *
 * Query params :
 *   - state=active: filter on non-terminal states (mission resume).
 *   - state=all:    all attempts (default).
 *   - limit=1..50:  max number of results (default 20).
 *
 * Used by the BitQuest dashboard (resume) and the BitLab "Mes missions" area.
 */
export async function GET(req: Request) {
  if (!(await rateLimit(`bitlab-attempts-list-ip:${clientIp(req)}`, 120, 60_000))) {
    return Response.json({ error: "Trop de requêtes depuis cette IP." }, { status: 429 });
  }
  const user = await authenticate(req);
  if (!user) return unauthorized();
  if (!(await rateLimit(`bitlab-attempts-list:${user.id}`, 30, 60_000))) {
    return Response.json({ error: "Trop de requêtes, patiente une minute." }, { status: 429 });
  }

  const url = new URL(req.url);
  const stateFilter = url.searchParams.get("state") ?? "all";
  const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "20", 10);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(limitRaw, 1), 50)
    : 20;

  const where: Record<string, unknown> = { userId: user.id };
  if (stateFilter === "active") {
    where.state = { in: ACTIVE_STATES as unknown as string[] };
  }

  const rows = await db.missionAttempt.findMany({
    where,
    orderBy: { launchedAt: "desc" },
    take: limit,
  });

  // Enrich with the quest title. No hard FK: if the quest was
  // deleted, fall back to questCode.
  const questCodes = Array.from(new Set(rows.map((r) => r.questCode)));
  const quests = questCodes.length
    ? await db.quest.findMany({
        where: { code: { in: questCodes } },
        select: { code: true, title: true },
      })
    : [];
  const titleByCode = new Map(quests.map((q) => [q.code, q.title]));

  return Response.json({
    ok: true,
    attempts: rows.map((r) => {
      let result: unknown = null;
      if (r.resultJson) {
        try {
          result = JSON.parse(r.resultJson);
        } catch {
          result = null;
        }
      }
      return {
        id: r.id,
        questCode: r.questCode,
        questTitle: titleByCode.get(r.questCode) ?? r.questCode,
        kind: r.kind,
        network: r.network,
        state: r.state,
        launchedAt: r.launchedAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
        completedAt: r.completedAt?.toISOString() ?? null,
        failedAt: r.failedAt?.toISOString() ?? null,
        failReason: r.failReason,
        proofId: r.proofId,
        result,
        returnTo: r.returnTo,
      };
    }),
  });
}
