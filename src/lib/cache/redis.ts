import Redis from "ioredis";
import { logger } from "@/lib/log";

const log = logger("redis");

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
