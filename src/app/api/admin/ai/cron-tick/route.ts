/**
 * POST /api/admin/ai/cron-tick: triggers a tick of the AI scheduler.
 *
 * Deux voies d'appel :
 *   - Internal (Vercel Cron / node-cron): the `x-cron-secret` header must match
 *     `AI_CRON_SECRET` (env var). No user auth needed.
 *   - Manual admin: when the header is absent, falls back to `requireRoleAndCsrf`
 *     EDITOR+ to allow a trigger from the admin UI.
 */
import { requireRoleAndCsrf } from "@/lib/auth/guard";
import { runSchedulerTick } from "@/lib/ai/scheduler";
import { logger } from "@/lib/log";

const log = logger("ai-cron");

export async function POST(req: Request) {
  const secretHeader = req.headers.get("x-cron-secret");
  const expected = process.env.AI_CRON_SECRET?.trim();

  if (secretHeader) {
    if (!expected || secretHeader !== expected) {
      return Response.json({ error: "Secret cron invalide." }, { status: 401 });
    }
  } else {
    const guard = await requireRoleAndCsrf(req, "EDITOR");
    if (!guard.ok) return guard.response;
  }

  const result = await runSchedulerTick();
  log.info({ result }, "AI scheduler tick executed");
  return Response.json(result);
}
