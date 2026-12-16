/**
 * Pure utility functions of the Dashboard, extracted so they can be
 * unit-tested without mounting a React component.
 *
 * Do not put logic here that depends on React hooks, window or
 * the Zustand store: keep pure functions only.
 */

import { formatDistanceToNow } from "date-fns";
import { fr } from "date-fns/locale";
import type { MeEvent, QuestState } from "@/lib/bitquest/client";
import { formatSats } from "@/lib/bitquest/client";

/** Priority order when several unlocked quests share the same position. */
export const STATUS_PRIORITY = ["IN_PROGRESS", "THEORY_DONE", "QUIZ_PASSED", "AVAILABLE"];

/** Quest tracks in display order. */
export const TRACK_ORDER = ["INITIATION", "INTERMEDIATE", "ADVANCED", "SPECIAL"] as const;
export type TrackCode = (typeof TRACK_ORDER)[number];

/**
 * Selects the next quest to propose to the learner.
 * Rules:
 *  1. Ignore completed and locked quests.
 *  2. Sort by ascending `order` (linear progression).
 *  3. On equal `order`, prefer started quests (IN_PROGRESS) over available ones.
 */
export function pickNextQuest(quests: QuestState[]): QuestState | undefined {
  const candidates = quests
    .filter((q) => q.status !== "COMPLETED" && !q.locked)
    .sort(
      (a, b) =>
        a.order - b.order ||
        STATUS_PRIORITY.indexOf(a.status) - STATUS_PRIORITY.indexOf(b.status),
    );
  return candidates[0];
}

/**
 * Tells whether a user is "brand new" (zero progression, zero event).
 * Used to show onboarding in the Dashboard.
 */
export function isNewUser(args: {
  completedCount: number;
  eventCount: number;
  xp: number;
}): boolean {
  return args.completedCount === 0 && args.eventCount === 0 && args.xp === 0;
}

/** Turns a `MeEvent` into readable text for the activity journal. */
export function eventText(e: MeEvent): string {
  const p = e.payload ?? {};
  switch (e.type) {
    case "QUEST_COMPLETED": {
      const title = typeof p.questTitle === "string" ? p.questTitle : "une quête";
      return `Quête terminée : ${title}`;
    }
    case "BADGE_UNLOCKED": {
      const name = typeof p.badgeName === "string" ? p.badgeName : "un badge";
      return `Badge débloqué : ${name}`;
    }
    case "LEVEL_UP": {
      const to = Number(p.to);
      return Number.isFinite(to) ? `Niveau ${to} atteint` : "Niveau supérieur atteint";
    }
    case "SATS_EARNED": {
      const amount = Number(p.amount);
      return Number.isFinite(amount) ? `+${formatSats(amount)} sats gagnés` : "Satoshis gagnés";
    }
    default:
      return "Événement d'aventure";
  }
}

/** Relative time in French (e.g. "il y a 3 minutes"). "—" when invalid. */
export function relativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  try {
    return formatDistanceToNow(date, { addSuffix: true, locale: fr });
  } catch {
    return "—";
  }
}
