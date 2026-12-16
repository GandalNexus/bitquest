/**
 * Zod schemas v2: brief-driven AI generation.
 *
 * Input: `GenerationBrief` (subject, audience, objective, concepts, constraints,
 * optional course/chapter targeting).
 *
 * Output: rich Zod schema per type: sections, objectives, examples,
 * keypoints, scenario, success criteria. The approve-route transforms these
 * rich fields into DB columns (lesson.content in MDX, quest.theorySections,
 * quest.missionConfig, etc.).
 *
 * Minimums are kept low (300 chars for a lesson) so the draft stays usable
 * even if the AI generates short content; the admin completes it at review.
 */
import { z } from "zod";

/* ============================================================
 * SHARED ENUMS
 * ============================================================ */
export const TRACKS = ["INITIATION", "INTERMEDIATE", "ADVANCED", "SPECIAL"] as const;
export const MISSION_TYPES = [
  "block_explorer",
  "key_forge",
  "tx_builder",
  "mine_nonce",
  "ln_channel",
  "ln_invoice",
  "multisig_sign",
  "taproot_tweak",
] as const;

export const AUDIENCES = ["BEGINNER", "INTERMEDIATE", "ADVANCED"] as const;
export type Audience = (typeof AUDIENCES)[number];

export const CHALLENGE_FORMATS = ["QUESTION", "QUIZ", "MINI_TASK", "OBSERVATION"] as const;
export type ChallengeFormat = (typeof CHALLENGE_FORMATS)[number];

export const DRAFT_TYPES = ["QUEST", "LESSON", "CHAPTER", "CHALLENGE"] as const;
export type DraftType = (typeof DRAFT_TYPES)[number];

export const MODES = ["NEW", "COURSE_FILL", "ENRICH", "DAILY"] as const;
export type GenerationMode = (typeof MODES)[number];

/* ============================================================
 * INPUT: GenerationBrief
 * ============================================================ */
export const GenerationBriefSchema = z.object({
  type: z.enum(DRAFT_TYPES),
  mode: z.enum(MODES).default("NEW"),
  /** Main idea provided by the admin, required field. */
  subject: z.string().min(5, "L'idée principale doit faire au moins 5 caractères.").max(500),
  /** Public cible. Default BEGINNER. */
  audience: z.enum(AUDIENCES).default("BEGINNER"),
  /** Explicit pedagogical objective (optional but recommended). */
  objective: z.string().max(300).optional(),
  /** Notions to cover (optional, comma-separated on the UI side). */
  concepts: z.array(z.string().min(1).max(60)).max(10).default([]),
  /** Free-form constraints: tone, style, length, references to avoid. */
  constraints: z.string().max(500).optional(),
  /** Targeted course (slug) for COURSE_FILL and ENRICH modes. */
  courseSlug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60).optional(),
  /** Targeted chapter (slug) to place a lesson in a specific chapter. */
  chapterSlug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60).optional(),
  /** For daily challenges: preferred format. */
  challengeFormat: z.enum(CHALLENGE_FORMATS).optional(),
});
export type GenerationBrief = z.infer<typeof GenerationBriefSchema>;

/* ============================================================
 * OUTPUT: QUEST (riche)
 * ============================================================ */
export const QuestDraftSchema = z.object({
  code: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).min(3).max(40),
  track: z.enum(TRACKS),
  order: z.number().int().min(0).max(999),
  title: z.string().min(4).max(80),
  subtitle: z.string().min(10).max(160),
  /** Motivating scenario setting the narrative context (2-3 sentences). */
  scenario: z.string().min(40).max(400),
  description: z.string().min(40).max(300),
  /** Concrete mission the learner must accomplish in BitLab. */
  mission: z.string().min(30).max(300),
  /** Pedagogical objectives: 2 to 5 bullets. */
  objectives: z.array(z.string().min(10).max(200)).min(2).max(5),
  /** Concrete steps to accomplish the mission. */
  steps: z.array(z.string().min(10).max(250)).min(2).max(8),
  /** Verifiable success criteria. */
  successCriteria: z.array(z.string().min(10).max(250)).min(1).max(5),
  /** Narrated pedagogical introduction (differs from scenario). */
  intro: z.string().min(100).max(1500),
  xpReward: z.number().int().min(10).max(500),
  satsReward: z.number().int().min(0).max(2000),
  requiredLevel: z.number().int().min(1).max(10),
  missionType: z.enum(MISSION_TYPES),
  missionKind: z.enum(["SIMULATED"]),
});
export type QuestDraft = z.infer<typeof QuestDraftSchema>;

/* ============================================================
 * OUTPUT: LESSON (riche)
 * ============================================================ */
export const LessonSectionSchema = z.object({
  heading: z.string().min(2).max(120),
  body: z.string().min(50).max(2000),
  /** Concrete example attached to the section (optional). */
  example: z.string().max(600).optional(),
});

export const LessonDraftSchema = z.object({
  chapterSlug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).min(3).max(60),
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).min(3).max(60),
  title: z.string().min(4).max(80),
  summary: z.string().min(20).max(240),
  /** Opening introduction. */
  intro: z.string().min(50).max(800),
  /** Learning objectives (bullets). */
  objectives: z.array(z.string().min(10).max(200)).min(2).max(5),
  /** Main sections, in sequence. */
  sections: z.array(LessonSectionSchema).min(2).max(6),
  /** Key takeaways. */
  keypoints: z.array(z.string().min(10).max(200)).min(2).max(6),
  /** Conclusion / opening to the next step. */
  conclusion: z.string().min(40).max(500),
  /** Comprehension questions (optional). */
  comprehensionQuestions: z
    .array(
      z.object({
        question: z.string().min(10).max(300),
        answer: z.string().min(5).max(500),
      }),
    )
    .max(5)
    .optional(),
  estimatedMinutes: z.number().int().min(2).max(30),
  order: z.number().int().min(0).max(999),
});
export type LessonDraft = z.infer<typeof LessonDraftSchema>;

/* ============================================================
 * OUTPUT: CHAPTER (riche)
 * ============================================================ */
export const ChapterDraftSchema = z.object({
  courseSlug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).min(3).max(60),
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).min(3).max(60),
  title: z.string().min(4).max(80),
  summary: z.string().min(20).max(240),
  /** Overall pedagogical objective of the chapter. */
  objective: z.string().min(20).max(300),
  /** Suggested progression: lesson titles to create, in order. */
  lessonsPlan: z.array(z.string().min(5).max(120)).min(2).max(8),
  order: z.number().int().min(0).max(999),
});
export type ChapterDraft = z.infer<typeof ChapterDraftSchema>;

/* ============================================================
 * OUTPUT: CHALLENGE (riche)
 * ============================================================ */
export const ChallengeDraftSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  title: z.string().min(4).max(80),
  /** Challenge format: guides the UI rendering. */
  format: z.enum(CHALLENGE_FORMATS),
  /** Full instructions. May contain light markdown. */
  prompt: z.string().min(50).max(1000),
  /** Expected answer / reference (admin-only, useful for review). */
  expectedAnswer: z.string().min(5).max(400).optional(),
  /** Difficulty. */
  difficulty: z.enum(AUDIENCES),
  xpReward: z.number().int().min(5).max(200),
  satsReward: z.number().int().min(0).max(500),
});
export type ChallengeDraft = z.infer<typeof ChallengeDraftSchema>;

/* ============================================================
 * MAP + GUARDS
 * ============================================================ */
export const DRAFT_SCHEMA_BY_TYPE = {
  QUEST: QuestDraftSchema,
  LESSON: LessonDraftSchema,
  CHAPTER: ChapterDraftSchema,
  CHALLENGE: ChallengeDraftSchema,
} as const;

export function isDraftType(v: unknown): v is DraftType {
  return typeof v === "string" && (DRAFT_TYPES as readonly string[]).includes(v);
}

/* ============================================================
 * INPUT: ADMIN REQUEST SCHEMAS
 * Zod schemas for the POST /api/admin/ai/** routes
 * ============================================================ */

/** POST /api/admin/ai/config: upsert the cadence of a generation type. */
export const AIConfigPostSchema = z.object({
  type: z.enum(DRAFT_TYPES),
  enabled: z.boolean().optional(),
  cadenceHours: z.number().int().min(1).max(24 * 30).optional(),
  maxPerRun: z.number().int().min(1).max(5).optional(),
  hint: z.string().trim().max(500).nullable().optional(),
});
export type AIConfigPostInput = z.infer<typeof AIConfigPostSchema>;

/** POST /api/admin/ai/{chapters,lessons}/[id]/related */
export const AIRelatedPostSchema = z.object({
  kind: z.enum(["QUEST", "CHALLENGE"]),
  subject: z.string().trim().min(5).max(500).optional(),
  audience: z.enum(AUDIENCES).optional(),
  challengeFormat: z.enum(CHALLENGE_FORMATS).optional(),
});
export type AIRelatedPostInput = z.infer<typeof AIRelatedPostSchema>;

/** POST /api/admin/ai/chapters/[id]/cascade */
export const AICascadePostSchema = z.object({
  titles: z.array(z.string()).min(1, "Au moins un titre requis."),
  audience: z.enum(AUDIENCES).optional(),
  objective: z.string().trim().max(500).optional(),
  skipExisting: z.boolean().optional(),
});
export type AICascadePostInput = z.infer<typeof AICascadePostSchema>;

/** POST /api/admin/ai/drafts/[id]/reject */
export const AIDraftRejectSchema = z.object({
  reason: z.string().trim().max(500).nullable().optional(),
});
export type AIDraftRejectInput = z.infer<typeof AIDraftRejectSchema>;

/** POST /api/admin/ai/drafts/[id]/approve */
export const AIDraftApproveSchema = z.object({
  overrides: z.record(z.string(), z.unknown()).optional(),
});
export type AIDraftApproveInput = z.infer<typeof AIDraftApproveSchema>;

/**
 * POST /api/admin/ai/generate/[type]: `type` comes from the URL, so we
 * accept a body without `type` and merge it before strict revalidation
 * via `GenerationBriefSchema`. Minimal schema here: any object is accepted.
 */
export const AIGenerateBodySchema = z.record(z.string(), z.unknown());
