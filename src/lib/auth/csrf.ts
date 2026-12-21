import crypto from "crypto";
import { parseCookieHeader } from "@/lib/bitquest/session";

export const CSRF_COOKIE = "bq_csrf";
export const CSRF_HEADER = "x-csrf-token";

const DEV_SECRET = "bitquest-dev-insecure-csrf-secret";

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

export function buildClearCsrfCookie(opts: { secure?: boolean } = {}): string {
  const parts = [`${CSRF_COOKIE}=`, "Path=/", "SameSite=Lax", "Max-Age=0"];
  if (opts.secure ?? process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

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

export function isCookieAuthenticated(req: Request): boolean {
  const cookies = parseCookieHeader(req.headers.get("cookie"));
  return Boolean(cookies.bq_session);
}
