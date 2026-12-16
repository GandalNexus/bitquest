/**
 * Mapping missionType (Quest.missionType) → BitLabProof.kind.
 *
 * Used when a quest runs missionKind=BITLAB_PROOF: the UI and
 * l'endpoint de challenge doivent savoir quel type de preuve l'apprenant
 * is expected to provide (TX, BLOCK, ...).
 */

export type BitlabKind = "TX" | "BLOCK" | "INVOICE" | "CHANNEL" | "ADDRESS";

const MISSION_TO_KIND: Record<string, BitlabKind> = {
  tx_builder: "TX",
  block_explorer: "BLOCK",
  mine_nonce: "BLOCK",
  lightning_pay: "INVOICE",
  ln_invoice: "INVOICE",
  channel_open: "CHANNEL",
  ln_channel: "CHANNEL",
  address_derive: "ADDRESS",
};

export function toBitlabKind(missionType: string): BitlabKind {
  return MISSION_TO_KIND[missionType] ?? "TX";
}

/** Networks supported by /api/bitlab/proof. */
export const BITLAB_NETWORKS = ["testnet4", "signet", "regtest"] as const;
export type BitlabNetwork = (typeof BITLAB_NETWORKS)[number];

export function isBitlabNetwork(value: string): value is BitlabNetwork {
  return (BITLAB_NETWORKS as readonly string[]).includes(value);
}
