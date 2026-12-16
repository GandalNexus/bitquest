import { authenticate, clientIp, rateLimit, unauthorized } from "@/lib/bitquest/session";
import { isCookieAuthenticated, requireCsrf } from "@/lib/auth/csrf";
import { bitlabDeepLinkSchema, parseJsonBody } from "@/lib/validation/schemas";
import { buildBitlabDeepLink, signDeepLinkPayload } from "@/lib/bitlab/deep-link";
import { PROTOCOL_VERSION } from "@/lib/bitlab/protocol";
import { createAttempt } from "@/lib/bitlab/attempt";
import { issueLaunchToken } from "@/lib/auth/launch-token";
import { jsonWithProtocolVersion } from "@/lib/bitlab/response";
import { db } from "@/lib/db";

function getSignSecret(): string | null {
  return process.env.BITLAB_SIGN_SECRET?.trim() || null;
}

/**
 * Max lengths of the hints sent to BitLab. The goal is to avoid absurd
 * URLs (some missions have multi-paragraph `brief` values in the
 * seed). BitLab truncates at display time anyway.
 */
const TITLE_MAX = 120;
const INSTRUCTIONS_MAX = 300;

/**
 * Extracts a (title, instructions) pair to expose in the deep link so
 * BitLab can show a pedagogical reminder to the learner without
 * needing a cross-origin API call to BitQuest. These values are
 * NOT signed by the HMAC: purely cosmetic, validation happens
 * de preuve reste strictement serveur.
 */
function extractMissionHints(quest: {
  title: string | null;
  missionConfig: string | null;
}): { title: string; instructions: string } {
  const title = (quest.title ?? "").trim().slice(0, TITLE_MAX);
  let instructions = "";
  if (quest.missionConfig) {
    try {
      const cfg = JSON.parse(quest.missionConfig) as { brief?: unknown };
      if (typeof cfg.brief === "string") {
        instructions = cfg.brief.trim().slice(0, INSTRUCTIONS_MAX);
      }
    } catch {
      // corrupted missionConfig: silently ignored, hints are
      // optional. Audit log is handled elsewhere.
    }
  }
  return { title, instructions };
}

/**
 * POST /api/bitlab/deep-link: builds the BitLab deep-link URL.
 *
 * If BITLAB_SIGN_SECRET is configured, the URL is signed (`sig` and
 * `ts` params added). Otherwise the URL is unsigned (legacy behavior).
 * The client can call the endpoint without caring about the secret.
 */
export async function POST(req: Request) {
  // IP rate-limit BEFORE auth (anti-DoS), 4x the userId limit.
  if (!(await rateLimit(`bitlab-deep-link-ip:${clientIp(req)}`, 120, 60_000))) {
    return jsonWithProtocolVersion({ error: "Trop de requêtes depuis cette IP." }, { status: 429 });
  }
  const user = await authenticate(req);
  if (!user) return unauthorized();
  if (isCookieAuthenticated(req)) {
    const csrf = requireCsrf(req, user.token);
    if (!csrf.ok) return csrf.response;
  }
  if (!(await rateLimit(`bitlab-deep-link:${user.id}`, 30, 60_000))) {
    return jsonWithProtocolVersion({ error: "Trop de requêtes, patiente une minute." }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, bitlabDeepLinkSchema);
  if (!parsed.ok) return parsed.response;
  const { questCode, kind, network, returnTo } = parsed.data;

  // Quest lookup. Must exist, otherwise we refuse to create an orphan
  // attempt (avoids rows pointing at ghost quests).
  const quest = await db.quest.findUnique({
    where: { code: questCode },
    select: { id: true, title: true, missionConfig: true },
  });
  if (!quest) {
    return jsonWithProtocolVersion({ error: "Quête inconnue." }, { status: 404 });
  }

  // Create the durable attempt BEFORE signing the URL (survives
  // browser interruptions). Default TTL 2h, handled by createAttempt.
  const attempt = await createAttempt({
    userId: user.id,
    questId: quest.id,
    questCode,
    kind,
    network,
    returnTo,
  });

  const base =
    process.env.NEXT_PUBLIC_BITLAB_URL?.trim() || "https://bitlab.example/mission";

  const secret = getSignSecret();
  const extra: Record<string, string | number> = { attemptId: attempt.id };
  let signed = false;
  if (secret) {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({
      userId: user.id,
      questCode,
      kind,
      network,
      ts,
      secret,
      v: PROTOCOL_VERSION,
    });
    extra.ts = ts;
    extra.sig = sig;
    extra.v = PROTOCOL_VERSION;
    signed = true;
  }

  // Pedagogical hints (unsigned, purely UX).
  const { title, instructions } = extractMissionHints(quest);
  if (title) extra.title = title;
  if (instructions) extra.instructions = instructions;

  // GandalNexus launch token (LOT 2, lightweight SSO). Embedded in the URL,
  // consumed once by the BitLab server via
  // /api/auth/verify-launch-token. TTL 60s (voir launch-token.ts).
  const { token: launchToken } = await issueLaunchToken({
    userId: user.id,
    pseudo: user.pseudo,
    role: user.role,
    email: user.email,
    emailVerifiedAt: user.emailVerifiedAt,
  });
  extra.launch_token = launchToken;

  const url = buildBitlabDeepLink({
    base,
    questCode,
    kind,
    network,
    returnTo,
    extra,
  });

  return jsonWithProtocolVersion({
    ok: true,
    url,
    signed,
    protocolVersion: PROTOCOL_VERSION,
    attemptId: attempt.id,
    expiresAt: attempt.expiresAt.toISOString(),
    hasLaunchToken: true,
  });
}
