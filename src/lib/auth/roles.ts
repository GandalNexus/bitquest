import { authenticate, unauthorized } from "@/lib/bitquest/session";
import type { User } from "@prisma/client";

/* ============================================================
 * BitQuest user roles.
 *
 * Hierarchy: APPRENTICE < EDITOR < ADMIN.
 * A user with role N implicitly has all the rights of roles
 * < N (hasAtLeastRole).
 *
 * Stored as String in Prisma (SQLite compat) with an APPRENTICE default
 * value at the schema level.
 * ============================================================ */

export const ROLES = ["APPRENTICE", "EDITOR", "ADMIN"] as const;
export type Role = (typeof ROLES)[number];

const ROLE_RANK: Record<Role, number> = {
  APPRENTICE: 0,
  EDITOR: 1,
  ADMIN: 2,
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** Normalizes a potentially unknown value to a role (APPRENTICE by default). */
export function normalizeRole(value: unknown): Role {
  return isRole(value) ? value : "APPRENTICE";
}

/** True if `actual` is at least as high as `required` in the hierarchy. */
export function hasAtLeastRole(actual: Role | string | null | undefined, required: Role): boolean {
  const a = isRole(actual) ? actual : "APPRENTICE";
  return ROLE_RANK[a] >= ROLE_RANK[required];
}

/* ============ Route-side helpers ============ */

/** 403 Forbidden: role insufficient for the action. */
export function forbidden(message = "Accès refusé : rôle insuffisant."): Response {
  return Response.json({ error: message }, { status: 403 });
}

/**
 * Loads the authenticated user and checks their role.
 * - No session → `{ ok:false, response: 401 }`.
 * - Insufficient role → `{ ok:false, response: 403 }`.
 * - OK → `{ ok:true, user }`.
 */
export async function requireRole(
  req: Request,
  required: Role,
): Promise<{ ok: true; user: User } | { ok: false; response: Response }> {
  const user = await authenticate(req);
  if (!user) return { ok: false, response: unauthorized() };
  if (!hasAtLeastRole(user.role, required)) {
    return { ok: false, response: forbidden() };
  }
  return { ok: true, user };
}
