/**
 * Bitcoin address validation on the BitQuest side: P0.4.
 *
 * Two verification levels are supported:
 *   - `FORMAT`: local validation (network prefix + charset + length).
 *     No network call. Default when no level is specified in the
 *     quest's missionConfig.
 *   - `USED`: `FORMAT` + mempool.space check (the address must have
 *     received at least one transaction). Requires explorer connectivity.
 *
 * Deliberately without full checksum validation (bech32 / base58check) to avoid
 * a heavy dependency. Prefix + length catch most errors; rare typos
 * (bad checksum, regex OK) are caught by the `USED` level.
 */

import type { Network } from "./mempool";

export const ADDRESS_VERIFY_LEVELS = ["FORMAT", "USED"] as const;
export type AddressVerifyLevel = (typeof ADDRESS_VERIFY_LEVELS)[number];

export const DEFAULT_ADDRESS_VERIFY_LEVEL: AddressVerifyLevel = "FORMAT";

/**
 * Patterns per network. Accepted:
 *   - bech32 (SegWit v0 P2WPKH / P2WSH + v1 Taproot P2TR)
 *   - base58 (P2PKH + P2SH)
 *
 * bech32 length: 14-74 chars (after the prefix). P2WPKH ≈ 42,
 * P2WSH ≈ 62, P2TR ≈ 62. Deliberately generous to cover
 * all the variants.
 */
interface AddressPattern {
  bech32: RegExp;
  base58: RegExp;
}

const ADDRESS_PATTERNS: Record<Exclude<Network, "mainnet">, AddressPattern> = {
  // Testnet4 and signet share the same human-readable prefixes.
  testnet4: {
    bech32: /^tb1[02-9ac-hj-np-z]{11,71}$/,
    base58: /^[mn2][1-9A-HJ-NP-Za-km-z]{25,39}$/,
  },
  signet: {
    bech32: /^tb1[02-9ac-hj-np-z]{11,71}$/,
    base58: /^[mn2][1-9A-HJ-NP-Za-km-z]{25,39}$/,
  },
  regtest: {
    bech32: /^bcrt1[02-9ac-hj-np-z]{11,71}$/,
    base58: /^[mn2][1-9A-HJ-NP-Za-km-z]{25,39}$/,
  },
};

export interface AddressFormatResult {
  valid: boolean;
  /** Detected format when valid=true. */
  format?: "bech32" | "base58";
  /** Message FR court quand valid=false. */
  reason?: string;
}

/**
 * Validates the format of a Bitcoin address for a given network.
 * Mainnet is explicitly rejected (out of BitQuest v1 scope).
 */
export function validateAddressFormat(network: Network, address: string): AddressFormatResult {
  if (network === "mainnet") {
    return { valid: false, reason: "mainnet n'est pas supporté sur BitQuest." };
  }
  const value = typeof address === "string" ? address.trim() : "";
  if (value.length === 0) {
    return { valid: false, reason: "Adresse vide." };
  }
  if (value.length > 100) {
    return { valid: false, reason: "Adresse trop longue (max 100 caractères)." };
  }
  const patterns = ADDRESS_PATTERNS[network];
  if (patterns.bech32.test(value)) {
    return { valid: true, format: "bech32" };
  }
  if (patterns.base58.test(value)) {
    return { valid: true, format: "base58" };
  }
  return {
    valid: false,
    reason: `Format d'adresse invalide pour ${network} (préfixes attendus : ${describeExpectedPrefixes(network)}).`,
  };
}

function describeExpectedPrefixes(network: Exclude<Network, "mainnet">): string {
  switch (network) {
    case "testnet4":
    case "signet":
      return "tb1… (bech32) ou m/n/2… (base58)";
    case "regtest":
      return "bcrt1… (bech32) ou m/n/2… (base58)";
  }
}

/**
 * Reads the expected address verification level from a quest's missionConfig.
 * Robust to invalid JSON or a missing field.
 */
export function parseAddressVerifyLevel(missionConfigRaw: string | null | undefined): AddressVerifyLevel {
  if (!missionConfigRaw) return DEFAULT_ADDRESS_VERIFY_LEVEL;
  try {
    const parsed = JSON.parse(missionConfigRaw) as { addressVerifyLevel?: unknown };
    const level = parsed.addressVerifyLevel;
    if (typeof level === "string" && (ADDRESS_VERIFY_LEVELS as readonly string[]).includes(level)) {
      return level as AddressVerifyLevel;
    }
  } catch {
    // Invalid JSON → silent default fallback (the rest of the mission flow
    // already has its own error handling for corrupted missionConfig).
  }
  return DEFAULT_ADDRESS_VERIFY_LEVEL;
}
