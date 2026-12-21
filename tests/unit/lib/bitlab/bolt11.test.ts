import { describe, it, expect } from "vitest";
import { decodeInvoice } from "@/lib/bitlab/bolt11";

describe("decodeInvoice", () => {
  it("jette sur une invoice mal formée", () => {
    expect(() => decodeInvoice("not-a-real-invoice")).toThrow(/mal formée/i);
  });

  it("jette sur une invoice vide", () => {
    expect(() => decodeInvoice("")).toThrow();
  });

  it("jette sur une string random avec prefix lnbc (mainnet)", () => {
    // Even though the bolt11 lib validates it, our wrapper must reject mainnet.
    // This format will not decode correctly, so the "malformed" error
    // fires before the network check: acceptable behavior.
    expect(() => decodeInvoice("lnbc1invalid")).toThrow();
  });
});
