import { clientIp, rateLimit } from "@/lib/bitquest/session";
import {
  verifyLaunchTokenOrRespond,
  issueSessionToken,
  SESSION_TOKEN_TTL,
} from "@/lib/auth/launch-token";
import { parseJsonBody, verifyLaunchTokenSchema } from "@/lib/validation/schemas";
import { db } from "@/lib/db";
import { jsonWithProtocolVersion } from "@/lib/bitlab/response";

/**
 * POST /api/auth/verify-launch-token: verifies a launch token issued
 * by BitQuest. Called from the BitLab server (CORS), never the browser.
 *
 * Returns the minimal user profile after JWT + nonce verification.
 * Public (no BitQuest auth required) but with a strict IP rate limit
 * and nonce consumption (replay-safe).
 *
 * CORS: allowed origins are read from BITLAB_ALLOWED_ORIGINS
 * (comma-separated list, permissive "*" default in dev).
 */

import { corsHeaders, preflight } from "@/lib/auth/cors";

export async function OPTIONS(req: Request) {
  return preflight(req);
}

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const extraHeaders = corsHeaders(origin);
  // Strict IP rate limit: the route is public.
  if (!(await rateLimit(`verify-launch-ip:${clientIp(req)}`, 60, 60_000))) {
    return jsonWithProtocolVersion(
      { error: "Trop de requêtes depuis cette IP." },
      { status: 429, headers: extraHeaders },
    );
  }

  const parsed = await parseJsonBody(req, verifyLaunchTokenSchema);
  if (!parsed.ok) {
    // parseJsonBody already returns the Response; pass it through
    // but add the CORS headers so BitLab can read the error.
    const body = await parsed.response.clone().json().catch(() => ({}));
    return jsonWithProtocolVersion(body, {
      status: parsed.response.status,
      headers: extraHeaders,
    });
  }
  const { token } = parsed.data;

  const chk = await verifyLaunchTokenOrRespond(token);
  if (!chk.ok) {
    const body = await chk.response.clone().json().catch(() => ({}));
    return jsonWithProtocolVersion(body, {
      status: chk.response.status,
      headers: extraHeaders,
    });
  }

  const { userId } = chk.claims;
  // Confirm the user still exists and is not soft-deleted.
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      pseudo: true,
      role: true,
      email: true,
      emailVerifiedAt: true,
      deletedAt: true,
      isGuest: true,
      isBot: true,
    },
  });
  if (!user || user.deletedAt !== null) {
    return jsonWithProtocolVersion(
      { error: "Utilisateur introuvable ou supprimé." },
      { status: 404, headers: extraHeaders },
    );
  }

  // Issues a long-lived (2h) session token so BitLab can call the
  // read-only user-scoped endpoints via Authorization: Bearer.
  const { token: sessionToken, expiresAt: sessionExpiresAt } = await issueSessionToken({
    userId: user.id,
    pseudo: user.pseudo,
    role: user.role,
  });

  return jsonWithProtocolVersion(
    {
      ok: true,
      user: {
        id: user.id,
        pseudo: user.pseudo,
        role: user.role,
        email: user.email,
        emailVerified: user.emailVerifiedAt !== null,
        isGuest: user.isGuest,
        isBot: user.isBot,
      },
      session: {
        token: sessionToken,
        expiresAt: sessionExpiresAt.toISOString(),
        ttlSeconds: SESSION_TOKEN_TTL,
      },
    },
    { headers: extraHeaders },
  );
}
