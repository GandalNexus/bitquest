import { authenticate, clientIp, rateLimit } from "@/lib/bitquest/session";
import { issueLaunchToken } from "@/lib/auth/launch-token";
import { isOriginAllowed } from "@/lib/auth/cors";
import { logger } from "@/lib/log";

const log = logger("bitlab-sso");

/**
 * GET /api/auth/bitlab-sso?returnTo=<url>
 *
 * Top-level SSO entry point: BitLab sends the user here (top-level
 * navigation, not AJAX), BitQuest reads its HttpOnly `bq_session` cookie
 * (SameSite=Lax, sent on top-level navigation) and answers with:
 * un redirect 302 :
 *
 *   - Authenticated user: `<returnTo>?launch_token=XXX`
 *     The launch_token follows the same protocol as the one issued via
 *     `/api/auth/launch-token` (60s TTL, single-use, aud=bitlab-user).
 *     BitLab consumes it client-side via verifyLaunchTokenAgainstBitquest.
 *
 *   - No session: redirect to the BitQuest home with `?returnTo=<url>`
 *     en query param. La page d'accueil (ou son hook d'onboarding) peut
 *     to re-emit an SSO after login.
 *
 * Security: `returnTo` is validated against the `BITLAB_ALLOWED_ORIGINS` list
 * (same allowlist as /api/auth/verify-launch-token for CORS). If the
 * origin is not allowed, the redirect is refused to prevent
 * exfiltrating the launch_token to a third-party domain.
 *
 * Rate limit: per IP, 30/60s. The route is public (no auth required
 * to access it; success only depends on the cookie).
 */

/**
 * `returnTo` must be an absolute http(s) URL whose origin is in the
 * allowlist. Any other form is rejected (javascript:, data: schemes,
 * relative paths, malformed URLs).
 */
function validateReturnTo(raw: string | null): URL | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const originStr = `${url.protocol}//${url.host}`;
  if (!isOriginAllowed(originStr)) return null;
  return url;
}

export async function GET(req: Request) {
  if (!(await rateLimit(`bitlab-sso-ip:${clientIp(req)}`, 30, 60_000))) {
    return Response.json(
      { error: "Trop de requêtes depuis cette IP." },
      { status: 429 },
    );
  }

  const inputUrl = new URL(req.url);
  const returnToRaw = inputUrl.searchParams.get("returnTo");
  const returnTo = validateReturnTo(returnToRaw);

  if (!returnTo) {
    log.warn({ msg: "returnTo invalide ou hors allowlist", returnTo: returnToRaw });
    return Response.json(
      { error: "Paramètre returnTo invalide ou hors allowlist BitLab." },
      { status: 400 },
    );
  }

  const user = await authenticate(req);
  // Silent mode (`?silent=1`): triggered by BitLab at mount to
  // passively check whether the user already has a BitQuest session.
  // In this mode we do NOT redirect to the login page when there is no
  // session; we send the user back to BitLab with `sso_silent=none` to avoid
  // a loop and let BitLab show its "Se connecter" button.
  const silent = inputUrl.searchParams.get("silent") === "1";

  // No session: bounce back.
  if (!user) {
    if (silent) {
      const back = new URL(returnTo.toString());
      back.searchParams.set("sso_silent", "none");
      return Response.redirect(back.toString(), 302);
    }
    const fallback = new URL("/", inputUrl.origin);
    fallback.searchParams.set("returnTo", returnTo.toString());
    return Response.redirect(fallback.toString(), 302);
  }

  // Valid session: emits a launch_token and redirects to BitLab, attaching
  // it as a query param. BitLab consumes it client-side via
  // verifyLaunchTokenAgainstBitquest → verify-launch-token (CORS).
  const { token } = await issueLaunchToken({
    userId: user.id,
    pseudo: user.pseudo,
    role: user.role,
    email: user.email,
    emailVerifiedAt: user.emailVerifiedAt,
  });

  const target = new URL(returnTo.toString());
  target.searchParams.set("launch_token", token);

  log.info({
    msg: "SSO top-level vers BitLab",
    userId: user.id,
    origin: `${returnTo.protocol}//${returnTo.host}`,
  });

  return Response.redirect(target.toString(), 302);
}
