/**
 * Unit tests for `password.ts`: single source of truth for
 * hashPassword/verifyPassword (security phase).
 *
 * Goals:
 *   - hash → verify roundtrip must always match.
 *   - Silent rejection (false, no throw) on any malformed input.
 *   - timingSafeEqual NEVER receives buffers of different sizes (otherwise
 *     a RangeError would crash the route: historical bug, now fixed).
 *   - Strict hex charset on both halves.
 *   - 100% compatibility with the existing DB format (salt 32 hex + ':' + hash 64 hex).
 */

import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  hashPassword,
  verifyPassword,
  HASH_BYTES,
  SALT_BYTES,
} from "@/lib/auth/password";

describe("hashPassword", () => {
  it("produit un format <32 hex>:<64 hex>", () => {
    const stored = hashPassword("azertyuiop");
    const parts = stored.split(":");
    expect(parts).toHaveLength(2);
    expect(parts[0]).toHaveLength(SALT_BYTES * 2);
    expect(parts[1]).toHaveLength(HASH_BYTES * 2);
    expect(parts[0]).toMatch(/^[0-9a-f]+$/);
    expect(parts[1]).toMatch(/^[0-9a-f]+$/);
  });

  it("non-déterministe : deux appels successifs → salts différents", () => {
    const a = hashPassword("same-password");
    const b = hashPassword("same-password");
    expect(a).not.toBe(b);
    expect(a.split(":")[0]).not.toBe(b.split(":")[0]);
  });
});

describe("verifyPassword — roundtrip", () => {
  it("matche le mot de passe correct", () => {
    const stored = hashPassword("azertyuiop");
    expect(verifyPassword("azertyuiop", stored)).toBe(true);
  });

  it("rejette un mot de passe incorrect", () => {
    const stored = hashPassword("azertyuiop");
    expect(verifyPassword("wrong-password", stored)).toBe(false);
  });

  it("rejette une variante à 1 char près", () => {
    const stored = hashPassword("azertyuiop");
    expect(verifyPassword("azertyuioP", stored)).toBe(false); // casse majuscule
    expect(verifyPassword("azertyuio", stored)).toBe(false); // char manquant
    expect(verifyPassword("azertyuiopp", stored)).toBe(false); // char en trop
  });

  it("gère les mots de passe avec caractères unicode / spéciaux", () => {
    const pwds = ["mot de passe", "Ñoël@2026!", "🔑secret🔒", "¡Hola! #admin"];
    for (const p of pwds) {
      const s = hashPassword(p);
      expect(verifyPassword(p, s)).toBe(true);
      expect(verifyPassword(p + "x", s)).toBe(false);
    }
  });
});

describe("verifyPassword — format invalide (ne throw jamais)", () => {
  it("stored null / undefined / vide → false", () => {
    expect(verifyPassword("whatever", null)).toBe(false);
    expect(verifyPassword("whatever", undefined)).toBe(false);
    expect(verifyPassword("whatever", "")).toBe(false);
  });

  it("stored sans ':' → false", () => {
    expect(verifyPassword("whatever", "0123456789abcdef0123456789abcdef")).toBe(false);
    expect(verifyPassword("whatever", "no-colon-here")).toBe(false);
  });

  it("stored avec plusieurs ':' → false (empêche les injections format)", () => {
    const valid = hashPassword("pw");
    const [salt, hash] = valid.split(":");
    expect(verifyPassword("pw", `${salt}:${hash}:extra`)).toBe(false);
    expect(verifyPassword("pw", `${salt}::${hash}`)).toBe(false);
  });

  it("salt vide ou hash vide → false", () => {
    const valid = hashPassword("pw");
    const [salt, hash] = valid.split(":");
    expect(verifyPassword("pw", `:${hash}`)).toBe(false);
    expect(verifyPassword("pw", `${salt}:`)).toBe(false);
    expect(verifyPassword("pw", ":")).toBe(false);
  });
});

describe("verifyPassword — longueur hash / salt", () => {
  it("hash de longueur != 64 → false (comparaison de buffers différents jamais atteinte)", () => {
    const salt = crypto.randomBytes(SALT_BYTES).toString("hex");
    // Truncated hash (32 chars instead of 64): historical bug, auth/route.ts
    // did not check and timingSafeEqual threw a RangeError → 500.
    const truncated = "a".repeat(32);
    expect(() => verifyPassword("pw", `${salt}:${truncated}`)).not.toThrow();
    expect(verifyPassword("pw", `${salt}:${truncated}`)).toBe(false);
  });

  it("hash plus long que 64 → false", () => {
    const salt = crypto.randomBytes(SALT_BYTES).toString("hex");
    const tooLong = "a".repeat(128);
    expect(verifyPassword("pw", `${salt}:${tooLong}`)).toBe(false);
  });

  it("salt de longueur != 32 → false", () => {
    const hash = "a".repeat(64);
    expect(verifyPassword("pw", `short:${hash}`)).toBe(false);
    expect(verifyPassword("pw", `${"a".repeat(64)}:${hash}`)).toBe(false); // salt 64 au lieu de 32
  });

  it("réel : salt 1 byte vs hash 32 bytes → fail-closed sans crash", () => {
    // Scenario: DB row corrupted by a sloppy migration.
    expect(() => verifyPassword("pw", "00:" + "a".repeat(64))).not.toThrow();
    expect(verifyPassword("pw", "00:" + "a".repeat(64))).toBe(false);
  });
});

describe("verifyPassword — charset hex strict", () => {
  it("salt non-hex (lettres > f) → false", () => {
    const hash = "a".repeat(64);
    expect(verifyPassword("pw", `zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz:${hash}`)).toBe(false);
  });

  it("hash non-hex → false (Buffer.from('xyz', 'hex') produit du garbage)", () => {
    const salt = "a".repeat(32);
    const nonHex = "g".repeat(64); // 'g' n'est pas hex
    expect(verifyPassword("pw", `${salt}:${nonHex}`)).toBe(false);
  });

  it("hashPassword produit systématiquement du hex lowercase (invariant DB)", () => {
    // The historical DB stores lowercase (Node .toString('hex') default).
    // No normalization on verify: documents the producer-side invariant.
    for (let i = 0; i < 5; i++) {
      const stored = hashPassword("pw-" + i);
      expect(stored).toBe(stored.toLowerCase());
    }
  });

  it("charset uppercase passe la regex mais ne matche pas (salt casse-sensible côté kdf)", () => {
    // The regex is /^[0-9a-f]+$/i → uppercase chars pass the guard.
    // BUT scryptSync treats the salt as a string: "ABC" ≠ "abc" for the kdf.
    // An uppercased stored value can therefore never validate its original password.
    // → false without throw, expected security behavior.
    const stored = hashPassword("pw");
    const upper = stored.toUpperCase();
    expect(() => verifyPassword("pw", upper)).not.toThrow();
    expect(verifyPassword("pw", upper)).toBe(false);
  });

  it("espaces dans salt / hash → false", () => {
    const stored = hashPassword("pw");
    const [salt, hash] = stored.split(":");
    const spaced = salt.replace(/^./, " "); // premier char remplacé par espace
    expect(verifyPassword("pw", `${spaced}:${hash}`)).toBe(false);
  });
});

describe("verifyPassword — robustesse mot de passe entrant", () => {
  it("mot de passe vide → false sans throw", () => {
    const stored = hashPassword("real");
    expect(() => verifyPassword("", stored)).not.toThrow();
    expect(verifyPassword("", stored)).toBe(false);
  });

  it("mot de passe très long → pas de crash", () => {
    const stored = hashPassword("short");
    const huge = "a".repeat(10_000);
    expect(() => verifyPassword(huge, stored)).not.toThrow();
    expect(verifyPassword(huge, stored)).toBe(false);
  });
});
