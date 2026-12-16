/**
 * CHANNEL verification levels for `/api/bitlab/proof`: P2.4.
 *
 * Two levels declared per quest via `missionConfig.channelVerifyLevel`:
 *
 *   - `ONCHAIN` (default): lookup via LND REST (testnet4/signet/regtest)
 *     or mempool.space (mainnet, out of v1 scope). Strong verification.
 *   - `DECLARATIVE`: the learner enters a valid scid (regex),
 *     no network call. Useful for educational quests on testnet
 *     without LND infra available. The proof is explicitly marked
 *     `verifyLevel: "DECLARATIVE"` to distinguish it from strong proofs.
 *
 * NEVER use `DECLARATIVE` for a quest that grants real
 * rewards (sats). Reserved for educational rewards (XP).
 */

export const CHANNEL_VERIFY_LEVELS = ["ONCHAIN", "DECLARATIVE"] as const;
export type ChannelVerifyLevel = (typeof CHANNEL_VERIFY_LEVELS)[number];

export const DEFAULT_CHANNEL_VERIFY_LEVEL: ChannelVerifyLevel = "ONCHAIN";

/**
 * Reads the expected channel verification level from the missionConfig.
 * Robust to invalid JSON or a missing field.
 */
export function parseChannelVerifyLevel(
  missionConfigRaw: string | null | undefined,
): ChannelVerifyLevel {
  if (!missionConfigRaw) return DEFAULT_CHANNEL_VERIFY_LEVEL;
  try {
    const parsed = JSON.parse(missionConfigRaw) as { channelVerifyLevel?: unknown };
    const level = parsed.channelVerifyLevel;
    if (
      typeof level === "string" &&
      (CHANNEL_VERIFY_LEVELS as readonly string[]).includes(level)
    ) {
      return level as ChannelVerifyLevel;
    }
  } catch {
    // JSON invalide → fallback default silencieux.
  }
  return DEFAULT_CHANNEL_VERIFY_LEVEL;
}
