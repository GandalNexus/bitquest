import type { User } from "@prisma/client";
import { isCookieAuthenticated, requireCsrf } from "./csrf";
import { requireRole, type Role } from "./roles";

/**
 * Pattern shared by mutating API routes that require a role:
 *   const guard = await requireRoleAndCsrf(req, "ADMIN");
 *   if (!guard.ok) return guard.response;
 *   const user = guard.user;
 *
 * - Verifies the role (401 or 403).
 * - If auth goes through a cookie, also requires a valid X-CSRF-Token.
 * - Requests via legacy x-gn-* headers are exempt from CSRF.
 */
export async function requireRoleAndCsrf(
  req: Request,
  role: Role,
): Promise<{ ok: true; user: User } | { ok: false; response: Response }> {
  const auth = await requireRole(req, role);
  if (!auth.ok) return auth;
  if (isCookieAuthenticated(req)) {
    const csrf = requireCsrf(req, auth.user.token);
    if (!csrf.ok) return csrf;
  }
  return auth;
}
