import { logger } from "@/lib/log";

const log = logger("mempool");

/* ============================================================
 * MempoolClient: Phase 3 foundation.
 *
 * Minimal client for mempool.space with its blockstream.info fallback.
 * We only expose the endpoints needed for proof verification of a
 * BitLab mission: tx lookup + block lookup.
 *
 * Intentionally simple: native fetch, short timeout, explicit fallback.
 * No cache for now (Redis + ETag can come later if needed).
 * ============================================================ */

export type Network = "testnet4" | "signet" | "regtest" | "mainnet";

export interface TxInfo {
  txid: string;
  confirmed: boolean;
  blockHeight: number | null;
  blockHash: string | null;
  feeSats: number;
  size: number;
  vout: { scriptpubkey_address?: string; value: number }[];
}

export interface BlockInfo {
  id: string; // hash
  height: number;
  timestamp: number;
  tx_count: number;
  miner?: string;
}

/** Base URLs per network. mainnet is listed for completeness but BitQuest must NEVER use it in v1. */
const BASES: Record<Network, { mempool: string; blockstream: string }> = {
  mainnet: {
    mempool: "https://mempool.space/api",
    blockstream: "https://blockstream.info/api",
  },
  testnet4: {
    mempool: "https://mempool.space/testnet4/api",
    blockstream: "https://blockstream.info/testnet/api",
  },
  signet: {
    mempool: "https://mempool.space/signet/api",
    blockstream: "https://blockstream.info/signet/api",
  },
  regtest: {
    // No public API; local usage expected via MEMPOOL_API_URL env override.
    mempool: process.env.MEMPOOL_API_URL ?? "http://localhost:8080/api",
    blockstream: process.env.MEMPOOL_API_URL ?? "http://localhost:8080/api",
  },
};

const DEFAULT_TIMEOUT_MS = 5_000;

async function fetchWithTimeout(url: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function tryGet<T>(primaryUrl: string, fallbackUrl: string): Promise<T> {
  try {
    const res = await fetchWithTimeout(primaryUrl);
    if (res.ok) return (await res.json()) as T;
    throw new Error(`mempool.space ${res.status}`);
  } catch (err) {
    log.warn(
      { err: err instanceof Error ? err.message : String(err), primaryUrl, fallbackUrl },
      "primary mempool failed, trying fallback",
    );
    const res = await fetchWithTimeout(fallbackUrl);
    if (!res.ok) throw new Error(`fallback ${res.status} on ${fallbackUrl}`);
    return (await res.json()) as T;
  }
}

/**
 * Fetches transaction info. Returns null if not found (404).
 * Both explorers have similar shapes: we normalize the fields that are
 * useful here to minimize coupling on the proof-validation side.
 */
export async function getTransaction(network: Network, txid: string): Promise<TxInfo | null> {
  if (network === "mainnet") {
    throw new Error("mainnet is intentionally unsupported in BitQuest v1");
  }
  const { mempool, blockstream } = BASES[network];
  try {
    const raw = await tryGet<{
      txid: string;
      status: { confirmed: boolean; block_height?: number; block_hash?: string };
      fee: number;
      size: number;
      vout: { scriptpubkey_address?: string; value: number }[];
    }>(`${mempool}/tx/${txid}`, `${blockstream}/tx/${txid}`);
    return {
      txid: raw.txid,
      confirmed: raw.status.confirmed,
      blockHeight: raw.status.block_height ?? null,
      blockHash: raw.status.block_hash ?? null,
      feeSats: raw.fee,
      size: raw.size,
      vout: raw.vout,
    };
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), txid }, "tx lookup failed");
    return null;
  }
}

export interface AddressStats {
  address: string;
  /** Total number of UTXOs that ever credited the address (confirmed). */
  fundedTxoCount: number;
  /** Sum in sats of received UTXOs (confirmed). */
  fundedTxoSumSats: number;
  /** UTXOs spent from this address. */
  spentTxoCount: number;
  spentTxoSumSats: number;
  /** Number of transactions touching this address (confirmed + mempool). */
  txCount: number;
}

/**
 * Fetches the on-chain stats of an address.
 *
 * - `null` if the address is unknown or the explorer returned 404.
 * - Both explorers (mempool.space / blockstream.info) return the
 *   same shape under `/address/<addr>`: an object with `chain_stats` and
 *   `mempool_stats`. We aggregate both for `txCount` and only take
 *   confirmed chain_stats for `fundedTxoSumSats`.
 */
export async function getAddressStats(
  network: Network,
  address: string,
): Promise<AddressStats | null> {
  if (network === "mainnet") {
    throw new Error("mainnet is intentionally unsupported in BitQuest v1");
  }
  const { mempool, blockstream } = BASES[network];
  const encoded = encodeURIComponent(address);
  try {
    const raw = await tryGet<{
      address: string;
      chain_stats: {
        funded_txo_count: number;
        funded_txo_sum: number;
        spent_txo_count: number;
        spent_txo_sum: number;
        tx_count: number;
      };
      mempool_stats: {
        tx_count: number;
      };
    }>(`${mempool}/address/${encoded}`, `${blockstream}/address/${encoded}`);
    return {
      address: raw.address,
      fundedTxoCount: raw.chain_stats.funded_txo_count,
      fundedTxoSumSats: raw.chain_stats.funded_txo_sum,
      spentTxoCount: raw.chain_stats.spent_txo_count,
      spentTxoSumSats: raw.chain_stats.spent_txo_sum,
      txCount: raw.chain_stats.tx_count + raw.mempool_stats.tx_count,
    };
  } catch (err) {
    log.warn(
      { err: err instanceof Error ? err.message : String(err), address },
      "address lookup failed",
    );
    return null;
  }
}

/** Fetches block info by hash. Returns null if not found. */
export async function getBlock(network: Network, hash: string): Promise<BlockInfo | null> {
  if (network === "mainnet") {
    throw new Error("mainnet is intentionally unsupported in BitQuest v1");
  }
  const { mempool, blockstream } = BASES[network];
  try {
    const raw = await tryGet<{
      id: string;
      height: number;
      timestamp: number;
      tx_count: number;
      extras?: { pool?: { name?: string } };
    }>(`${mempool}/block/${hash}`, `${blockstream}/block/${hash}`);
    return {
      id: raw.id,
      height: raw.height,
      timestamp: raw.timestamp,
      tx_count: raw.tx_count,
      miner: raw.extras?.pool?.name,
    };
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), hash }, "block lookup failed");
    return null;
  }
}
