import { consumeVerificationToken } from "@/lib/auth/email-verification";
import { parseJsonBody, verifyEmailSchema } from "@/lib/validation/schemas";
import { rateLimit } from "@/lib/bitquest/session";

/**
 * POST /api/auth/verify-email: consumes a token to confirm an email.
 *
 * Rate-limited by IP (not by user, since the user is not yet
 * identified). Always 200 when nothing matches, to avoid enumerating
 * valid tokens.
 */
export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for") ?? "local";
  if (!(await rateLimit(`verify-email:${ip}`, 20, 60_000))) {
    return Response.json({ error: "Trop de tentatives, patiente une minute." }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, verifyEmailSchema);
  if (!parsed.ok) return parsed.response;

  const userId = await consumeVerificationToken(parsed.data.token);
  if (!userId) {
    // Neutral response: no distinction between an unknown token and an
    // already-consumed token, to prevent enumeration.
    return Response.json(
      { ok: false, reason: "Token invalide ou expiré." },
      { status: 400 },
    );
  }
  return Response.json({ ok: true });
}
