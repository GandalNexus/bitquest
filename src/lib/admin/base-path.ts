"use client";

import { usePathname } from "next/navigation";

/* ============================================================
 * Content admin base path: "/studio" (EDITOR) or "/admin" (ADMIN).
 *
 * Content editing pages (courses, chapters, lessons) are reachable
 * under both prefixes:
 *   - /studio/*: EDITOR+ portal
 *   - /admin/*: ADMIN console (ADMIN sees everything)
 *
 * Shared forms (`course-form`, `chapter-form`, `lesson-form`) must
 * route their redirects (cancel, after-create, after-delete) back to
 * the **same prefix** the user came from, to avoid ping-ponging them
 * between Studio and Admin.
 *
 * This helper resolves the prefix from client-side `usePathname()`.
 * Fallback: "/admin" (historical behavior before Studio).
 * ============================================================ */

export type ContentBasePath = "/studio" | "/admin";

export function useContentBasePath(): ContentBasePath {
  const pathname = usePathname();
  if (pathname?.startsWith("/studio")) return "/studio";
  return "/admin";
}
