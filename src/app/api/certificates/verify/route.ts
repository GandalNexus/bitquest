import { verifyCertificate } from "@/lib/certificates/sign";
import { verifyCertificateSchnorr } from "@/lib/certificates/schnorr";
import { clientIp, rateLimit } from "@/lib/bitquest/session";
import { jsonWithProtocolVersion } from "@/lib/bitlab/response";

/**
 * GET /api/certificates/verify?blob=<signed>
 *
 * Public endpoint (read-only) that verifies the signature of an
 * exported Certificate and returns its decoded payload.
 *
 * Usage :
 *   - A third-party relay / portfolio pastes the blob into this URL to
 *     confirm the certificate was really issued by this instance
 *     BitQuest (signature HMAC).
 *   - The signature is symmetric in V1: only the server can
 *     recompute it. V2 Schnorr-secp256k1 will enable offline verification.
 *
 * Security:
 *   - Public (no auth) but 60/60s per-IP rate limit to avoid
 *     pumping.
 *   - No DB write (pure crypto route).
 *   - No key exposure: only the verification result
 *     is returned.
 */
export async function GET(req: Request): Promise<Response> {
  if (!(await rateLimit(`cert-verify-ip:${clientIp(req)}`, 60, 60_000))) {
    return jsonWithProtocolVersion(
      { error: "Trop de requêtes depuis cette IP." },
      { status: 429 },
    );
  }

  const url = new URL(req.url);
  const blob = url.searchParams.get("blob")?.trim() ?? "";
  if (blob.length < 10 || blob.length > 8192) {
    return jsonWithProtocolVersion(
      { ok: false, error: "Paramètre blob manquant ou invalide." },
      { status: 400 },
    );
  }

  // LOT 71: v1 vs v2 detection by prefix.
  const isV2 = blob.startsWith("v2.");
  try {
    const payload = isV2
      ? await verifyCertificateSchnorr(blob)
      : verifyCertificate(blob);
    return jsonWithProtocolVersion({ ok: true, version: isV2 ? 2 : 1, payload });
  } catch (err) {
    return jsonWithProtocolVersion(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Vérification échouée.",
      },
      { status: 400 },
    );
  }
}
