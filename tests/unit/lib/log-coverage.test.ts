/**
 * Logger coverage test: P1.5.
 *
 * Locks in the fact that no file in `src/` uses `console.*` directly:
 * everything must go through `logger("scope")` (pino + redaction
 * + automatic Sentry relay on .error()).
 *
 * Allowlist: setup files (e.g. sentry config) that need to log via
 * console before pino is loaded.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const SRC_ROOT = join(__dirname, "../../../src");

const CONSOLE_RE = /\bconsole\.(log|error|warn|info|debug|trace)\s*\(/;

/**
 * Files explicitly allowed to use `console.*`.
 * Key: path relative to `src/`.
 */
const ALLOWLIST: Record<string, string> = {
  // None for now: everyone goes through logger().
};

function listSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const s = statSync(full);
    if (s.isDirectory()) {
      if (entry === "node_modules" || entry === ".next") continue;
      listSourceFiles(full, acc);
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.(test|spec)\.tsx?$/.test(entry)) {
      acc.push(full);
    }
  }
  return acc;
}

describe("Logger coverage — pas de console.* dans src/", () => {
  const files = listSourceFiles(SRC_ROOT);

  it("au moins 100 fichiers src/ sont scannés (sanity)", () => {
    expect(files.length).toBeGreaterThanOrEqual(100);
  });

  it("aucun fichier src/ (hors allowlist) n'utilise console.*", () => {
    const offenders: string[] = [];
    for (const path of files) {
      const rel = path.replace(SRC_ROOT + "/", "");
      if (rel in ALLOWLIST) continue;
      const content = readFileSync(path, "utf-8");
      if (CONSOLE_RE.test(content)) {
        offenders.push(rel);
      }
    }
    expect(
      offenders,
      `Fichiers utilisant console.* au lieu de logger(): ${offenders.join(", ")}`,
    ).toEqual([]);
  });

  it("l'allowlist ne contient pas de références orphelines", () => {
    const existingRel = new Set(files.map((f) => f.replace(SRC_ROOT + "/", "")));
    for (const rel of Object.keys(ALLOWLIST)) {
      expect(existingRel.has(rel), `Allowlist pointe sur ${rel} qui n'existe plus`).toBe(true);
    }
  });
});
