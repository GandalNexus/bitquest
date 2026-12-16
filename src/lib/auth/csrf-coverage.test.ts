/**
 * CSRF coverage test: P1.3.
 *
 * Locks down the fact that every mutating API route (POST/PUT/PATCH/DELETE)
 * imports at least one of the CSRF helpers (`requireCsrf`, `requireRoleAndCsrf`).
 *
 * An explicit allowlist lists legitimately exempt routes. Any new
 * mutation route without CSRF **must** be consciously added
 * to the allowlist, with a justification.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const API_ROOT = join(__dirname, "../../app/api");

const MUTATION_RE = /export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)\s*\(/;
const CSRF_RE = /\b(requireCsrf|requireRoleAndCsrf)\b/;

/**
 * Routes legitimately exempt from CSRF. Each entry **must** be justified.
 * Key: path relative to `src/app/api/`.
 */
const ALLOWLIST: Record<string, string> = {
  "auth/route.ts":
    "Login / register / guest : pas de session préalable, CSRF n'a rien à protéger. Rate-limit IP sur guest.",
  "auth/verify-email/route.ts":
    "Confirmation par token magique dans URL. L'utilisateur n'est pas authentifié. Rate-limit 20/60s par IP.",
  "auth/verify-launch-token/route.ts":
    "Appelé en server-to-server par BitLab (SSO léger GandalNexus). Pas de session BitQuest — l'identité vient du JWT signé + nonce Redis anti-replay. Rate-limit IP strict (60/60s) + consommation unique du nonce. Documenté dans le header du fichier.",
  "auth/logout/route.ts":
    "Idempotent, rote le token côté serveur. Un attaquant qui déconnecte n'exfiltre rien. Documenté dans le header du fichier.",
  "health/route.ts": "Health check en lecture seule (pas de mutation réelle).",
  "route.ts": "Index API GET-only.",
  "cron/purge-expired-attempts/route.ts":
    "Route batch appelée par cron système. Auth via header X-Cron-Secret (CRON_SECRET env, ≥ 16 chars, comparaison timing-safe). Refuse 503 si CRON_SECRET absent. Pas de session user → CSRF sans objet. Documenté dans le header + docs/POSTGRES_PROD.md §4.",
};

function listRouteFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const s = statSync(full);
    if (s.isDirectory()) {
      listRouteFiles(full, acc);
    } else if (entry === "route.ts") {
      acc.push(full);
    }
  }
  return acc;
}

describe("CSRF coverage — toutes les routes de mutation sont protégées", () => {
  const files = listRouteFiles(API_ROOT);

  it("au moins 20 routes API sont scannées (sanity)", () => {
    expect(files.length).toBeGreaterThanOrEqual(20);
  });

  it.each(files.map((f) => [f.replace(API_ROOT + "/", ""), f] as const))(
    "%s : CSRF ou allowlist",
    (rel, path) => {
      const content = readFileSync(path, "utf-8");
      const hasMutation = MUTATION_RE.test(content);
      if (!hasMutation) return; // Lecture seule → rien à vérifier.

      const hasCsrf = CSRF_RE.test(content);
      if (hasCsrf) return; // OK, protégée.

      const reason = ALLOWLIST[rel];
      expect(
        reason,
        `Route de mutation sans CSRF : ${rel}. Soit ajouter requireCsrf/requireRoleAndCsrf, soit l'ajouter à ALLOWLIST avec justification.`,
      ).toBeDefined();
    },
  );

  it("l'allowlist ne contient pas de références orphelines", () => {
    const existingRel = new Set(files.map((f) => f.replace(API_ROOT + "/", "")));
    for (const rel of Object.keys(ALLOWLIST)) {
      expect(existingRel.has(rel), `Allowlist pointe sur ${rel} qui n'existe plus`).toBe(true);
    }
  });
});
