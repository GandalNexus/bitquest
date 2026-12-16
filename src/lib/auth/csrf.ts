import crypto from "crypto";
import { parseCookieHeader } from "@/lib/bitquest/session";

/* ============================================================
 * CSRF: double-submit cookie HMAC-based (stateless).
 *
 * - The client reads the `bq_csrf` cookie (readable, SameSite=Lax) and
 *   sends its value in the `X-CSRF-Token` header on all mutations.
 * - The server recomputes `HMAC(secret, user.token)` and compares in
 *   constant time. No need to store the token: it is derived
 *   deterministically from the session token (which is rotated on every
 *   login/logout).
 * ============================================================ */

export const CSRF_COOKIE = "bq_csrf";
export const CSRF_HEADER = "x-csrf-token";

const DEV_SECRET = "bitquest-dev-insecure-csrf-secret";

/** HMAC key. In production, requires CSRF_SECRET in env; in dev, fixed fallback. */
export function getCsrfSecret(): string {
  const secret = process.env.CSRF_SECRET;
  if (secret && secret.length > 0) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("CSRF_SECRET is required in production.");
  }
  return DEV_SECRET;
}

/** Derives a CSRF token from the session token (deterministic, stateless). */
export function computeCsrfToken(sessionToken: string): string {
  return crypto.createHmac("sha256", getCsrfSecret()).update(sessionToken).digest("hex");
}

/** Constant-time comparison (prevents timing attacks). */
export function verifyCsrfToken(sessionToken: string, provided: string | null | undefined): boolean {
  if (!provided) return false;
  const expected = computeCsrfToken(sessionToken);
  if (provided.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(expected, "utf8"));
  } catch {
    return false;
  }
}

/** Set-Cookie for the CSRF token: JS-readable, but protected by SameSite=Lax. */
export function buildCsrfCookie(token: string, opts: { maxAgeSeconds?: number; secure?: boolean } = {}): string {
  const parts = [
    `${CSRF_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "SameSite=Lax",
  ];
  if (opts.maxAgeSeconds !== undefined) parts.push(`Max-Age=${opts.maxAgeSeconds}`);
  if (opts.secure ?? process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

/** Clears the CSRF cookie. */
export function buildClearCsrfCookie(opts: { secure?: boolean } = {}): string {
  const parts = [`${CSRF_COOKIE}=`, "Path=/", "SameSite=Lax", "Max-Age=0"];
  if (opts.secure ?? process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

/**
 * Verifies CSRF on a mutation. Call only when the request is
 * authenticated via cookie (the legacy x-gn-* headers are exempt).
 */
export function requireCsrf(req: Request, sessionToken: string): { ok: true } | { ok: false; response: Response } {
  const provided = req.headers.get(CSRF_HEADER);
  if (!verifyCsrfToken(sessionToken, provided)) {
    return {
      ok: false,
      response: Response.json({ error: "Jeton CSRF manquant ou invalide." }, { status: 403 }),
    };
  }
  return { ok: true };
}

/** Detects whether the request is authenticated via cookie (to enable CSRF). */
export function isCookieAuthenticated(req: Request): boolean {
  const cookies = parseCookieHeader(req.headers.get("cookie"));
  return Boolean(cookies.bq_session);
}
