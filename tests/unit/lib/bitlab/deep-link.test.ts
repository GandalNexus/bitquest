import { describe, it, expect } from "vitest";
import {
  buildBitlabDeepLink,
  parseBitlabReturn,
  signDeepLinkPayload,
  verifyDeepLinkPayload,
} from "@/lib/bitlab/deep-link";
import { PROTOCOL_VERSION } from "@/lib/bitlab/protocol";

describe("buildBitlabDeepLink", () => {
  it("encode les paramètres obligatoires", () => {
    const url = buildBitlabDeepLink({
      base: "https://bitlab.example/mission",
      questCode: "tx-basics",
      kind: "TX",
      network: "testnet4",
      returnTo: "https://bitquest.local/quests/tx-basics",
    });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe("https://bitlab.example/mission");
    expect(parsed.searchParams.get("questCode")).toBe("tx-basics");
    expect(parsed.searchParams.get("kind")).toBe("TX");
    expect(parsed.searchParams.get("network")).toBe("testnet4");
    expect(parsed.searchParams.get("returnTo")).toBe(
      "https://bitquest.local/quests/tx-basics",
    );
  });

  it("ajoute les extras non-null et ignore undefined", () => {
    const url = buildBitlabDeepLink({
      base: "https://bitlab.example/mission",
      questCode: "tx-basics",
      kind: "TX",
      network: "testnet4",
      returnTo: "https://bitquest.local/q",
      extra: { target: 45000, feeSats: undefined, nonce: "abc" },
    });
    const parsed = new URL(url);
    expect(parsed.searchParams.get("target")).toBe("45000");
    expect(parsed.searchParams.get("nonce")).toBe("abc");
    expect(parsed.searchParams.has("feeSats")).toBe(false);
  });

  it("gère un base qui contient déjà des params (merge non destructif)", () => {
    const url = buildBitlabDeepLink({
      base: "https://bitlab.example/mission?theme=dark",
      questCode: "x",
      kind: "TX",
      network: "testnet4",
      returnTo: "https://bitquest.local",
    });
    const parsed = new URL(url);
    expect(parsed.searchParams.get("theme")).toBe("dark");
    expect(parsed.searchParams.get("questCode")).toBe("x");
  });

  it("URL-encode les valeurs avec caractères spéciaux", () => {
    const url = buildBitlabDeepLink({
      base: "https://bitlab.example/mission",
      questCode: "x",
      kind: "TX",
      network: "testnet4",
      returnTo: "https://bitquest.local/q?code=tx-basics&x=1",
    });
    const parsed = new URL(url);
    expect(parsed.searchParams.get("returnTo")).toBe(
      "https://bitquest.local/q?code=tx-basics&x=1",
    );
  });
});

describe("parseBitlabReturn", () => {
  const hex64 = "a".repeat(64);

  it("retourne null si bitlab_result absent", () => {
    const params = new URLSearchParams(`kind=TX&network=testnet4&txid=${hex64}`);
    expect(parseBitlabReturn(params)).toBeNull();
  });

  it("parse une transaction valide", () => {
    const params = new URLSearchParams(
      `bitlab_result=1&kind=TX&network=testnet4&txid=${hex64}`,
    );
    expect(parseBitlabReturn(params)).toEqual({
      kind: "TX",
      network: "testnet4",
      value: hex64,
    });
  });

  it("parse un bloc via hash", () => {
    const params = new URLSearchParams(
      `bitlab_result=1&kind=BLOCK&network=signet&hash=${hex64}`,
    );
    expect(parseBitlabReturn(params)).toEqual({
      kind: "BLOCK",
      network: "signet",
      value: hex64,
    });
  });

  it("refuse un kind inconnu", () => {
    const params = new URLSearchParams(
      `bitlab_result=1&kind=FOO&network=testnet4&txid=${hex64}`,
    );
    expect(parseBitlabReturn(params)).toBeNull();
  });

  it("refuse un hex64 mal formé", () => {
    const params = new URLSearchParams(
      `bitlab_result=1&kind=TX&network=testnet4&txid=short`,
    );
    expect(parseBitlabReturn(params)).toBeNull();
  });

  it("refuse si network manque", () => {
    const params = new URLSearchParams(
      `bitlab_result=1&kind=TX&txid=${hex64}`,
    );
    expect(parseBitlabReturn(params)).toBeNull();
  });

  it("normalise en minuscules et trim", () => {
    const upper = "A".repeat(64);
    const params = new URLSearchParams(
      `bitlab_result=1&kind=TX&network=testnet4&txid=${upper}`,
    );
    expect(parseBitlabReturn(params)?.value).toBe("a".repeat(64));
  });

  it("parse une invoice BOLT11 valide (bolt11=)", () => {
    const invoice = "lntb100n1pabcdefghij";
    const params = new URLSearchParams(
      `bitlab_result=1&kind=INVOICE&network=testnet4&bolt11=${invoice}`,
    );
    expect(parseBitlabReturn(params)).toEqual({
      kind: "INVOICE",
      network: "testnet4",
      value: invoice,
    });
  });

  it("refuse une invoice BOLT11 mal formée (manque ln)", () => {
    const params = new URLSearchParams(
      `bitlab_result=1&kind=INVOICE&network=testnet4&bolt11=garbage123`,
    );
    expect(parseBitlabReturn(params)).toBeNull();
  });

  it("parse un scid CHANNEL (format <b>x<t>x<v>)", () => {
    const params = new URLSearchParams(
      `bitlab_result=1&kind=CHANNEL&network=testnet4&scid=859100x1234x0`,
    );
    expect(parseBitlabReturn(params)?.value).toBe("859100x1234x0");
  });

  it("parse un chan_id CHANNEL (uint64 décimal)", () => {
    const params = new URLSearchParams(
      `bitlab_result=1&kind=CHANNEL&network=testnet4&scid=944590439503233024`,
    );
    expect(parseBitlabReturn(params)?.value).toBe("944590439503233024");
  });

  it("parse une adresse ADDRESS (bech32)", () => {
    const params = new URLSearchParams(
      `bitlab_result=1&kind=ADDRESS&network=testnet4&address=tb1qexampleaddress123`,
    );
    expect(parseBitlabReturn(params)?.value).toBe("tb1qexampleaddress123");
  });
});

describe("signDeepLinkPayload / verifyDeepLinkPayload", () => {
  const baseArgs = {
    userId: "user_abc",
    questCode: "tx-basics",
    kind: "TX" as const,
    network: "testnet4",
    secret: "s3cret-hmac-key-at-least-16-bytes",
  };

  it("produit une signature stable pour les mêmes inputs", () => {
    const ts = 1_700_000_000;
    const a = signDeepLinkPayload({ ...baseArgs, ts });
    const b = signDeepLinkPayload({ ...baseArgs, ts });
    expect(a).toBe(b);
    expect(a.length).toBeGreaterThan(20); // base64url(32 bytes) ≈ 43 chars
  });

  it("change la signature quand un champ change", () => {
    const ts = 1_700_000_000;
    const base = signDeepLinkPayload({ ...baseArgs, ts });
    expect(signDeepLinkPayload({ ...baseArgs, ts, questCode: "utxo" })).not.toBe(base);
    expect(signDeepLinkPayload({ ...baseArgs, ts, network: "signet" })).not.toBe(base);
    expect(signDeepLinkPayload({ ...baseArgs, ts, kind: "BLOCK" })).not.toBe(base);
    expect(signDeepLinkPayload({ ...baseArgs, ts, userId: "other" })).not.toBe(base);
    expect(signDeepLinkPayload({ ...baseArgs, ts: ts + 1 })).not.toBe(base);
  });

  it("vérifie une signature fraîche", () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts });
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig })).toBe(true);
  });

  it("refuse une signature altérée", () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts });
    const tampered = sig.slice(0, -2) + "XX";
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig: tampered })).toBe(false);
  });

  it("refuse une signature expirée (>1h)", () => {
    const ts = Math.floor(Date.now() / 1000) - 60 * 60 - 1;
    const sig = signDeepLinkPayload({ ...baseArgs, ts });
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig })).toBe(false);
  });

  it("refuse un ts dans le futur (clock skew)", () => {
    const ts = Math.floor(Date.now() / 1000) + 60 * 60;
    const sig = signDeepLinkPayload({ ...baseArgs, ts });
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig })).toBe(false);
  });

  it("refuse si userId ou quest ne correspondent plus au contexte", () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts });
    expect(
      verifyDeepLinkPayload({ ...baseArgs, ts, sig, userId: "someone-else" }),
    ).toBe(false);
    expect(
      verifyDeepLinkPayload({ ...baseArgs, ts, sig, questCode: "utxo" }),
    ).toBe(false);
  });

  it("refuse une signature base64 invalide proprement (pas de throw)", () => {
    const ts = Math.floor(Date.now() / 1000);
    expect(
      verifyDeepLinkPayload({ ...baseArgs, ts, sig: "###not-base64###" }),
    ).toBe(false);
  });
});

describe("deep-link — versionnement (P0.3)", () => {
  const baseArgs = {
    userId: "user_abc",
    questCode: "tx-basics",
    kind: "TX" as const,
    network: "testnet4",
    secret: "s3cret-hmac-key-at-least-16-bytes",
  };

  it("signe par défaut au format PROTOCOL_VERSION courant", () => {
    const ts = 1_700_000_000;
    const withDefault = signDeepLinkPayload({ ...baseArgs, ts });
    const withExplicitV = signDeepLinkPayload({ ...baseArgs, ts, v: PROTOCOL_VERSION });
    expect(withDefault).toBe(withExplicitV);
  });

  it("produit des signatures différentes pour v=1 et legacy (v absent)", () => {
    const ts = 1_700_000_000;
    const v1 = signDeepLinkPayload({ ...baseArgs, ts, v: 1 });
    const legacy = signDeepLinkPayload({ ...baseArgs, ts, v: undefined });
    expect(v1).not.toBe(legacy);
  });

  it("verify accepte une URL v1 avec v fourni", () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts, v: 1 });
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig, v: 1 })).toBe(true);
  });

  it("verify accepte une URL v1 sans v (fallback essai courant d'abord)", () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts, v: 1 });
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig })).toBe(true);
  });

  it("verify accepte une URL legacy (émise sans v) avec v absent côté verify", () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts, v: undefined });
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig })).toBe(true);
  });

  it("verify rejette v > PROTOCOL_VERSION (anti-downgrade serveur)", () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts, v: 1 });
    expect(
      verifyDeepLinkPayload({ ...baseArgs, ts, sig, v: PROTOCOL_VERSION + 1 }),
    ).toBe(false);
  });

  it("verify rejette v = 0 ou négatif", () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts, v: 1 });
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig, v: 0 })).toBe(false);
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig, v: -1 })).toBe(false);
  });

  it("verify rejette v non entier", () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts, v: 1 });
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig, v: 1.5 })).toBe(false);
  });

  it("verify rejette si v fourni mais signature altérée", () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts, v: 1 });
    const tampered = sig.slice(0, -4) + "XXXX";
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig: tampered, v: 1 })).toBe(
      false,
    );
  });

  it("verify avec v mismatch : URL signée v1 mais args.v=1 d'un autre serveur ne change rien", () => {
    // Sanity : v=1 strict reste strict.
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDeepLinkPayload({ ...baseArgs, ts, v: 1 });
    expect(verifyDeepLinkPayload({ ...baseArgs, ts, sig, v: 1 })).toBe(true);
  });
});
