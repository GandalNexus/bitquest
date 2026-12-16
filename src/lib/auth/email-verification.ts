import crypto from "crypto";
import { db } from "@/lib/db";
import { logger } from "@/lib/log";
import { sendMail } from "@/lib/mail/mailer";
import { verificationEmailTemplate } from "@/lib/mail/templates";

const log = logger("email-verification");

/* ============================================================
 * Email verification: foundation.
 *
 * Flow:
 *   1. Register generates a verificationToken (hex 32 B)
 *   2. The verification URL is logged server-side in dev (no SMTP wiring,
 *      a provider such as Resend / SendGrid will be wired up in prod)
 *   3. GET /api/auth/verify?token=xxx (or POST with body) validates:
 *      - deletes the token (one-shot)
 *      - sets emailVerifiedAt = now
 * ============================================================ */

/** Generates a cryptographically strong verification token (32 bytes → 64 hex chars). */
export function generateVerificationToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * Public URL to send by email. In dev: logged to the console
 * via the pino logger so the learner can click it without SMTP.
 */
export function buildVerificationUrl(token: string): string {
  const base = process.env.APP_URL ?? "http://localhost:3000";
  return `${base}/verify-email?token=${encodeURIComponent(token)}`;
}

/**
 * Sends the verification email with the already-generated token. Used at
 * registration (the token is written during User creation; we only
 * want to trigger the sending). Returns `dispatched` to signal
 * whether a real provider handled the mail.
 */
export async function sendVerificationEmail(args: {
  email: string;
  pseudo: string;
  token: string;
}): Promise<{ url: string; dispatched: boolean }> {
  const url = buildVerificationUrl(args.token);
  const message = verificationEmailTemplate({
    to: args.email,
    pseudo: args.pseudo,
    url,
  });
  const result = await sendMail(message);
  const dispatched = result.ok && result.provider !== "none";
  log.info(
    { email: args.email, provider: result.provider, dispatched, resendId: result.id },
    dispatched ? "verification email dispatched (register)" : "verification email not dispatched",
  );
  return { url, dispatched };
}

/**
 * Issues a verification token for a registered user and triggers the
 * email sending via the configured provider. Idempotent: overwrites an
 * existing token to invalidate old links.
 *
 * Returns `{ url, dispatched }`:
 *   - `url`: verification URL (always returned)
 *   - `dispatched`: true if the mailer actually sent, false otherwise
 *     (provider=none or failure). The caller can use it to display
 *     the URL in dev when no real sending occurred.
 */
export async function issueEmailVerification(
  userId: string,
): Promise<{ url: string; dispatched: boolean }> {
  const token = generateVerificationToken();
  const user = await db.user.update({
    where: { id: userId },
    data: { verificationToken: token },
    select: { email: true, pseudo: true },
  });
  const url = buildVerificationUrl(token);

  if (!user.email) {
    log.warn({ userId }, "verification requested for user without email — URL only");
    return { url, dispatched: false };
  }

  const message = verificationEmailTemplate({
    to: user.email,
    pseudo: user.pseudo,
    url,
  });
  const result = await sendMail(message);
  const dispatched = result.ok && result.provider !== "none";

  log.info(
    {
      userId,
      email: user.email,
      provider: result.provider,
      dispatched,
      resendId: result.id,
    },
    dispatched ? "verification email dispatched" : "verification email not dispatched (provider=none or error)",
  );

  return { url, dispatched };
}

/**
 * Consumes a verification token and marks the email as verified.
 * Returns the verified userId, or null if the token is invalid / already consumed.
 */
export async function consumeVerificationToken(token: string): Promise<string | null> {
  const user = await db.user.findUnique({
    where: { verificationToken: token },
    select: { id: true, deletedAt: true },
  });
  if (!user || user.deletedAt !== null) return null;

  await db.user.update({
    where: { id: user.id },
    data: {
      emailVerifiedAt: new Date(),
      verificationToken: null, // one-shot
    },
  });
  log.info({ userId: user.id }, "email verified");
  return user.id;
}
