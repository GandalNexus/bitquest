import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * BitQuest authentication is fully client-side (localStorage + x-gn-user-id
 * / x-gn-token). Client pages render AuthScreen when no session is
 * detected; no middleware-side redirect is needed for now.
 *
 * This middleware is kept as an anchor point for Phase 1 security
 * work (signed cookies, CSRF protection, etc.).
 */
export function middleware(_request: NextRequest) {
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
