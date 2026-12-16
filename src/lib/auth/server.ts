import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { SESSION_COOKIE } from "@/lib/bitquest/session";
import { hasAtLeastRole, type Role } from "./roles";
import type { User } from "@prisma/client";

/* ============================================================
 * Auth helpers for Server Components / SSR Route Handlers.
 *
 * Inside Server Components we do not receive a raw Request:
 * we use `cookies()` from next/headers to read the session.
 * ============================================================ */

/** Loads the current user from the `bq_session` cookie. null if missing / invalid. */
export async function getCurrentUser(): Promise<User | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return db.user.findUnique({ where: { token } });
}

/**
 * Checks that the current user has at least the required role.
 * - `ok:true, user` if authorized.
 * - `ok:false, reason:"unauthenticated"` if no session.
 * - `ok:false, reason:"forbidden"` if session but insufficient role.
 */
export async function requireRoleSsr(
  required: Role,
): Promise<
  | { ok: true; user: User }
  | { ok: false; reason: "unauthenticated" | "forbidden"; user: User | null }
> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, reason: "unauthenticated", user: null };
  if (!hasAtLeastRole(user.role, required)) {
    return { ok: false, reason: "forbidden", user };
  }
  return { ok: true, user };
}
