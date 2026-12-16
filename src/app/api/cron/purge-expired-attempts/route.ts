import { expireStaleAttempts } from "@/lib/bitlab/attempt";
import { logger } from "@/lib/log";
import { captureBusinessWarning } from "@/lib/obs/sentry";
import crypto from "crypto";

const log = logger("cron-purge-attempts");

/** Threshold beyond which a purge is abnormal (incident to investigate). */
const PURGE_ANOMALY_THRESHOLD = 100;

/**
 * POST /api/cron/purge-expired-attempts
 *
 * Maintenance batch: marks all active `MissionAttempt` rows
 * with `expiresAt < now` as `EXPIRED`. Idempotent (conditional updateMany).
 * To be called by an external cron (see `docs/POSTGRES_PROD.md`).
 *
 * Auth :
 *   - Header `X-Cron-Secret` matching the `CRON_SECRET` env var
 *     (comparaison en temps constant).
 *   - Without `CRON_SECRET` (dev), the route returns 503 to
 *     avoid opening an unprotected endpoint.
 *
 * Response:
 *   { ok: true, expired: <count>, elapsedMs: <int> }
 */
export async function POST(req: Request): Promise<Response> {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected || expected.length < 16) {
    log.warn({ msg: "CRON_SECRET absent ou trop court — route refusée" });
    return Response.json(
      { error: "Cron désactivé : CRON_SECRET non configuré." },
      { status: 503 },
    );
  }
  const provided = req.headers.get("x-cron-secret") ?? "";
  // timing-safe: equalize lengths via pad / reject if different.
  const a = Buffer.from(expected);
  const b = Buffer.from(provided.padEnd(expected.length, "\0").slice(0, expected.length));
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok || provided.length !== expected.length) {
    log.warn({ msg: "cron secret mismatch" });
    return Response.json({ error: "Secret invalide." }, { status: 401 });
  }

  const start = Date.now();
  const expired = await expireStaleAttempts();
  const elapsedMs = Date.now() - start;
  log.info({ expired, elapsedMs }, "mission attempts purge batch");
  if (expired > PURGE_ANOMALY_THRESHOLD) {
    // LOT 31: ops monitoring, at this volume probably an incident
    // (BitLab down? big wave of users abandoning their quest?).
    captureBusinessWarning(
      "mission attempts purge above threshold",
      { scope: "cron-purge-attempts", outcome: "ANOMALY" },
      { expired, elapsedMs, threshold: PURGE_ANOMALY_THRESHOLD },
    );
  }
  return Response.json({ ok: true, expired, elapsedMs });
}

// GET forbidden (batch idempotency = POST only, avoids crawlers)
export function GET() {
  return Response.json({ error: "POST uniquement." }, { status: 405 });
}
