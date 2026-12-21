import type { User } from "@prisma/client";
import { isCookieAuthenticated, requireCsrf } from "./csrf";
import { requireRole, type Role } from "./roles";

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
