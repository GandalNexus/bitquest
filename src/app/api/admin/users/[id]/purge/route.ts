import { db } from "@/lib/db";
import { requireRoleAndCsrf } from "@/lib/auth/guard";
import { logAdminAction } from "@/lib/auth/audit";
import { logger } from "@/lib/log";

const log = logger("admin-user-purge");

/**
 * POST /api/admin/users/[id]/purge: hard delete of a soft-deleted account.
 *
 * - Refuses if the row is not soft-deleted first (deletedAt null): avoids
 *   an admin confusing purge and delete, and preserves the soft-deleted trace
 *   in the usual GDPR flows.
 * - Refuses self-purge (actor.id === target.id): an admin cannot
 *   purge themselves via this route, they would go through /api/me/delete first.
 * - Cascade inclut : UserQuestProgress, UserBadge, WalletTransaction,
 *   UserEvent, LessonProgress, DailyChallengeCompletion (via the schema's onDelete:
 *   Cascade).
 * - AdminAuditLog pointing at the target: actorId=Restrict in the schema,
 *   but the target row may be the actorId of previous audits, so we clean
 *   up explicitly the entries pointing at the target before the delete to
 *   avoid an onDelete: Restrict conflict.
 * - USER_PURGE audit kept (actor differs from target: no recursion).
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireRoleAndCsrf(req, "ADMIN");
  if (!guard.ok) return guard.response;
  const actor = guard.user;

  const { id } = await params;
  const target = await db.user.findUnique({
    where: { id },
    select: { id: true, pseudo: true, email: true, deletedAt: true },
  });
  if (!target) {
    return Response.json({ error: "Utilisateur introuvable." }, { status: 404 });
  }

  if (target.id === actor.id) {
    return Response.json(
      { error: "Utilise /api/me/delete pour supprimer ton propre compte." },
      { status: 400 },
    );
  }

  if (target.deletedAt === null) {
    return Response.json(
      {
        error:
          "L'utilisateur doit être soft-deleted avant d'être purgé. Demande-lui de supprimer son compte, puis purge.",
      },
      { status: 400 },
    );
  }

  // Clean up AdminAuditLog rows pointing at the target (Restrict would block
  // the hard delete otherwise).
  const orphanAudit = await db.adminAuditLog.deleteMany({
    where: { actorId: target.id },
  });

  await db.user.delete({ where: { id: target.id } });

  await logAdminAction(actor.id, "USER_PURGE", `user:${target.id}`, {
    pseudo: target.pseudo,
    purgedAt: new Date().toISOString(),
    orphanedAuditLogsRemoved: orphanAudit.count,
  });

  log.info(
    { actorId: actor.id, targetId: target.id, orphanAudit: orphanAudit.count },
    "user hard-deleted",
  );

  return Response.json({ ok: true, orphanedAuditLogsRemoved: orphanAudit.count });
}
