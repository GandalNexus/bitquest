import { createHash, createHmac } from "node:crypto";
import * as secp from "@noble/secp256k1";

/**
 * Schnorr-secp256k1 signature (BIP-340) for Certificate v2 (LOT 71).
 *
 * V1 uses symmetric HMAC-SHA256 (only the server can verify).
 * V2 uses Schnorr-secp256k1: the public key can be published
 * (see NIP-11 Nostr or /api/version) and any client can verify
 * offline.
 *
 * Secret:
 *   - `CERT_SIGN_PRIVKEY_HEX` env: 32 bytes hex (64 chars).
 *   - In prod, missing → throw.
 *   - In dev, missing → deterministic repeated `"dev"` key (never in
 *     prod; documented in CERTIFICATES_V2 §Secret).
 *
 * Signed format: `v2.<payloadB64url>.<sig64hex>`
 *   - `v2`: literal.
 *   - `<payload>`: canonicalized JSON (sorted keys), base64url.
 *   - `<sig>`: 64-byte Schnorr signature in hex (128 chars).
 */

/* ============================================================
 * Hashes: @noble/secp256k1 v3 requires injecting sha256 and
 * hmac-sha256 because it is modular (no crypto dependency).
 * We wire it to node:crypto on the server side.
 * ============================================================ */
let hashesInjected = false;
function ensureHashes(): void {
  if (hashesInjected) return;
  secp.hashes.sha256 = (msg) => createHash("sha256").update(msg).digest();
  secp.hashes.sha256Async = async (msg) =>
    createHash("sha256").update(msg).digest();
  secp.hashes.hmacSha256 = (key, msg) =>
    createHmac("sha256", key).update(msg).digest();
  secp.hashes.hmacSha256Async = async (key, msg) =>
    createHmac("sha256", key).update(msg).digest();
  hashesInjected = true;
}

/* ============================================================
 * Signing private key.
 * ============================================================ */
const DEV_FALLBACK_PRIVKEY_HEX =
  "6465766465766465766465766465766465766465766465766465766465766465"; // "devdev…" 32B

function getPrivateKeyBytes(): Uint8Array {
  const raw = process.env.CERT_SIGN_PRIVKEY_HEX?.trim() ?? "";
  const hex = /^[0-9a-f]{64}$/i.test(raw) ? raw : "";
  if (!hex) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "CERT_SIGN_PRIVKEY_HEX requis en production (64 hex chars).",
      );
    }
    return hexToBytes(DEV_FALLBACK_PRIVKEY_HEX);
  }
  return hexToBytes(hex);
}

/** Exposes the instance x-only public key (BIP-340, 32B hex). */
export function getInstancePublicKeyHex(): string {
  ensureHashes();
  const priv = getPrivateKeyBytes();
  const pub = secp.schnorr.getPublicKey(priv);
  return bytesToHex(pub);
}

/** `true` if a real Schnorr key (non dev-fallback) is configured. */
export function hasInstanceSchnorrKey(): boolean {
  const raw = process.env.CERT_SIGN_PRIVKEY_HEX?.trim() ?? "";
  return /^[0-9a-f]{64}$/i.test(raw);
}

/* ============================================================
 * Helpers encoding.
 * ============================================================ */
function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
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

/* ============================================================
 * Canonical payload = level-1 keys sorted, then JSON.stringify.
 * ============================================================ */
function canonicalize(payload: Record<string, unknown>): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(payload).sort(([a], [b]) => a.localeCompare(b)),
    ),
  );
}

/* ============================================================
 * API: sign + verify Schnorr v2.
 * ============================================================ */

/**
 * Signs a payload as v2 Schnorr. Returns the
 * `v2.<payloadB64url>.<sig64hex>` string.
 */
export async function signCertificateSchnorr(
  payload: Record<string, unknown>,
): Promise<string> {
  ensureHashes();
  const canonical = canonicalize(payload);
  const payloadB64 = b64urlEncode(Buffer.from(canonical));
  const msg = new TextEncoder().encode(payloadB64);
  const priv = getPrivateKeyBytes();
  const sig = await secp.schnorr.sign(msg, priv);
  return `v2.${payloadB64}.${bytesToHex(sig)}`;
}

/**
 * Verifies a v2 blob. Returns the decoded payload, or throws on
 * invalid signature/format.
 */
export async function verifyCertificateSchnorr(
  blob: string,
): Promise<Record<string, unknown>> {
  ensureHashes();
  const parts = blob.split(".");
  if (parts.length !== 3) throw new Error("Format certificat v2 invalide.");
  const [version, payloadB64, sigHex] = parts;
  if (version !== "v2") throw new Error(`Version ${version} non supportée.`);
  if (!/^[0-9a-f]{128}$/i.test(sigHex)) {
    throw new Error("Signature v2 malformée (128 hex attendus).");
  }

  const priv = getPrivateKeyBytes();
  const pub = secp.schnorr.getPublicKey(priv);
  const msg = new TextEncoder().encode(payloadB64);
  const sigBytes = hexToBytes(sigHex);
  const valid = await secp.schnorr.verify(sigBytes, msg, pub);
  if (!valid) throw new Error("Signature v2 invalide.");

  const json = b64urlDecode(payloadB64).toString("utf8");
  const parsed = JSON.parse(json) as unknown;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Payload v2 malformé.");
  }
  return parsed as Record<string, unknown>;
}

/**
 * Verifies a v2 Schnorr blob against a provided public key
 * (for an offline verifier that fetched the pubkey via
 * `/api/version` or NIP-11). Used mainly in tests; in prod the
 * `/api/certificates/verify` endpoint uses `verifyCertificateSchnorr`,
 * which resolves the server key.
 */
export async function verifyCertificateSchnorrWithPubkey(
  blob: string,
  pubkeyHex: string,
): Promise<Record<string, unknown>> {
  ensureHashes();
  const parts = blob.split(".");
  if (parts.length !== 3) throw new Error("Format certificat v2 invalide.");
  const [version, payloadB64, sigHex] = parts;
  if (version !== "v2") throw new Error(`Version ${version} non supportée.`);
  if (!/^[0-9a-f]{64}$/i.test(pubkeyHex)) {
    throw new Error("Pubkey Schnorr invalide (64 hex attendus).");
  }
  if (!/^[0-9a-f]{128}$/i.test(sigHex)) {
    throw new Error("Signature v2 malformée.");
  }
  const msg = new TextEncoder().encode(payloadB64);
  const valid = await secp.schnorr.verify(
    hexToBytes(sigHex),
    msg,
    hexToBytes(pubkeyHex),
  );
  if (!valid) throw new Error("Signature v2 invalide pour cette pubkey.");
  const json = b64urlDecode(payloadB64).toString("utf8");
  return JSON.parse(json) as Record<string, unknown>;
}
