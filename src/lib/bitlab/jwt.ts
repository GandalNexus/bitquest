import { SignJWT, jwtVerify } from "jose";
import { getRedis, isRedisStrict } from "@/lib/cache/redis";
import { logger } from "@/lib/log";
import { PROTOCOL_VERSION } from "./protocol";

const log = logger("bitlab-jwt");

/* ============================================================
 * JWT challenge/nonce: Phase 3 BitLab.
 *
 * Flow :
 *   1. POST /api/bitlab/challenge issues an HS256 JWT with payload:
 *      { v, userId, questCode, kind, nonce, exp (1h) }
 *   2. The learner goes to solve the mission in BitLab.
 *   3. POST /api/bitlab/proof presents the JWT + the proof. The server:
 *      - verifies signature + expiry
 *      - verifies the nonce was not already consumed (Redis SETEX)
 *      - verifies the (userId, questCode, kind) pair matches the JWT
 *      - verifies v ≤ PROTOCOL_VERSION (backward compatibility)
 *      - marks the nonce as consumed
 *
 * Secret: BITLAB_JWT_SECRET in env (CSRF_SECRET fallback to avoid
 * duplicating it in dev). In prod, require an annual rotation.
 * ============================================================ */

const DEFAULT_TTL_SECONDS = 60 * 60; // 1 hour

/**
 * Re-export to keep existing imports compatible.
 * (`import { PROTOCOL_VERSION } from "@/lib/bitlab/jwt"`). The source
 * of truth is now `./protocol`, shared with the signed deep link.
 */
export { PROTOCOL_VERSION } from "./protocol";

export interface ChallengePayload {
  userId: string;
  questCode: string;
  kind: string;
  nonce: string;
  /**
   * ID of the associated MissionAttempt (LOT 1 unified integration).
   * Optional for compat with clients that do not go through /deep-link.
   */
  attemptId?: string;
}

export interface ChallengeClaims extends ChallengePayload {
  iat: number;
  exp: number;
  /** Protocol version. Absent on pre-versioning tokens. */
  v?: number;
}

function getSecretBytes(): Uint8Array {
  const secret =
    process.env.BITLAB_JWT_SECRET ??
    process.env.CSRF_SECRET ??
    (process.env.NODE_ENV === "production"
      ? ""
      : "bitquest-dev-insecure-bitlab-secret");
  if (!secret) {
    throw new Error("BITLAB_JWT_SECRET (ou CSRF_SECRET) est requis en production.");
  }
  return new TextEncoder().encode(secret);
}

function randomNonce(): string {
  // 128 bits, base64url, 22 chars without padding.
  const buf = new Uint8Array(16);
  crypto.getRandomValues(buf);
  return Buffer.from(buf).toString("base64url");
}

/** Signs a challenge JWT. Expires in `ttlSeconds` seconds. */
export async function issueChallenge(
  payload: ChallengePayload,
  ttlSeconds: number = DEFAULT_TTL_SECONDS,
): Promise<{ token: string; expiresAt: Date }> {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + ttlSeconds;
  // Explicitly omit attemptId from the token when absent to keep it minimal.
  const tokenPayload: Record<string, unknown> = {
    userId: payload.userId,
    questCode: payload.questCode,
    kind: payload.kind,
    nonce: payload.nonce,
    v: PROTOCOL_VERSION,
  };
  if (payload.attemptId) tokenPayload.attemptId = payload.attemptId;
  const token = await new SignJWT(tokenPayload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("bitquest")
    .setAudience("bitlab")
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .sign(getSecretBytes());

  log.info(
    {
      userId: payload.userId,
      questCode: payload.questCode,
      kind: payload.kind,
      attemptId: payload.attemptId,
      v: PROTOCOL_VERSION,
      exp,
    },
    "bitlab challenge issued",
  );
  return { token, expiresAt: new Date(exp * 1000) };
}

/**
 * Verifies signature + expiry + nonce uniqueness (via Redis when available).
 *
 * - Without Redis: the uniqueness check is a no-op. Replay risk in
 *   single-instance dev is acceptable, documented.
 * - Returns the decoded claims on success.
 */
export async function verifyChallenge(token: string): Promise<ChallengeClaims> {
  const { payload } = await jwtVerify(token, getSecretBytes(), {
    issuer: "bitquest",
    audience: "bitlab",
  });

  const claims = payload as unknown as ChallengeClaims;
  if (!claims.userId || !claims.questCode || !claims.kind || !claims.nonce) {
    throw new Error("JWT bitlab : claims incomplètes.");
  }

  // Version check. Pre-versioning tokens (v absent) are
  // tolerated during the natural expiration window (1h max).
  if (claims.v !== undefined) {
    if (!Number.isInteger(claims.v) || claims.v < 1) {
      throw new Error("JWT bitlab : version de protocole invalide.");
    }
    if (claims.v > PROTOCOL_VERSION) {
      throw new Error(
        `JWT bitlab : version de protocole non supportée (serveur: ${PROTOCOL_VERSION}, token: ${claims.v}).`,
      );
    }
  }

  const redis = await getRedis();
  if (redis) {
    const key = `bitlab:nonce:${claims.nonce}`;
    // SETNX + EXPIRE combined via SET ... NX EX: atomic, race-safe.
    const result = await redis.set(key, claims.userId, "EX", DEFAULT_TTL_SECONDS, "NX");
    if (result === null) {
      throw new Error("Nonce BitLab déjà consommé (replay bloqué).");
    }
  } else if (isRedisStrict()) {
    // Fail-closed: in prod, anti-replay cannot be guaranteed without Redis.
    log.error({ nonce: claims.nonce }, "redis indisponible en mode strict : refus challenge");
    throw new Error("Service anti-replay indisponible — réessaie dans quelques secondes.");
  } else {
    log.warn({ nonce: claims.nonce }, "redis indisponible : anti-replay désactivé en dev");
  }

  return claims;
}

/** Helper for handlers. Returns a formatted 400 Response on error. */
export async function verifyChallengeOrRespond(
  token: string,
): Promise<{ ok: true; claims: ChallengeClaims } | { ok: false; response: Response }> {
  try {
    const claims = await verifyChallenge(token);
    return { ok: true, claims };
  } catch (err) {
    const message = err instanceof Error ? err.message : "JWT bitlab invalide.";
    return {
      ok: false,
      response: Response.json({ error: message }, { status: 400 }),
    };
  }
}

export function freshNonce(): string {
  return randomNonce();
}
