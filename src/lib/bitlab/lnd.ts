import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { logger } from "@/lib/log";
import type { ChannelInfo } from "./lightning";

const log = logger("lnd");

/* ============================================================
 * LndClient: BitLab Phase 3, Lightning coverage on testnet/signet/regtest.
 *
 * Queries the LND REST API (`/v1/graph/edge/{chan_id}`) to check that
 * a channel exists. The operator runs their own LND node
 * (setup guide in docs/DOCKER_LND.md) and provides it via env vars:
 *   - LND_REST_URL          : https://<host>:8080
 *   - LND_MACAROON_HEX      : admin or read-only macaroon (hex)
 *   - LND_TLS_INSECURE=1    : ignore the self-signed cert in dev
 *
 * Deliberately minimal scope: no gRPC subscription, no
 * routing hints. Just reads one edge to validate a proof.
 * ============================================================ */

export interface LndConfig {
  url: string;
  macaroonHex: string;
  tlsInsecure: boolean;
  /** Decoded PEM CA (Buffer) when LND_TLS_CERT_B64 is provided. */
  tlsCa: Buffer | null;
}

/**
 * Decodes a base64-encoded PEM certificate. Returns null if the variable
 * is missing or if the content has no BEGIN CERTIFICATE block.
 */
export function decodeTlsCertB64(b64: string | undefined): Buffer | null {
  const trimmed = b64?.trim();
  if (!trimmed) return null;
  let pem: string;
  try {
    pem = Buffer.from(trimmed, "base64").toString("utf8");
  } catch {
    return null;
  }
  if (!pem.includes("-----BEGIN CERTIFICATE-----")) {
    log.warn({}, "LND_TLS_CERT_B64 ne contient pas un bloc PEM BEGIN CERTIFICATE");
    return null;
  }
  return Buffer.from(pem, "utf8");
}

export function getLndConfig(): LndConfig | null {
  const url = process.env.LND_REST_URL?.trim();
  const macaroonHex = process.env.LND_MACAROON_HEX?.trim();
  if (!url || !macaroonHex) return null;
  return {
    url,
    macaroonHex,
    tlsInsecure: process.env.LND_TLS_INSECURE === "1",
    tlsCa: decodeTlsCertB64(process.env.LND_TLS_CERT_B64),
  };
}

/** Tests whether the string is an LND chan_id (decimal uint64). */
export function isChanId(value: string): boolean {
  return /^\d{10,24}$/.test(value.trim());
}

/**
 * Converts a short channel ID (`<block>x<tx>x<vout>`) to the uint64
 * chan_id expected by LND (`(block << 40) | (tx << 16) | vout`).
 * Throws if the format is invalid.
 */
export function scidToChanId(scid: string): string {
  const parts = scid.trim().split("x");
  if (parts.length !== 3) {
    throw new Error("scid doit avoir 3 composantes <block>x<tx>x<vout>");
  }
  const [b, t, v] = parts;
  if (!/^\d+$/.test(b) || !/^\d+$/.test(t) || !/^\d+$/.test(v)) {
    throw new Error("scid : composantes non numériques");
  }
  const block = BigInt(b);
  const tx = BigInt(t);
  const vout = BigInt(v);
  const ZERO = BigInt(0);
  if (block < ZERO || tx < ZERO || vout < ZERO) {
    throw new Error("scid : composantes négatives");
  }
  return ((block << BigInt(40)) | (tx << BigInt(16)) | vout).toString(10);
}

/* --------- LND response → ChannelInfo mapping --------- */

export interface LndEdgeResponse {
  channel_id?: string | number;
  chan_point?: string;
  capacity?: string | number;
  node1_pub?: string;
  node2_pub?: string;
}

export function mapLndChannel(raw: LndEdgeResponse, fallbackId: string): ChannelInfo {
  const chanPoint = typeof raw.chan_point === "string" ? raw.chan_point.split(":") : null;
  const txid = chanPoint && chanPoint[0] ? chanPoint[0] : null;
  const vout = chanPoint && chanPoint[1] !== undefined ? Number(chanPoint[1]) : null;
  return {
    id: raw.channel_id !== undefined ? String(raw.channel_id) : fallbackId,
    shortId: null,
    capacity: Number(raw.capacity ?? 0),
    status: "active",
    transactionId: txid,
    transactionVout: Number.isFinite(vout) ? vout : null,
    nodeLeftPub: raw.node1_pub ?? null,
    nodeRightPub: raw.node2_pub ?? null,
  };
}

/* --------- HTTP request (testable via vi.mock on node:https) --------- */

const DEFAULT_TIMEOUT_MS = 5_000;

interface HttpResult {
  status: number;
  body: unknown;
}

function requestJson(
  cfg: LndConfig,
  path: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(path, cfg.url);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    const isHttps = parsed.protocol === "https:";
    // TLS precedence: pinned cert > insecure > strict (system default).
    const tlsOpts: Record<string, unknown> = {};
    if (isHttps) {
      if (cfg.tlsCa) {
        tlsOpts.ca = cfg.tlsCa;
        tlsOpts.rejectUnauthorized = true;
      } else {
        tlsOpts.rejectUnauthorized = !cfg.tlsInsecure;
      }
    }
    const req = (isHttps ? httpsRequest : httpRequest)(
      {
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: "GET",
        headers: {
          "Grpc-Metadata-macaroon": cfg.macaroonHex,
          Accept: "application/json",
        },
        ...tlsOpts,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let body: unknown = null;
          try {
            body = text.length > 0 ? JSON.parse(text) : null;
          } catch {
            body = null;
          }
          resolve({ status: res.statusCode ?? 0, body });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("lnd request timeout")));
    req.on("error", reject);
    req.end();
  });
}

/**
 * Fetches a channel via LND REST. Returns null if not found or
 * if the node responds with anything other than a 200.
 */
export async function getChannelViaLnd(
  identifier: string,
  cfg: LndConfig,
): Promise<ChannelInfo | null> {
  const id = identifier.trim();
  let chanId: string;
  try {
    chanId = /^\d+x\d+x\d+$/.test(id) ? scidToChanId(id) : id;
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), id }, "lnd: scid invalide");
    return null;
  }
  if (!isChanId(chanId)) {
    log.warn({ id, chanId }, "lnd: chan_id invalide");
    return null;
  }
  try {
    const { status, body } = await requestJson(cfg, `/v1/graph/edge/${chanId}`);
    if (status !== 200 || !body || typeof body !== "object") {
      log.warn({ status, chanId }, "lnd channel lookup non-200");
      return null;
    }
    return mapLndChannel(body as LndEdgeResponse, chanId);
  } catch (err) {
    log.warn(
      { err: err instanceof Error ? err.message : String(err), chanId },
      "lnd channel lookup failed",
    );
    return null;
  }
}
