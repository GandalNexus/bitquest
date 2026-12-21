import crypto from "node:crypto";

/** Salt size in bytes (= 32 hex chars). */
export const SALT_BYTES = 16;

/** scrypt hash size in bytes (= 64 hex chars). */
export const HASH_BYTES = 32;

const SALT_HEX_LENGTH = SALT_BYTES * 2;
const HASH_HEX_LENGTH = HASH_BYTES * 2;
const HEX_RE = /^[0-9a-f]+$/i;

/**
 * Produces a scrypt hash stored in `salt:hash` format (hex:hex).
 * Non-deterministic: each call generates a fresh salt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(SALT_BYTES).toString("hex");
  const hash = crypto.scryptSync(password, salt, HASH_BYTES).toString("hex");
  return `${salt}:${hash}`;
}

/**
 * Verifies that a `password` matches a `stored` string in `salt:hash` format.
 *
 * Returns false (never throws) for any invalid input: null stored,
 * malformed format, non-hex parts, wrong lengths. Timing on the crypto
 * layer stays constant for well-formed stored strings.
 */
export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (typeof stored !== "string" || stored.length === 0) return false;

  // Strict separator: exactly ONE ':' in the string.
  // `indexOf` + `lastIndexOf` prevents allowing "salt:hash:extra".
  const firstColon = stored.indexOf(":");
  if (firstColon === -1) return false;
  if (firstColon !== stored.lastIndexOf(":")) return false;

  const salt = stored.slice(0, firstColon);
  const hash = stored.slice(firstColon + 1);
  if (salt.length === 0 || hash.length === 0) return false;

  // Strict length + hex charset for both halves. Buffer.from(_, 'hex')
  // silently ignores invalid bytes: we reject before that.
  if (salt.length !== SALT_HEX_LENGTH || !HEX_RE.test(salt)) return false;
  if (hash.length !== HASH_HEX_LENGTH || !HEX_RE.test(hash)) return false;

  let hashBuf: Buffer;
  let checkBuf: Buffer;
  try {
    hashBuf = Buffer.from(hash, "hex");
    // scryptSync can throw on an invalid password string (rare: control
    // chars accepted, UTF-8 OK), so we wrap defensively.
    checkBuf = crypto.scryptSync(password, salt, HASH_BYTES);
  } catch {
    return false;
  }

  // Defense in depth: the regexes already guarantee this equality,
  // but re-check it before timingSafeEqual, which throws a RangeError
  // (historical bug: auth/route.ts without this check ⇒ crash on truncated hash).
  if (hashBuf.length !== checkBuf.length) return false;

  return crypto.timingSafeEqual(hashBuf, checkBuf);
}
