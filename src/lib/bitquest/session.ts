import { db } from "@/lib/db";
import { getRedis } from "@/lib/cache/redis";

/* ============================================================
 * BitQuest session.
 *
 * Two authentication modes are accepted simultaneously
 * (soft migration, Phase 1.2a):
 *   1. HttpOnly cookie `bq_session=<token>`: preferred.
 *   2. Legacy headers `x-gn-user-id` + `x-gn-token`: back-compat.
 *
 * The `token` is the unique value stored on User.token, rotated on
 * every login/logout.
 * ============================================================ */

export const SESSION_COOKIE = "bq_session";

/** Parses a Cookie header: `a=b; c=d` → `{ a: "b", c: "d" }`. */
export function parseCookieHeader(header: string | null | undefined): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const name = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (name) out[name] = decodeURIComponent(value);
  }
  return out;
}

/** Builds the Set-Cookie value for the session cookie. */
export function buildSessionCookie(
  token: string,
  opts: { maxAgeSeconds?: number; secure?: boolean } = {},
): string {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
  ];
  if (opts.maxAgeSeconds !== undefined) parts.push(`Max-Age=${opts.maxAgeSeconds}`);
  if (opts.secure ?? process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

/** Builds the Set-Cookie value that clears the session cookie. */
export function buildClearSessionCookie(opts: { secure?: boolean } = {}): string {
  const parts = [
    `${SESSION_COOKIE}=`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (opts.secure ?? process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

/**
 * Authenticates a request, preferring the HttpOnly cookie.
 *
 * - Cookie `bq_session=<token>` → resolves the user by unique `User.token`.
 * - Fallback: legacy headers `x-gn-user-id` + `x-gn-token`.
 *
 * Returns the user or `null`.
 */
export async function authenticate(req: Request) {
  const cookies = parseCookieHeader(req.headers.get("cookie"));
  const cookieToken = cookies[SESSION_COOKIE];
  if (cookieToken) {
    const user = await db.user.findUnique({ where: { token: cookieToken } });
    if (user && user.deletedAt === null) return user;
  }

  const userId = req.headers.get("x-gn-user-id");
  const headerToken = req.headers.get("x-gn-token");
  if (userId && headerToken) {
    const user = await db.user.findUnique({ where: { id: userId } });
    if (user && user.token === headerToken && user.deletedAt === null) return user;
  }

  return null;
}

export function unauthorized() {
  // LOT 49: adds the cross-cutting X-Protocol-Version headers so
  // that even 401s let a third-party client detect the
  // supported version before retrying with a valid token. Local
  // import to avoid a cycle (session.ts is imported by
  // response.ts through its dependency chain).
  return Response.json(
    { error: "Session invalide ou expirée." },
    {
      status: 401,
      headers: {
        "X-Protocol-Version": "1",
        "X-Certificate-Version": "1",
      },
    },
  );
}

/**
 * Extracts the client IP from request headers.
 *
 * Priority:
 *   1. `x-forwarded-for` (de-facto standard behind reverse proxies): first
 *      segment before the first comma (format "ip1, ip2, ip3").
 *   2. `x-real-ip` (nginx / some proxies).
 *   3. `"unknown"`: fail-closed key (one shared bucket for all
 *      non-identifiable clients: strict rate-limit but no 500).
 *
 * Note: `x-forwarded-for` is client-controlled in the absence
 * of a proxy. In prod, require a trusted proxy (nginx/caddy) that rewrites it.
 */
export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const real = req.headers.get("x-real-ip");
  if (real) return real.trim();
  return "unknown";
}

/* ============ Rate limiting (Redis when available, in-memory fallback) ============ */

const hits = new Map<string, number[]>();

/** In-memory backend: sliding window per key. Exported for tests. */
export function rateLimitInMemory(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    hits.set(key, arr);
    return false;
  }
  arr.push(now);
  hits.set(key, arr);
  return true;
}

/**
 * Distributed rate limit: fixed window per key via Redis INCR + EXPIRE.
 *
 * - First hit in the window: INCR returns 1, we set EXPIRE.
 * - Subsequent hits: INCR increments; refuse when > max.
 * - If Redis errors, fall back to the in-memory backend
 *   so the user flow is never blocked.
 *
 * Note: fixed (not sliding) window on the Redis side: simpler and
 * sufficient for the anti-abuse protections in place.
 */
export async function rateLimit(key: string, max: number, windowMs: number): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return rateLimitInMemory(key, max, windowMs);
  try {
    const bucketKey = `rl:${key}`;
    const current = await redis.incr(bucketKey);
    if (current === 1) {
      await redis.pexpire(bucketKey, windowMs);
    }
    return current <= max;
  } catch {
    return rateLimitInMemory(key, max, windowMs);
  }
}
