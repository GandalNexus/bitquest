import { db } from "@/lib/db";
import { authenticate, buildClearSessionCookie } from "@/lib/bitquest/session";
import { buildClearCsrfCookie } from "@/lib/auth/csrf";
import crypto from "crypto";

/**
 * Logs out the current session:
 * - rotates `User.token` (cookie / headers become invalid),
 * - clears the `bq_session` (HttpOnly) and `bq_csrf` (readable) cookies.
 *
 * Idempotent: always 200 even when no session is found.
 * NB: CSRF-exempt, an attacker who logs someone out exfiltrates nothing.
 */
export async function POST(req: Request) {
  const user = await authenticate(req);
  if (user) {
    await db.user.update({
      where: { id: user.id },
      data: { token: crypto.randomBytes(24).toString("hex") },
    });
  }
  const headers = new Headers({ "Content-Type": "application/json" });
  headers.append("Set-Cookie", buildClearSessionCookie());
  headers.append("Set-Cookie", buildClearCsrfCookie());
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
