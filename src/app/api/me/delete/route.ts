import crypto from "crypto";
import { db } from "@/lib/db";
import {
  authenticate,
  buildClearSessionCookie,
  rateLimit,
  unauthorized,
} from "@/lib/bitquest/session";
import { buildClearCsrfCookie, isCookieAuthenticated, requireCsrf } from "@/lib/auth/csrf";
import { verifyPassword } from "@/lib/auth/password";
import { deleteAccountSchema, parseJsonBody } from "@/lib/validation/schemas";
import { logger } from "@/lib/log";

const log = logger("account-delete");

/**
 * POST /api/me/delete: GDPR soft-delete of the current user.
 *
 * Effets :
 *   - deletedAt = now (filtered everywhere in the app)
 *   - email = null (PII erased)
 *   - pseudo = `deleted-<id8>` (keeps uniqueness without exposing)
 *   - passwordHash = null (impossible de se reconnecter)
 *   - token rotated (invalidates all sessions)
 *   - Clear-Cookie on bq_session and bq_csrf
 *   - UserEvent ACCOUNT_DELETED (audit trail)
 *
 * We preserve xp / sats / streak / badges / progression: the row still
 * exists for referential integrity (badges of other users, admin audit
 * logs, etc.). For a full purge, an admin can force a
 * hard-delete later.
 */
export async function POST(req: Request) {
  const user = await authenticate(req);
  if (!user) return unauthorized();
  if (isCookieAuthenticated(req)) {
    const csrf = requireCsrf(req, user.token);
    if (!csrf.ok) return csrf.response;
  }
  if (!(await rateLimit(`delete:${user.id}`, 3, 60_000))) {
    return Response.json({ error: "Trop de tentatives, patiente une minute." }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, deleteAccountSchema);
  if (!parsed.ok) return parsed.response;
  const { currentPassword } = parsed.data;

  // For registered accounts, verify the current password.
  if (!user.isGuest && user.passwordHash) {
    if (!currentPassword || !verifyPassword(currentPassword, user.passwordHash)) {
      return Response.json({ error: "Mot de passe actuel incorrect." }, { status: 401 });
    }
  }

  // An ADMIN cannot self-delete (avoids lockout if they are the last one)
  if (user.role === "ADMIN") {
    const remainingAdmins = await db.user.count({
      where: { deletedAt: null, role: "ADMIN", id: { not: user.id } },
    });
    if (remainingAdmins === 0) {
      return Response.json(
        {
          error:
            "Tu es le dernier administrateur. Désigne un autre admin avant de supprimer ton compte.",
        },
        { status: 400 },
      );
    }
  }

  const idSuffix = user.id.slice(-8);
  await db.user.update({
    where: { id: user.id },
    data: {
      deletedAt: new Date(),
      email: null,
      pseudo: `deleted-${idSuffix}`,
      passwordHash: null,
      token: crypto.randomBytes(24).toString("hex"),
    },
  });

  await db.userEvent.create({
    data: {
      userId: user.id,
      type: "ACCOUNT_DELETED",
      payload: JSON.stringify({
        at: new Date().toISOString(),
        wasGuest: user.isGuest,
        previousRole: user.role,
      }),
    },
  });

  log.info({ userId: user.id, wasGuest: user.isGuest }, "account soft-deleted");

  const headers = new Headers({ "Content-Type": "application/json" });
  headers.append("Set-Cookie", buildClearSessionCookie());
  headers.append("Set-Cookie", buildClearCsrfCookie());
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
