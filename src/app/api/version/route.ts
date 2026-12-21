import { PROTOCOL_VERSION } from "@/lib/bitlab/protocol";
import { jsonWithProtocolVersion } from "@/lib/bitlab/response";
import {
  getInstancePublicKeyHex,
  hasInstanceSchnorrKey,
} from "@/lib/certificates/schnorr";

export function GET(): Response {
  // LOT 71: expose the instance Schnorr pubkey when configured.
  // Format BIP-340 x-only 32B hex → compatible NIP-19 npub/hex.
  const schnorrEnabled = hasInstanceSchnorrKey();
  return jsonWithProtocolVersion({
    protocolVersion: PROTOCOL_VERSION,
    certificateVersion: schnorrEnabled ? 2 : 1,
    certificateVersions: schnorrEnabled ? [1, 2] : [1],
    signatureAlgos: schnorrEnabled
      ? ["hmac-sha256", "schnorr-secp256k1"]
      : ["hmac-sha256"],
    publicKey: schnorrEnabled ? getInstancePublicKeyHex() : null,
    release: process.env.npm_package_version ?? "0.0.0",
    commitHash: process.env.BITQUEST_COMMIT_SHA ?? null,
    issuer: process.env.NEXT_PUBLIC_BITQUEST_HOST ?? "bitquest.local",
    builtAt: process.env.BITQUEST_BUILT_AT ?? null,
  });
}
