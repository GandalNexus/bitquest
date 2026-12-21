import { authenticate, clientIp, rateLimit } from "@/lib/bitquest/session";
import { issueLaunchToken } from "@/lib/auth/launch-token";
import { isOriginAllowed } from "@/lib/auth/cors";
import { logger } from "@/lib/log";

const log = logger("bitlab-sso");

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
