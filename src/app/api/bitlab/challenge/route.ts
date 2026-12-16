import { db } from "@/lib/db";
import { authenticate, clientIp, rateLimit, unauthorized } from "@/lib/bitquest/session";
import { isCookieAuthenticated, requireCsrf } from "@/lib/auth/csrf";
import { freshNonce, issueChallenge, PROTOCOL_VERSION } from "@/lib/bitlab/jwt";
import {
  getAttemptForUser,
  transitionAttempt,
  findLatestActiveAttempt,
} from "@/lib/bitlab/attempt";
import { bitlabChallengeSchema, parseJsonBody } from "@/lib/validation/schemas";
import { jsonWithProtocolVersion } from "@/lib/bitlab/response";

/**
 * POST /api/bitlab/challenge: emits a signed JWT allowing the learner
 * to submit a mission proof for (questCode, kind) within 1 hour.
 *
 * The JWT carries a random nonce consumed by /api/bitlab/proof,
 * making each JWT usable exactly once.
 */
export async function POST(req: Request) {
  // IP rate limit BEFORE auth: protects against unauthenticated DoS
  // (4x the userId rate limit ratio to tolerate NAT/family/school).
  if (!(await rateLimit(`bitlab-challenge-ip:${clientIp(req)}`, 120, 60_000))) {
    return jsonWithProtocolVersion(
      { error: "Trop de requêtes depuis cette IP." },
      { status: 429 },
    );
  }
  const user = await authenticate(req);
  if (!user) return unauthorized();
  if (isCookieAuthenticated(req)) {
    const csrf = requireCsrf(req, user.token);
    if (!csrf.ok) return csrf.response;
  }
  if (!(await rateLimit(`bitlab-challenge:${user.id}`, 30, 60_000))) {
    return jsonWithProtocolVersion(
      { error: "Trop de défis demandés, patiente une minute." },
      { status: 429 },
    );
  }

  const parsed = await parseJsonBody(req, bitlabChallengeSchema);
  if (!parsed.ok) return parsed.response;
  const { questCode, kind, attemptId: attemptIdInput } = parsed.data;

  // Check the quest exists (avoids JWTs for ghost quests).
  const quest = await db.quest.findUnique({ where: { code: questCode }, select: { id: true } });
  if (!quest) {
    return jsonWithProtocolVersion({ error: "Quête inconnue." }, { status: 404 });
  }

  // attemptId resolution: explicit via query, else the latest active
  // attempt for this (user, quest, kind): backward compatible with
  // unpatched BitLab. Without any attempt the flow continues (tracking
  // not enforced on this route, only /deep-link creates a row).
  let attemptId: string | undefined;
  if (attemptIdInput) {
    const row = await getAttemptForUser(attemptIdInput, user.id);
    if (!row) {
      return jsonWithProtocolVersion(
        { error: "Tentative BitLab introuvable." },
        { status: 404 },
      );
    }
    if (row.questCode !== questCode || row.kind !== kind) {
      return jsonWithProtocolVersion(
        { error: "Tentative BitLab : quête ou kind ne correspond pas." },
        { status: 400 },
      );
    }
    attemptId = row.id;
    // Soft transition: if already IN_PROGRESS, do not re-transition.
    if (row.state === "CREATED") {
      await transitionAttempt({
        attemptId: row.id,
        userId: user.id,
        to: "IN_PROGRESS",
        from: "CREATED",
      });
    }
  } else {
    const active = await findLatestActiveAttempt(user.id, questCode, kind);
    if (active) {
      attemptId = active.id;
      if (active.state === "CREATED") {
        await transitionAttempt({
          attemptId: active.id,
          userId: user.id,
          to: "IN_PROGRESS",
          from: "CREATED",
        });
      }
    }
  }

  const nonce = freshNonce();
  const { token, expiresAt } = await issueChallenge({
    userId: user.id,
    questCode,
    kind,
    nonce,
    attemptId,
  });

  return jsonWithProtocolVersion({
    ok: true,
    token,
    nonce,
    expiresAt: expiresAt.toISOString(),
    protocolVersion: PROTOCOL_VERSION,
    attemptId,
  });
}
