import { decode as decodeBolt11 } from "light-bolt11-decoder";
import { logger } from "@/lib/log";

const log = logger("bolt11");

interface GenericSection {
  name: string;
  letters?: string;
  value?: unknown;
}

export interface DecodedInvoice {
  amountSats: number | null;
  amountMsat: number | null;
  network: "testnet" | "signet" | "regtest" | "mainnet";
  timestamp: number;
  expiry: number; // seconds since timestamp (BOLT11 default = 3600)
  paymentHash: string | null;
  description: string | null;
  payeeNodeKey: string;
}

/** Prefix to network. `lntb` = testnet, `lnbs` = signet, `lnbcrt` = regtest, `lnbc` = mainnet. */
function prefixToNetwork(prefix: string): DecodedInvoice["network"] {
  const p = prefix.toLowerCase();
  if (p.startsWith("lntb")) return "testnet";
  if (p.startsWith("lnbs")) return "signet";
  if (p.startsWith("lnbcrt")) return "regtest";
  if (p.startsWith("lnbc")) return "mainnet";
  return "mainnet"; // safe default: rejected downstream
}

function sectionValue(sections: GenericSection[], name: string): unknown {
  return sections.find((s) => s.name === name)?.value;
}

function amountToMsat(letters: string | undefined, rawValue: unknown): number | null {
  if (typeof rawValue !== "string" && typeof rawValue !== "number") return null;
  const value = Number(rawValue);
  if (!Number.isFinite(value) || value <= 0 || !Number.isInteger(value)) return null;
  switch (letters ?? "") {
    case "":
      return value;
    case "m":
      return value * 100_000_000;
    case "u":
      return value * 100_000;
    case "n":
      return value * 100;
    case "p":
      return value % 10 === 0 ? value / 10 : null;
    default:
      return null;
  }
}

/**
 * Decodes a BOLT11 invoice into a normalized shape.
 * Throws when the invoice is malformed or targets mainnet.
 */
export function decodeInvoice(invoice: string): DecodedInvoice {
  let decoded: ReturnType<typeof decodeBolt11>;
  try {
    decoded = decodeBolt11(invoice);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "bolt11 decode failed");
    throw new Error("Invoice BOLT11 mal formée.");
  }

  const sections = decoded.sections as unknown as GenericSection[];

  // Bech32 separator: everything before the first "1" is the HRP
  // (lntb2500m, lnbcrt, ...). Works regardless of section naming.
  const hrp = decoded.paymentRequest.split("1")[0] ?? "";
  const network = prefixToNetwork(hrp);
  if (network === "mainnet") {
    throw new Error("BitQuest refuse les invoices mainnet (v1 pédagogique uniquement).");
  }

  const amount = sections.find((s) => s.name === "amount");
  const amountMsat = amountToMsat(amount?.letters, amount?.value);
  const amountSats =
    amountMsat !== null && amountMsat % 1000 === 0 ? amountMsat / 1000 : null;

  const timestamp = sectionValue(sections, "timestamp");
  const expiry = sectionValue(sections, "expiry");
  const paymentHash = sectionValue(sections, "payment_hash");
  const description = sectionValue(sections, "description");
  const payee = sectionValue(sections, "payee");

  return {
    amountSats,
    amountMsat,
    network,
    timestamp: typeof timestamp === "number" ? timestamp : 0,
    expiry: typeof expiry === "number" ? expiry : 3600,
    paymentHash: typeof paymentHash === "string" && /^[0-9a-f]{64}$/i.test(paymentHash)
      ? paymentHash.toLowerCase()
      : null,
    description: typeof description === "string" ? description : null,
    payeeNodeKey: typeof payee === "string" ? payee : "",
  };
}
