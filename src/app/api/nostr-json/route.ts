import { jsonWithProtocolVersion } from "@/lib/bitlab/response";
import {
  getInstancePublicKeyHex,
  hasInstanceSchnorrKey,
} from "@/lib/certificates/schnorr";

/**
 * GET /api/nostr-json: publicly reachable via the rewrite
 * `/.well-known/nostr.json` (voir next.config.ts).
 *
 * NIP-11 variant for BitQuest: exposes the Schnorr pubkey that signs
 * the Certificates v2. Lets any Nostr client or
 * portfolio verify a BitQuest attestation offline.
 *
 * Standard NIP-11 fields present (name, description, pubkey,
 * contact, supported_nips, software, version) + extension
 * `bitquest` with the ecosystem endpoints.
 *
 * Public, read-only, zero secrets. The pubkey is public by design.
 */
export function GET(): Response {
  const schnorrEnabled = hasInstanceSchnorrKey();
  const issuer = process.env.NEXT_PUBLIC_BITQUEST_HOST ?? "bitquest.local";
  return jsonWithProtocolVersion({
    name: `BitQuest · ${issuer}`,
    description:
      "BitQuest signe les Certificates des apprenants qui complètent une quête Bitcoin. La clé publique ci-dessous permet la vérification offline.",
    pubkey: schnorrEnabled ? getInstancePublicKeyHex() : null,
    contact: null,
    supported_nips: [11, 19],
    software: "https://github.com/your-username/bitquest",
    version: process.env.npm_package_version ?? "0.0.0",
    bitquest: {
      issuer,
      certificateVersions: schnorrEnabled ? [1, 2] : [1],
      verifyEndpoint: `https://${issuer}/api/certificates/verify`,
      verifyUi: `https://${issuer}/verify`,
    },
  });
}
