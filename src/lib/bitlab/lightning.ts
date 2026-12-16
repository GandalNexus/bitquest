import { logger } from "@/lib/log";
import { getLndConfig, getChannelViaLnd } from "./lnd";
import type { Network } from "./mempool";

const log = logger("lightning");

/* ============================================================
 * LightningClient: Phase 3 (CHANNEL lookup).
 *
 * Minimal client for mempool.space /api/v1/lightning/channels/{id}.
 *
 * Scope: fetch public metadata of a Lightning channel
 * (capacity, status, pubkeys of both nodes) to verify the proof
 * of a BITLAB_PROOF mission, kind=CHANNEL.
 *
 * Documented limitation: mempool.space only indexes mainnet for
 * Lightning. The testnet4/signet/regtest networks have no
 * reliable public explorer; a future LND REST client could
 * cover those cases (opening + verification via their own node).
 * ============================================================ */

export interface ChannelInfo {
  id: string;
  shortId: string | null;
  capacity: number;
  status: string;
  transactionId: string | null;
  transactionVout: number | null;
  nodeLeftPub: string | null;
  nodeRightPub: string | null;
}

/** Short channel ID (`<block>x<tx>x<vout>`) or numeric channel ID. */
export function isValidChannelIdentifier(value: string): boolean {
  const trimmed = value.trim();
  if (/^\d+x\d+x\d+$/.test(trimmed)) return true;
  if (/^\d{10,24}$/.test(trimmed)) return true;
  return false;
}

const MEMPOOL_LIGHTNING_BASE =
  process.env.MEMPOOL_LIGHTNING_API_URL ?? "https://mempool.space/api/v1/lightning";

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

interface MempoolChannelRaw {
  id?: string | number;
  short_id?: string;
  capacity?: number;
  status?: string;
  transaction_id?: string;
  transaction_vout?: number;
  node_left?: { public_key?: string };
  node_right?: { public_key?: string };
}

/**
 * Looks up a Lightning channel via mempool.space.
 * Returns null if not found (404) or if the explorer errors out.
 */
export async function getChannel(identifier: string): Promise<ChannelInfo | null> {
  const id = identifier.trim();
  if (!isValidChannelIdentifier(id)) {
    throw new Error("Identifiant de channel invalide (attendu : <block>x<tx>x<vout> ou chan_id).");
  }
  const url = `${MEMPOOL_LIGHTNING_BASE}/channels/${id}`;
  try {
    const res = await fetchWithTimeout(url);
    if (!res.ok) {
      log.warn({ status: res.status, url }, "channel lookup non-200");
      return null;
    }
    const raw = (await res.json()) as MempoolChannelRaw;
    return {
      id: String(raw.id ?? id),
      shortId: raw.short_id ?? null,
      capacity: typeof raw.capacity === "number" ? raw.capacity : 0,
      status: typeof raw.status === "string" ? raw.status : "unknown",
      transactionId: raw.transaction_id ?? null,
      transactionVout: typeof raw.transaction_vout === "number" ? raw.transaction_vout : null,
      nodeLeftPub: raw.node_left?.public_key ?? null,
      nodeRightPub: raw.node_right?.public_key ?? null,
    };
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), url }, "channel lookup failed");
    return null;
  }
}

/**
 * Lightning lookup dispatcher:
 *   - testnet4 / signet / regtest: LND REST if LND_REST_URL+LND_MACAROON_HEX
 *     are set. If LND is not configured, verification is not possible
 *     and the function returns null (the route handler will answer 501).
 *   - otherwise: mempool.space fallback (mainnet-only, fine for demo).
 */
export async function resolveChannel(
  network: Network,
  identifier: string,
): Promise<{ channel: ChannelInfo | null; source: "lnd" | "mempool" | "unavailable" }> {
  if (network === "testnet4" || network === "signet" || network === "regtest") {
    const cfg = getLndConfig();
    if (!cfg) {
      log.warn({ network }, "LND non configuré pour réseau testnet — vérif indisponible");
      return { channel: null, source: "unavailable" };
    }
    const channel = await getChannelViaLnd(identifier, cfg);
    return { channel, source: "lnd" };
  }
  const channel = await getChannel(identifier);
  return { channel, source: "mempool" };
}
