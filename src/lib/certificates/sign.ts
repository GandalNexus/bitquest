import crypto from "crypto";

/**
 * HMAC-SHA256 signature for exportable certificates (LOT 28).
 *
 * V1: symmetric HMAC signature: fast, no external dependency.
 * V2+ (future NIP/Nostr): asymmetric schnorr-secp256k1 signature with
 * the BitQuest instance public key published as NIP-11.
 *
 * Signed format: `v1.base64url(payloadJson).base64url(signature)`
 *
 * Secret (priority order):
 *   1. `CERT_SIGN_SECRET` (dedicated, recommended in prod)
 *   2. `CSRF_SECRET` (dev fallback)
 *   3. dev-only insecure (throw when NODE_ENV=production)
 */

const PROTOCOL_VERSION = "v1" as const;

function getSecret(): Buffer {
  const dedicated = process.env.CERT_SIGN_SECRET?.trim();
  if (dedicated && dedicated.length >= 16) return Buffer.from(dedicated);
  const csrf = process.env.CSRF_SECRET?.trim();
  if (csrf && csrf.length >= 16) return Buffer.from(csrf);
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "CERT_SIGN_SECRET requis en production (≥ 16 caractères).",
    );
  }
  return Buffer.from("dev-cert-sign-insecure-fallback-bitquest");
}

function b64urlEncode(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function b64urlDecode(s: string): Buffer {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

export interface CertificatePayload {
  /** Certificate protocol version */
  v: 1;
  /** Prisma ID of the Certificate (stable) */
  certificateId: string;
  /** ID of the source Attestation */
  attestationId: string;
  /** Holder userId, useful for offline verification */
  userId: string;
  /** Attestation kind (QUEST, COURSE, BADGE_EARNED) */
  kind: string;
  /** Target code (e.g. quest code) */
  targetCode: string;
  /** Human title (denormalized for offline display) */
  targetTitle: string;
  /** Issue instant (ISO 8601) */
  issuedAt: string;
  /** Free-form payload (xpEarned, satsEarned, …) */
  metadata: Record<string, unknown>;
  /** Holder pseudo */
  pseudo: string;
  /** BitQuest instance (hostname) */
  issuer: string;
}

/**
 * Serializes + signs the payload. The JSON payload is canonicalized
 * by sorting level-1 keys (avoids undetectable variations).
 */
export function signCertificate(payload: CertificatePayload): string {
  const canonicalized = JSON.stringify(
    Object.fromEntries(
      Object.entries(payload).sort(([a], [b]) => a.localeCompare(b)),
    ),
  );
  const payloadB64 = b64urlEncode(Buffer.from(canonicalized));
  const sig = crypto.createHmac("sha256", getSecret()).update(payloadB64).digest();
  const sigB64 = b64urlEncode(sig);
  return `${PROTOCOL_VERSION}.${payloadB64}.${sigB64}`;
}

/**
 * Verifies and decodes a signed certificate. Throws if the signature
 * does not validate or the format is invalid.
 */
export function verifyCertificate(blob: string): CertificatePayload {
  const parts = blob.split(".");
  if (parts.length !== 3) throw new Error("Format certificat invalide.");
  const [version, payloadB64, sigB64] = parts;
  if (version !== PROTOCOL_VERSION) {
    throw new Error(`Version ${version} non supportée.`);
  }
  const expectedSig = crypto
    .createHmac("sha256", getSecret())
    .update(payloadB64)
    .digest();
  const providedSig = b64urlDecode(sigB64);
  if (
    expectedSig.length !== providedSig.length ||
    !crypto.timingSafeEqual(expectedSig, providedSig)
  ) {
    throw new Error("Signature certificat invalide.");
  }
  const json = b64urlDecode(payloadB64).toString("utf8");
  const parsed = JSON.parse(json) as unknown;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Payload certificat malformé.");
  }
  return parsed as CertificatePayload;
}
