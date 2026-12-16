import { authenticate, rateLimit, unauthorized } from "@/lib/bitquest/session";
import { isCookieAuthenticated, requireCsrf } from "@/lib/auth/csrf";
import { issueEmailVerification } from "@/lib/auth/email-verification";

/**
 * POST /api/auth/verification/send: (re)sends a verification link for
 * the current user. Useful after register or to trigger it again.
 *
 * - Rejects guests (no email)
 * - Rejects already-verified users (saves a future SMTP roundtrip)
 * - Rate-limits 3/min per userId (prevents SMTP spam)
 */
export async function POST(req: Request) {
  const user = await authenticate(req);
  if (!user) return unauthorized();
  if (isCookieAuthenticated(req)) {
    const csrf = requireCsrf(req, user.token);
    if (!csrf.ok) return csrf.response;
  }
  if (!(await rateLimit(`verification-send:${user.id}`, 3, 60_000))) {
    return Response.json({ error: "Trop de demandes, patiente une minute." }, { status: 429 });
  }

  if (user.isGuest || !user.email) {
    return Response.json(
      { error: "Vérification d'email disponible uniquement pour les comptes enregistrés." },
      { status: 400 },
    );
  }
  if (user.emailVerifiedAt !== null) {
    return Response.json(
      { ok: true, alreadyVerified: true },
      { status: 200 },
    );
  }

  const { url, dispatched } = await issueEmailVerification(user.id);
  // devUrl exposed only when no real provider handled the mail (dev
  // without RESEND_API_KEY, or a silent error). In prod with an active
  // provider the front end does not need the URL.
  const devUrl =
    process.env.NODE_ENV === "production" || dispatched ? undefined : url;
  return Response.json({ ok: true, dispatched, devUrl });
}
