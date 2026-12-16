import Redis from "ioredis";
import { logger } from "@/lib/log";

const log = logger("redis");

/* ============================================================
 * Lazy Redis client: Phase 1.4
 *
 * Singleton created on first use. If REDIS_URL is not set,
 * or the connection fails, getRedis() returns null and call sites
 * fall back to their in-memory behavior (see rateLimit
 * in session.ts).
 *
 * Goals:
 *   - zero friction in dev (no Redis = it still works)
 *   - consistent multi-instance production when Redis is wired
 * ============================================================ */

let clientPromise: Promise<Redis | null> | null = null;

async function createClient(): Promise<Redis | null> {
  const url = process.env.REDIS_URL;
  if (!url || url.trim().length === 0) return null;

  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1, // single retry per command: fall back to in-memory fast
    enableOfflineQueue: false,
    connectTimeout: 1500,
    // Silence repeated auto-reconnect errors: log only once below.
    retryStrategy: () => null,
  });

  // First error logged, subsequent ones ignored (avoids dev noise).
  let errorLogged = false;
  client.on("error", (err) => {
    if (!errorLogged) {
      errorLogged = true;
      log.warn({ err: err.message }, "redis unavailable — falling back to in-memory");
    }
  });

  try {
    await client.connect();
    log.info({ url: url.replace(/:[^:/]+@/, ":***@") }, "redis connected");
    return client;
  } catch (err) {
    log.warn(
      { err: err instanceof Error ? err.message : String(err) },
      "redis connect failed — falling back to in-memory",
    );
    // Detaches listeners and quits cleanly.
    client.disconnect();
    return null;
  }
}

/** Returns the ready-to-use Redis client, or null when unavailable. */
export async function getRedis(): Promise<Redis | null> {
  if (clientPromise === null) {
    clientPromise = createClient();
  }
  return clientPromise;
}

/**
 * Fail-closed: in prod, Redis is mandatory for security features
 * (anti-replay nonces, idempotence launch-token / challenge JWT).
 *
 * Priority:
 *   1. `REDIS_REQUIRED=0`   → explicit fail-open (dev with flag).
 *   2. `REDIS_REQUIRED=1`   → explicit fail-closed (preprod, CI).
 *   3. `NODE_ENV=production` → fail-closed by default.
 *   4. Otherwise            → fail-open by default (dev).
 *
 * Export used by anti-replay call sites to choose between
 * (accept without checking) and (refuse with 503).
 */
export function isRedisStrict(): boolean {
  const flag = process.env.REDIS_REQUIRED?.trim();
  if (flag === "0" || flag === "false") return false;
  if (flag === "1" || flag === "true") return true;
  return process.env.NODE_ENV === "production";
}

/** Allows resetting the singleton (useful in tests). */
export function __resetRedisClientForTests(): void {
  clientPromise = null;
}
