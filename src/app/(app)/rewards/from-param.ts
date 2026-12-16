/**
 * Strict helper normalizing the `?from=` query param on `/rewards`.
 * The quest code comes from a redirect banner (CTA in the quest
 * player's RewardsStep): it must match the Prisma slug pattern
 * (a-z, 0-9, _, -) with a reasonable length, otherwise it is
 * ignored (anti-XSS / arbitrary URL injection defense).
 */
const QUEST_CODE_RE = /^[a-z0-9_-]{1,40}$/;

export function parseQuestCodeHint(raw: string | undefined | null): string | null {
  if (typeof raw !== "string") return null;
  if (!QUEST_CODE_RE.test(raw)) return null;
  return raw;
}
