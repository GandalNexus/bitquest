import { SignJWT, jwtVerify } from "jose";
import { getRedis, isRedisStrict } from "@/lib/cache/redis";
import { logger } from "@/lib/log";
import { PROTOCOL_VERSION } from "@/lib/bitlab/protocol";

const log = logger("launch-token");

/* ============================================================
 * GandalNexus launch token: LOT 2 (unified authentication).
 *
 * Solves: BitLab did not know the BitQuest user. Now BitQuest issues a
 * short JWT (60s, single-use) identifying the learner.
 * BitLab calls `/api/auth/verify-launch-token` server-to-server to
 * get the profile (pseudo, role) and can store it in its own cookie.
 *
 * Security:
 *   - Signed HS256 (BITLAB_LAUNCH_SECRET > BITLAB_JWT_SECRET > CSRF_SECRET).
 *   - TTL 60 seconds: very short exploitation window.
 *   - Nonce consumed via Redis SET NX EX (anti-replay).
 *   - `v` versioning aligned with the rest of the GandalNexus protocol.
 *   - `aud: "bitlab-user"` differs from the mission JWT's `aud: "bitlab"`:
 *     prevents a launch token from being confused with a proof challenge.
 *   - `iss: "bitquest"`: same issuer, safe routing on the BitLab side.
 *
 * Do not confuse:
 *   - `bitlab/jwt.ts` → MISSION challenge (binds user+quest+kind to a proof).
 *   - `launch-token.ts` → USER identity (carries a minimal profile).
 * ============================================================ */

/**
 * TTL deliberately kept short: the window between
 *   GET /api/bitlab/deep-link → browser redirects to BitLab → BitLab
 *   POST /api/auth/verify-launch-token
 * must fit within a few seconds. 60s leaves margin without opening
 * the door to replay or theft via referrer leak.
 */
const DEFAULT_TTL_SECONDS = 60;

export interface LaunchTokenProfile {
  userId: string;
  pseudo: string;
  role: string;
  email: string | null;
  emailVerifiedAt: Date | null;
}

export interface LaunchTokenClaims extends LaunchTokenProfile {
  nonce: string;
  iat: number;
  exp: number;
  v: number;
}

function getSecretBytes(): Uint8Array {
  const secret =
    process.env.BITLAB_LAUNCH_SECRET ??
    process.env.BITLAB_JWT_SECRET ??
    process.env.CSRF_SECRET ??
    (process.env.NODE_ENV === "production"
      ? ""
      : "bitquest-dev-insecure-launch-secret");
  if (!secret) {
    throw new Error(
      "BITLAB_LAUNCH_SECRET (ou BITLAB_JWT_SECRET, CSRF_SECRET) requis en production.",
    );
  }
  return new TextEncoder().encode(secret);
}

function randomNonce(): string {
  const buf = new Uint8Array(16);
  crypto.getRandomValues(buf);
  return Buffer.from(buf).toString("base64url");
}

/**
 * Issues a signed launch token carrying the user identity.
 * Call only from an authenticated route.
 */
export async function issueLaunchToken(
  profile: LaunchTokenProfile,
  ttlSeconds: number = DEFAULT_TTL_SECONDS,
): Promise<{ token: string; expiresAt: Date; nonce: string }> {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + ttlSeconds;
  const nonce = randomNonce();
  const token = await new SignJWT({
    userId: profile.userId,
    pseudo: profile.pseudo,
    role: profile.role,
    email: profile.email,
    emailVerified: !!profile.emailVerifiedAt,
    nonce,
    v: PROTOCOL_VERSION,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("bitquest")
    .setAudience("bitlab-user")
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .sign(getSecretBytes());
  log.info(
    { userId: profile.userId, pseudo: profile.pseudo, v: PROTOCOL_VERSION, exp },
    "launch token issued",
  );
  return { token, expiresAt: new Date(exp * 1000), nonce };
}

/**
 * Verifies a launch token and consumes its nonce. Returns the decoded
 * claims on success. Throws an error otherwise.
 *
 * Replay: without Redis, anti-replay is disabled (single-instance dev),
 * documented via warn log.
 */
export async function verifyLaunchToken(token: string): Promise<LaunchTokenClaims> {
  const { payload } = await jwtVerify(token, getSecretBytes(), {
    issuer: "bitquest",
    audience: "bitlab-user",
  });

  const claims = payload as unknown as Record<string, unknown>;
  const { userId, pseudo, role, nonce, v } = claims;
  if (
    typeof userId !== "string" ||
    typeof pseudo !== "string" ||
    typeof role !== "string" ||
    typeof nonce !== "string" ||
    typeof v !== "number"
  ) {
    throw new Error("Launch token : claims incomplètes.");
  }
  if (!Number.isInteger(v) || v < 1) {
    throw new Error("Launch token : version de protocole invalide.");
  }
  if (v > PROTOCOL_VERSION) {
    throw new Error(
      `Launch token : version non supportée (serveur: ${PROTOCOL_VERSION}, token: ${v}).`,
    );
  }

  const redis = await getRedis();
  if (redis) {
    const key = `launch:nonce:${nonce}`;
    // Anti-replay window: 10 min (widely covers the token's 60s TTL
    // + tolerates client retries with backoff).
    const result = await redis.set(key, userId, "EX", 600, "NX");
    if (result === null) {
      throw new Error("Launch token déjà consommé (replay bloqué).");
    }
  } else if (isRedisStrict()) {
    // Fail-closed: in prod, missing Redis = refusal. A launch token
    // without anti-replay verification = an open replay window.
    log.error({ nonce }, "redis indisponible en mode strict : refus anti-replay");
    throw new Error("Service anti-replay indisponible — réessaie dans quelques secondes.");
  } else {
    log.warn({ nonce }, "redis indisponible : anti-replay launch token désactivé (dev)");
  }

  const email = typeof claims.email === "string" ? claims.email : null;
  const emailVerifiedAt =
    claims.emailVerified === true ? new Date() : null;

  return {
    userId,
    pseudo,
    role,
    email,
    emailVerifiedAt,
    nonce,
    v,
    iat: claims.iat as number,
    exp: claims.exp as number,
  };
}

/** Helper for handlers: returns the formatted error response. */
export async function verifyLaunchTokenOrRespond(
  token: string,
): Promise<
  | { ok: true; claims: LaunchTokenClaims }
  | { ok: false; response: Response }
> {
  try {
    const claims = await verifyLaunchToken(token);
    return { ok: true, claims };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Launch token invalide.";
    return {
      ok: false,
      response: Response.json({ error: message }, { status: 400 }),
    };
  }
}

/** Renders the server `exp` on the caller side for header-based TTL. */
export const LAUNCH_TOKEN_TTL_SECONDS = DEFAULT_TTL_SECONDS;

/* ============================================================
 * SESSION TOKEN GandalNexus (LOT final).
 *
 * After consuming a launch_token (single-use, 60s), BitLab receives
 * a long-lived `sessionToken` (2h) that it stores in sessionStorage and
 * uses it to call BitQuest user-scoped CORS endpoints (e.g.
 * /api/bitlab/me/attempts).
 *
 * Differences from the launch_token:
 *   - aud: "bitlab-session" (cryptographic anti-confusion).
 *   - No nonce: multiple uses allowed.
 *   - TTL 2h: covers a typical working session in BitLab.
 *   - No server-side replay check: revocation goes through
 *     natural expiration.
 *
 * WARNING: this token grants read access to BitQuest user-scoped data.
 * It must NOT be used for mutations (it does not go through CSRF).
 * Endpoints accepting it must be strictly GET + user-scoped.
 * ============================================================ */

const SESSION_TOKEN_TTL_SECONDS = 2 * 60 * 60; // 2h

export interface SessionTokenClaims {
  userId: string;
  pseudo: string;
  role: string;
  iat: number;
  exp: number;
  v: number;
}

/** Issues a long-lived session token. No nonce, multiple uses OK. */
export async function issueSessionToken(
  profile: Pick<LaunchTokenProfile, "userId" | "pseudo" | "role">,
  ttlSeconds: number = SESSION_TOKEN_TTL_SECONDS,
): Promise<{ token: string; expiresAt: Date }> {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + ttlSeconds;
  const token = await new SignJWT({
    userId: profile.userId,
    pseudo: profile.pseudo,
    role: profile.role,
    v: PROTOCOL_VERSION,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("bitquest")
    .setAudience("bitlab-session")
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .sign(getSecretBytes());
  log.info(
    { userId: profile.userId, pseudo: profile.pseudo, v: PROTOCOL_VERSION, exp },
    "session token issued",
  );
  return { token, expiresAt: new Date(exp * 1000) };
}

/** Verifies a session token. No nonce check (multiple uses). */
export async function verifySessionToken(token: string): Promise<SessionTokenClaims> {
  const { payload } = await jwtVerify(token, getSecretBytes(), {
    issuer: "bitquest",
    audience: "bitlab-session",
  });
  const claims = payload as unknown as Record<string, unknown>;
  const { userId, pseudo, role, v } = claims;
  if (
    typeof userId !== "string" ||
    typeof pseudo !== "string" ||
    typeof role !== "string" ||
    typeof v !== "number"
  ) {
    throw new Error("Session token : claims incomplètes.");
  }
  if (!Number.isInteger(v) || v < 1) {
    throw new Error("Session token : version invalide.");
  }
  if (v > PROTOCOL_VERSION) {
    throw new Error(
      `Session token : version non supportée (serveur: ${PROTOCOL_VERSION}, token: ${v}).`,
    );
  }
  return {
    userId,
    pseudo,
    role,
    v,
    iat: claims.iat as number,
    exp: claims.exp as number,
  };
}

/** Helper: extracts and verifies the session token from Authorization: Bearer. */
export async function verifySessionFromRequest(
  req: Request,
): Promise<SessionTokenClaims | null> {
  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.toLowerCase().startsWith("bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    return await verifySessionToken(token);
  } catch {
    return null;
  }
}

export const SESSION_TOKEN_TTL = SESSION_TOKEN_TTL_SECONDS;
