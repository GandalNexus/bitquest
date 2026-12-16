import { db } from "@/lib/db";
import { requireRoleAndCsrf } from "@/lib/auth/guard";
import { logAdminAction } from "@/lib/auth/audit";
import { adminChangeRoleSchema, parseJsonBody } from "@/lib/validation/schemas";

/**
 * Changes a user's role. Reserved for ADMINs.
 *
 * - When authenticated via cookie, CSRF enforced via `requireRoleAndCsrf`
 *   (same pattern as /purge for consistency).
 * - An ADMIN cannot remove their own ADMIN role (self-lockout
 *   prevention: the switch must go through another admin or the DB).
 * - Rotates the target's token to invalidate their current sessions
 *   when changing the role (immediate application effect).
 * - Logs the action in UserEvent (type ROLE_CHANGED).
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireRoleAndCsrf(req, "ADMIN");
  if (!guard.ok) return guard.response;
  const actor = guard.user;

  const parsed = await parseJsonBody(req, adminChangeRoleSchema);
  if (!parsed.ok) return parsed.response;
  const { role: newRole } = parsed.data;

  const { id: targetId } = await params;
  const target = await db.user.findUnique({ where: { id: targetId } });
  if (!target) {
    return Response.json({ error: "Utilisateur introuvable." }, { status: 404 });
  }

  // Protection: an admin cannot demote themselves.
  if (target.id === actor.id && newRole !== "ADMIN") {
    return Response.json(
      { error: "Impossible de retirer ton propre rôle ADMIN. Demande à un autre admin." },
      { status: 400 },
    );
  }

  if (target.role === newRole) {
    return Response.json({ ok: true, unchanged: true, user: publicUserLite(target) });
  }

  const previousRole = target.role;
  const updated = await db.user.update({
    where: { id: target.id },
    data: {
      role: newRole,
      // Rotates the target's token: existing sessions are invalidated,
      // they will have to log back in to see their new role.
      token: await rotateToken(),
    },
  });

  await db.userEvent.create({
    data: {
      userId: actor.id,
      type: "ROLE_CHANGED",
      payload: JSON.stringify({
        targetUserId: target.id,
        targetPseudo: target.pseudo,
        previousRole,
        newRole,
      }),
    },
  });

  await logAdminAction(actor.id, "ROLE_CHANGE", `user:${target.id}`, {
    targetPseudo: target.pseudo,
    previousRole,
    newRole,
  });

  return Response.json({ ok: true, user: publicUserLite(updated) });
}

async function rotateToken(): Promise<string> {
  const { randomBytes } = await import("crypto");
  return randomBytes(24).toString("hex");
}

function publicUserLite(u: { id: string; pseudo: string; role: string }) {
  return { id: u.id, pseudo: u.pseudo, role: u.role };
}
