import { clientIp, rateLimit } from "@/lib/bitquest/session";
import { verifySessionFromRequest } from "@/lib/auth/launch-token";
import { ACTIVE_STATES } from "@/lib/bitlab/attempt";
import { corsHeaders, preflight } from "@/lib/auth/cors";
import { db } from "@/lib/db";

/**
 * GET /api/bitlab/me/attempts: cross-origin endpoint for BitLab.
 *
 * Differs from /api/me/bitlab-attempts:
 *   - Auth via Bearer `session_token` (issued at verify-launch-token),
 *     NOT via BitQuest cookie/session (impossible cross-origin).
 *   - CORS open on BITLAB_ALLOWED_ORIGINS (or `*` in dev).
 *   - Strictly read-only: no mutation may go through this token.
 *
 * Same response shape as /api/me/bitlab-attempts to ease reuse on
 * the BitLab client side.
 */

const METHODS = ["GET", "OPTIONS"];

export async function OPTIONS(req: Request) {
  return preflight(req, METHODS);
}

export async function GET(req: Request) {
  const extraHeaders = corsHeaders(req.headers.get("origin"), METHODS);

  if (!(await rateLimit(`bitlab-me-attempts-ip:${clientIp(req)}`, 120, 60_000))) {
    return Response.json(
      { error: "Trop de requêtes depuis cette IP." },
      { status: 429, headers: extraHeaders },
    );
  }

  const session = await verifySessionFromRequest(req);
  if (!session) {
    return Response.json(
      { error: "Session token invalide, absent ou expiré." },
      { status: 401, headers: extraHeaders },
    );
  }

  if (!(await rateLimit(`bitlab-me-attempts:${session.userId}`, 30, 60_000))) {
    return Response.json(
      { error: "Trop de requêtes, patiente une minute." },
      { status: 429, headers: extraHeaders },
    );
  }

  const url = new URL(req.url);
  const stateFilter = url.searchParams.get("state") ?? "all";
  const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "20", 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 50) : 20;

  const where: Record<string, unknown> = { userId: session.userId };
  if (stateFilter === "active") {
    where.state = { in: ACTIVE_STATES as unknown as string[] };
  }

  const rows = await db.missionAttempt.findMany({
    where,
    orderBy: { launchedAt: "desc" },
    take: limit,
  });

  const questCodes = Array.from(new Set(rows.map((r) => r.questCode)));
  const quests = questCodes.length
    ? await db.quest.findMany({
        where: { code: { in: questCodes } },
        select: { code: true, title: true },
      })
    : [];
  const titleByCode = new Map(quests.map((q) => [q.code, q.title]));

  return Response.json(
    {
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
    },
    { headers: extraHeaders },
  );
}
