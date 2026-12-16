import { db } from "@/lib/db";
import { logger } from "@/lib/log";

const log = logger("feature-flag");

/* ============================================================
 * Dynamic feature flags (P3).
 *
 * Two modes:
 *   - Global: `enabled = true` → flag active for everyone.
 *   - Per-user: `userIds` (JSON array) override, flag "on" for these
 *     userIds even when enabled=false. Release canary pattern.
 *
 * Fault tolerance: if the table does not exist (migration not
 * applied) or the query fails, `isFeatureEnabled` returns
 * `defaultValue` (false by default) and logs a warn. A missing flag
 * never blocks the calling code.
 *
 * Cache: no in-memory cache for now, Prisma queries directly. Add
 * one (30s TTL) if read volume becomes an issue.
 * ============================================================ */

export interface FeatureFlagRow {
  key: string;
  description: string;
  enabled: boolean;
  userIds: string[];
}

/** Defensively parse the `userIds` JSON field: always a list. */
function parseUserIds(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === "string");
  } catch {
    // silent
  }
  return [];
}

/**
 * Evaluates a flag for a given user.
 *
 * @param key Flag key (e.g. "academy.v2").
 * @param userId User ID, or `null` for global evaluation.
 * @param defaultValue Fallback value if the flag is missing from the DB.
 * @returns `true` if the flag is active for this user.
 */
export async function isFeatureEnabled(
  key: string,
  userId: string | null,
  defaultValue = false,
): Promise<boolean> {
  try {
    const row = await db.featureFlag.findUnique({ where: { key } });
    if (!row) return defaultValue;
    const perUser = parseUserIds(row.userIds);
    if (userId && perUser.includes(userId)) return true;
    return row.enabled;
  } catch (err) {
    log.warn(
      { err: err instanceof Error ? err.message : String(err), key },
      "isFeatureEnabled : lecture impossible, fallback defaultValue",
    );
    return defaultValue;
  }
}
