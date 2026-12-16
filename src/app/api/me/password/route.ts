import crypto from "crypto";
import { db } from "@/lib/db";
import { authenticate, buildSessionCookie, rateLimit, unauthorized } from "@/lib/bitquest/session";
import { buildCsrfCookie, computeCsrfToken, isCookieAuthenticated, requireCsrf } from "@/lib/auth/csrf";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { changePasswordSchema, parseJsonBody } from "@/lib/validation/schemas";
import { logger } from "@/lib/log";

const log = logger("password");

/**
 * POST /api/me/password: changes the password of a registered user.
 *
 * - Rejects guest accounts (no passwordHash) or accounts without
 *   an email (no classic login).
 * - Verifies the current password in constant time (timingSafeEqual).
 * - Rotates `User.token`: existing sessions (cookie + legacy headers)
 *   are invalidated. Emits new Set-Cookie bq_session + bq_csrf
 *   so the caller stays logged in without re-auth.
 * - Logs a UserEvent PASSWORD_CHANGED (not the password, obviously).
 */
export async function POST(req: Request) {
  const user = await authenticate(req);
  if (!user) return unauthorized();
  if (isCookieAuthenticated(req)) {
    const csrf = requireCsrf(req, user.token);
    if (!csrf.ok) return csrf.response;
  }
  if (!(await rateLimit(`password:${user.id}`, 5, 60_000))) {
    return Response.json({ error: "Trop de tentatives, patiente une minute." }, { status: 429 });
  }

  if (user.isGuest || !user.passwordHash) {
    return Response.json(
      { error: "Changer de mot de passe nécessite un compte enregistré (email + mot de passe)." },
      { status: 400 },
    );
  }

  const parsed = await parseJsonBody(req, changePasswordSchema);
  if (!parsed.ok) return parsed.response;
  const { currentPassword, newPassword } = parsed.data;

  if (!verifyPassword(currentPassword, user.passwordHash)) {
    return Response.json({ error: "Mot de passe actuel incorrect." }, { status: 401 });
  }

  if (currentPassword === newPassword) {
    return Response.json(
      { error: "Le nouveau mot de passe doit être différent de l'actuel." },
      { status: 400 },
    );
  }

  const newToken = crypto.randomBytes(24).toString("hex");
  await db.user.update({
    where: { id: user.id },
    data: {
      passwordHash: hashPassword(newPassword),
      token: newToken,
    },
  });

  await db.userEvent.create({
    data: {
      userId: user.id,
      type: "PASSWORD_CHANGED",
      payload: JSON.stringify({ at: new Date().toISOString() }),
    },
  });

  log.info({ userId: user.id }, "password changed");

  // Re-emits cookies with the new token so the user stays logged in.
  const maxAge = 60 * 60 * 24 * 30;
  const headers = new Headers({ "Content-Type": "application/json" });
  headers.append("Set-Cookie", buildSessionCookie(newToken, { maxAgeSeconds: maxAge }));
  headers.append("Set-Cookie", buildCsrfCookie(computeCsrfToken(newToken), { maxAgeSeconds: maxAge }));
  return new Response(JSON.stringify({ ok: true, token: newToken }), { status: 200, headers });
}
