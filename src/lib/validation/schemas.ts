import { z } from "zod";

/* ============================================================
 * Zod validation: BitQuest API boundaries.
 *
 * Each POST route imports the dedicated schema and calls
 * `parseJsonBody(req, schema)` to get a typed payload OR a
 * 400 Response with a formatted message.
 * ============================================================ */

/* ---------- /api/auth ---------- */

export const authRegisterSchema = z.object({
  action: z.literal("register"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^\S+@\S+\.\S+$/, "Adresse email invalide."),
  pseudo: z.string().trim().min(3, "Le pseudo doit contenir au moins 3 caractères.").max(20, "Le pseudo doit contenir au plus 20 caractères."),
  password: z.string().min(10, "Le mot de passe doit contenir au moins 10 caractères."),
});

export const authLoginSchema = z.object({
  action: z.literal("login"),
  email: z.string().trim().toLowerCase(),
  password: z.string(),
});

export const authGuestSchema = z.object({
  action: z.literal("guest"),
});

export const authBodySchema = z.discriminatedUnion("action", [
  authRegisterSchema,
  authLoginSchema,
  authGuestSchema,
]);

export type AuthBody = z.infer<typeof authBodySchema>;

/* ---------- /api/quests/[code]/progress ---------- */

const progressStartSchema = z.object({ action: z.literal("start") });

const progressReadSectionSchema = z.object({
  action: z.literal("read_section"),
  sectionIndex: z.number().int().nonnegative(),
});

const progressQuizSubmitSchema = z.object({
  action: z.literal("quiz_submit"),
  answers: z.array(z.union([z.number(), z.boolean()])),
});

const progressMissionStartSchema = z.object({ action: z.literal("mission_start") });

const progressMissionSubmitSchema = z.object({
  action: z.literal("mission_submit"),
  answer: z.record(z.string(), z.unknown()).default({}),
});

export const questProgressBodySchema = z.discriminatedUnion("action", [
  progressStartSchema,
  progressReadSectionSchema,
  progressQuizSubmitSchema,
  progressMissionStartSchema,
  progressMissionSubmitSchema,
]);

export type QuestProgressBody = z.infer<typeof questProgressBodySchema>;

/* ---------- /api/admin/users/[id]/role ---------- */

export const adminChangeRoleSchema = z.object({
  role: z.enum(["APPRENTICE", "EDITOR", "ADMIN"]),
});

export type AdminChangeRoleBody = z.infer<typeof adminChangeRoleSchema>;

/* ---------- /api/admin/courses ---------- */

/** Slug: ASCII kebab-case, 2-80 chars, does not start/end with -. */
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Le slug doit contenir au moins 2 caractères.")
  .max(80, "Le slug est trop long (80 max).")
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Le slug doit être en kebab-case (ex. mon-cours).");

/**
 * ISO timestamp or null. A published course has non-null `publishedAt`.
 * Input can be `null`, a parseable ISO string, or absent (undefined).
 */
const publishedAtSchema = z
  .union([z.string().datetime({ message: "Date ISO 8601 attendue." }), z.null()])
  .optional();

export const adminCourseCreateSchema = z.object({
  slug: slugSchema,
  title: z.string().trim().min(2).max(120),
  subtitle: z.string().trim().min(2).max(240),
  description: z.string().trim().min(2).max(2000),
  coverIcon: z.string().trim().min(1).max(40).default("BookOpen"),
  order: z.number().int().nonnegative().default(0),
  publishedAt: publishedAtSchema,
});

export type AdminCourseCreateBody = z.infer<typeof adminCourseCreateSchema>;

export const adminCourseUpdateSchema = z.object({
  slug: slugSchema.optional(),
  title: z.string().trim().min(2).max(120).optional(),
  subtitle: z.string().trim().min(2).max(240).optional(),
  description: z.string().trim().min(2).max(2000).optional(),
  coverIcon: z.string().trim().min(1).max(40).optional(),
  order: z.number().int().nonnegative().optional(),
  publishedAt: publishedAtSchema,
});

export type AdminCourseUpdateBody = z.infer<typeof adminCourseUpdateSchema>;

/* ---------- /api/admin/courses/[courseId]/chapters + /api/admin/chapters/[id] ---------- */

export const adminChapterCreateSchema = z.object({
  slug: slugSchema,
  title: z.string().trim().min(2).max(120),
  summary: z.string().trim().min(2).max(500),
  order: z.number().int().nonnegative().default(0),
});

export type AdminChapterCreateBody = z.infer<typeof adminChapterCreateSchema>;

export const adminChapterUpdateSchema = z.object({
  slug: slugSchema.optional(),
  title: z.string().trim().min(2).max(120).optional(),
  summary: z.string().trim().min(2).max(500).optional(),
  order: z.number().int().nonnegative().optional(),
});

export type AdminChapterUpdateBody = z.infer<typeof adminChapterUpdateSchema>;

/* ---------- /api/admin/chapters/[chapterId]/lessons + /api/admin/lessons/[id] ---------- */

export const adminLessonCreateSchema = z.object({
  slug: slugSchema,
  title: z.string().trim().min(2).max(120),
  summary: z.string().trim().min(2).max(500),
  content: z.string().trim().min(2).max(50_000), // Markdown
  estimatedMinutes: z.number().int().positive().max(240).default(5),
  order: z.number().int().nonnegative().default(0),
  publishedAt: publishedAtSchema,
});

export type AdminLessonCreateBody = z.infer<typeof adminLessonCreateSchema>;

export const adminLessonUpdateSchema = z.object({
  slug: slugSchema.optional(),
  title: z.string().trim().min(2).max(120).optional(),
  summary: z.string().trim().min(2).max(500).optional(),
  content: z.string().trim().min(2).max(50_000).optional(),
  estimatedMinutes: z.number().int().positive().max(240).optional(),
  order: z.number().int().nonnegative().optional(),
  publishedAt: publishedAtSchema,
});

export type AdminLessonUpdateBody = z.infer<typeof adminLessonUpdateSchema>;

/* ---------- /api/admin/quests + /api/admin/quests/[code] ---------- */

export const QUEST_TRACKS = ["INITIATION", "INTERMEDIATE", "ADVANCED", "SPECIAL"] as const;

export const QUEST_MISSION_KINDS = ["SIMULATED", "BITLAB_PROOF"] as const;

/**
 * Declared here (before `adminQuestCreateSchema`) to avoid a forward
 * dependency on the mission block below. Duplicated in the `/api/admin/quests/
 * [code]/mission` export below: canonical value, re-exported.
 */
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

/** Quest code: public stable identifier (ASCII kebab-case, 2-60 chars). */
const questCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Le code doit contenir au moins 2 caractères.")
  .max(60, "Le code est trop long (60 max).")
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Le code doit être en kebab-case (ex. tx-basics).");

/**
 * Quest creation (POST /api/admin/quests). Only a minimal shape
 * is required; the rich parts (theory, quiz, mission config) are
 * filled in later via the dedicated builders.
 *
 * - `code` must be unique in DB (409 otherwise).
 * - `theorySections` is semi-optional: not provided → serialized `[]`.
 * - `missionConfig` is semi-optional: not provided → `{ brief: "", hint: "" }`.
 * - `missionKind` defaults to `SIMULATED` (BITLAB_PROOF kicks in when
 *   the mission is explicitly bound to an on-chain proof).
 */
export const adminQuestCreateSchema = z.object({
  code: questCodeSchema,
  track: z.enum(QUEST_TRACKS),
  order: z.number().int().nonnegative().max(1_000),
  title: z.string().trim().min(2).max(120),
  subtitle: z.string().trim().min(2).max(240),
  description: z.string().trim().min(2).max(2000),
  intro: z.string().trim().min(2).max(2000),
  xpReward: z.number().int().nonnegative().max(10_000).default(0),
  satsReward: z.number().int().nonnegative().max(1_000_000).default(0),
  requiredLevel: z.number().int().positive().max(10).default(1),
  missionType: z.enum(MISSION_TYPES),
  missionKind: z.enum(QUEST_MISSION_KINDS).default("SIMULATED"),
});

export type AdminQuestCreateBody = z.infer<typeof adminQuestCreateSchema>;

/**
 * Quest metadata patch.
 * - `code` is NOT editable (public anchor + key of QUEST_COMPLETE badges).
 * - `theorySections` / `quiz` / `missionConfig` are managed in dedicated
 *   editors to come (Phase 2.6b).
 */
export const adminQuestUpdateSchema = z.object({
  track: z.enum(QUEST_TRACKS).optional(),
  order: z.number().int().nonnegative().optional(),
  title: z.string().trim().min(2).max(120).optional(),
  subtitle: z.string().trim().min(2).max(240).optional(),
  description: z.string().trim().min(2).max(2000).optional(),
  intro: z.string().trim().min(2).max(2000).optional(),
  xpReward: z.number().int().nonnegative().max(10_000).optional(),
  satsReward: z.number().int().nonnegative().max(1_000_000).optional(),
  requiredLevel: z.number().int().positive().max(10).optional(),
});

export type AdminQuestUpdateBody = z.infer<typeof adminQuestUpdateSchema>;

/* ---------- /api/admin/quests/[code]/theory ---------- */

/**
 * A quest theory section. `keypoints` may be empty.
 * The serialized total is bounded to ~80 KB to avoid extreme JSON.
 */
const theorySectionSchema = z.object({
  title: z.string().trim().min(1, "Titre requis.").max(200),
  body: z.string().trim().min(1, "Corps requis.").max(10_000),
  keypoints: z.array(z.string().trim().min(1).max(500)).max(20).default([]),
});

export const adminQuestTheorySchema = z
  .object({
    sections: z.array(theorySectionSchema).min(1, "Au moins une section est requise.").max(12),
  })
  .refine(
    (v) => JSON.stringify(v.sections).length <= 80_000,
    { message: "Les sections dépassent la taille maximale (80 KB sérialisés)." },
  );

export type AdminQuestTheoryBody = z.infer<typeof adminQuestTheorySchema>;
export type TheorySection = z.infer<typeof theorySectionSchema>;

/* ---------- /api/admin/quests/[code]/quiz ---------- */

const mcqQuestionSchema = z
  .object({
    type: z.literal("MCQ"),
    question: z.string().trim().min(1, "Question requise.").max(500),
    options: z
      .array(z.string().trim().min(1).max(200))
      .min(2, "MCQ : au moins 2 options requises.")
      .max(6, "MCQ : maximum 6 options."),
    correctIndex: z.number().int().nonnegative(),
    explanation: z.string().trim().min(1, "Explication requise.").max(1000),
  })
  .refine((d) => d.correctIndex < d.options.length, {
    message: "correctIndex doit pointer vers une option existante.",
    path: ["correctIndex"],
  });

const trueFalseQuestionSchema = z.object({
  type: z.literal("TRUE_FALSE"),
  question: z.string().trim().min(1, "Question requise.").max(500),
  correctBool: z.boolean(),
  explanation: z.string().trim().min(1, "Explication requise.").max(1000),
});

export const quizQuestionSchema = z.discriminatedUnion("type", [
  mcqQuestionSchema,
  trueFalseQuestionSchema,
]);

export const adminQuestQuizSchema = z.object({
  questions: z
    .array(quizQuestionSchema)
    .min(1, "Au moins une question est requise.")
    .max(20, "Maximum 20 questions par quête."),
});

export type AdminQuestQuizBody = z.infer<typeof adminQuestQuizSchema>;
export type QuizQuestionInput = z.infer<typeof quizQuestionSchema>;

/* ---------- /api/admin/quests/[code]/mission ---------- */

// MISSION_TYPES is now defined at the top of the quests section (line ~180)
// to satisfy the reference from `adminQuestCreateSchema`. This comment
// points to the canonical location.

/**
 * Mission config: type + text (brief, hint) + type-specific JSON bag.
 *
 * - `missionType`: one of the 8 generators supported by missions.ts.
 * - `brief` / `hint`: text shown to the learner (standard fields of
 *   the missionConfig envelope as generated at seed time).
 * - `config`: free-form object consumed by generateMission(type, config)
 *   (target, feeSats, policy, ...). The shape depends on the type but stays
 *   permissive here: dedicated per-type builders may come later
 *   without invalidating existing configs.
 */
export const adminQuestMissionSchema = z
  .object({
    missionType: z.enum(MISSION_TYPES),
    brief: z.string().trim().min(1, "Brief requis.").max(2000),
    hint: z.string().trim().max(1000).default(""),
    config: z.record(z.string(), z.unknown()).default({}),
  })
  .refine(
    (v) => JSON.stringify({ ...v.config, brief: v.brief, hint: v.hint }).length <= 20_000,
    { message: "La mission config sérialisée dépasse 20 KB." },
  );

export type AdminQuestMissionBody = z.infer<typeof adminQuestMissionSchema>;

/* ---------- /api/admin/team-members ---------- */

/**
 * CRUD validation for GandalNexus team members (public landing).
 * - `initials`: 1 to 4 chars (avatar fallback).
 * - `avatarUrl`: optional http(s) URL.
 * - `publishedAt`: ISO string | null (draft).
 */
const teamMemberCoreSchema = z.object({
  name: z.string().trim().min(2, "Nom trop court.").max(80, "Nom trop long."),
  role: z.string().trim().min(2).max(120),
  contribution: z.string().trim().min(2).max(1000),
  initials: z
    .string()
    .trim()
    .min(1, "Initiales requises.")
    .max(4, "Max 4 caractères."),
  avatarUrl: z
    .string()
    .trim()
    .url("URL invalide.")
    .max(500)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  order: z.number().int().nonnegative().max(1_000).default(0),
  publishedAt: z.string().datetime().nullable().optional(),
});

export const adminTeamMemberCreateSchema = teamMemberCoreSchema;

export const adminTeamMemberUpdateSchema = teamMemberCoreSchema.partial();

export type AdminTeamMemberCreateBody = z.infer<typeof adminTeamMemberCreateSchema>;
export type AdminTeamMemberUpdateBody = z.infer<typeof adminTeamMemberUpdateSchema>;

/* ============================================================
 * Partners / sponsors (landing /gandalnexus)
 * ============================================================ */

export const PARTNER_TIERS = ["SPONSOR", "PARTNER", "SUPPORTER"] as const;
export type PartnerTier = (typeof PARTNER_TIERS)[number];

const partnerCoreSchema = z.object({
  name: z.string().trim().min(2, "Nom trop court.").max(80, "Nom trop long."),
  tier: z.enum(PARTNER_TIERS),
  description: z.string().trim().min(2).max(500),
  websiteUrl: z
    .string()
    .trim()
    .url("URL invalide.")
    .max(500)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  logoUrl: z
    .string()
    .trim()
    .url("URL invalide.")
    .max(500)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  initials: z
    .string()
    .trim()
    .min(1, "Initiales requises.")
    .max(4, "Max 4 caractères."),
  order: z.number().int().nonnegative().max(1_000).default(0),
  publishedAt: z.string().datetime().nullable().optional(),
});

export const adminPartnerCreateSchema = partnerCoreSchema;
export const adminPartnerUpdateSchema = partnerCoreSchema.partial();

export type AdminPartnerCreateBody = z.infer<typeof adminPartnerCreateSchema>;
export type AdminPartnerUpdateBody = z.infer<typeof adminPartnerUpdateSchema>;

/* ---------- /api/admin/landing-config ---------- */

// Restrictive but practical URL validator: http(s), bounded length.
// Accepts localhost for dev. Rejects exotic schemes
// (javascript:, data:, file:…) via the protocol allow-list.
const landingUrlSchema = z
  .string()
  .trim()
  .min(1, "URL requise.")
  .max(2048, "URL trop longue (max 2048).")
  .refine(
    (v) => {
      try {
        const u = new URL(v);
        return u.protocol === "https:" || u.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "URL invalide : http(s) requis." },
  );

// Optional: accepts "" (empty = clear the value) or a valid URL.
// Transformed to `null` on the API side before persistence so the landing
// hides the corresponding UI slot.
const optionalLandingUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (v) => {
      if (v.length === 0) return true;
      try {
        const u = new URL(v);
        return u.protocol === "https:" || u.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "URL invalide : http(s) requis ou champ vide pour effacer." },
  );

const optionalEmailSchema = z
  .string()
  .trim()
  .max(320)
  .refine(
    (v) => v.length === 0 || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
    { message: "Email invalide ou champ vide pour effacer." },
  );

// Nostr pubkey: 64 hex chars OR npub1... (bech32, typically 63 chars).
// Strict format but permissive for the two canonical encodings.
const optionalNostrSchema = z
  .string()
  .trim()
  .max(128)
  .refine(
    (v) =>
      v.length === 0 ||
      /^[0-9a-f]{64}$/i.test(v) ||
      /^npub1[a-z0-9]{50,70}$/.test(v),
    {
      message:
        "Nostr pubkey : hex (64 chars) ou npub1… bech32, ou champ vide.",
    },
  );

export const adminLandingConfigUpdateSchema = z.object({
  bitquestUrl: landingUrlSchema,
  bitlabUrl: landingUrlSchema,
  landingUrl: landingUrlSchema,
  githubOrgUrl: landingUrlSchema,
  verifyUrl: landingUrlSchema,
  contactEmail: optionalEmailSchema,
  twitterUrl: optionalLandingUrlSchema,
  nostrPubkey: optionalNostrSchema,
  docsUrl: optionalLandingUrlSchema,
});

export type AdminLandingConfigUpdateBody = z.infer<typeof adminLandingConfigUpdateSchema>;

/* ---------- /api/admin/badges ---------- */

export const BADGE_RARITIES = ["COMMON", "RARE", "EPIC"] as const;

export const BADGE_CONDITION_TYPES = [
  "QUEST_COMPLETE",
  "QUEST_COUNT",
  "TRACK_COMPLETE",
  "STREAK",
  "LEVEL",
  "SATS_TOTAL",
  "PERFECT_QUIZ",
] as const;

/** Badge code: stable identifier (ASCII kebab-case, 2-60 chars). */
const badgeCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Le code doit contenir au moins 2 caractères.")
  .max(60, "Le code est trop long (60 max).")
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Le code doit être en kebab-case (ex. first-quest).");

export const adminBadgeCreateSchema = z.object({
  code: badgeCodeSchema,
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(2).max(500),
  icon: z.string().trim().min(1).max(40),
  rarity: z.enum(BADGE_RARITIES),
  conditionType: z.enum(BADGE_CONDITION_TYPES),
  conditionValue: z.record(z.string(), z.unknown()).default({}),
});

export type AdminBadgeCreateBody = z.infer<typeof adminBadgeCreateSchema>;

/** Patch: immutable code (referenced by UserBadge + non-DB usages). */
export const adminBadgeUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().min(2).max(500).optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  rarity: z.enum(BADGE_RARITIES).optional(),
  conditionType: z.enum(BADGE_CONDITION_TYPES).optional(),
  conditionValue: z.record(z.string(), z.unknown()).optional(),
});

export type AdminBadgeUpdateBody = z.infer<typeof adminBadgeUpdateSchema>;

/* ---------- /api/admin/challenges ---------- */

/** Strict ISO day date "YYYY-MM-DD" (no timestamp, no timezone). */
export const isoDaySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Format de date attendu : YYYY-MM-DD.")
  .refine(
    (v) => {
      const d = new Date(`${v}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
    },
    { message: "Date calendaire invalide (vérifier mois/jour)." },
  );

export const adminChallengeCreateSchema = z.object({
  date: isoDaySchema,
  title: z.string().trim().min(2).max(120),
  prompt: z.string().trim().min(10).max(2000),
  xpReward: z.number().int().nonnegative().max(500).default(10),
  satsReward: z.number().int().nonnegative().max(500).default(50),
});

export type AdminChallengeCreateBody = z.infer<typeof adminChallengeCreateSchema>;

export const adminChallengeUpdateSchema = z.object({
  date: isoDaySchema.optional(),
  title: z.string().trim().min(2).max(120).optional(),
  prompt: z.string().trim().min(10).max(2000).optional(),
  xpReward: z.number().int().nonnegative().max(500).optional(),
  satsReward: z.number().int().nonnegative().max(500).optional(),
});

export type AdminChallengeUpdateBody = z.infer<typeof adminChallengeUpdateSchema>;

/* ---------- /api/me/password ---------- */

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Mot de passe actuel requis."),
  newPassword: z
    .string()
    .min(10, "Le nouveau mot de passe doit contenir au moins 10 caractères.")
    .max(200, "Mot de passe trop long."),
});

export type ChangePasswordBody = z.infer<typeof changePasswordSchema>;

/* ---------- /api/me/delete ---------- */

/**
 * GDPR deletion. Registered accounts must confirm with their
 * current password; guests can delete without a password
 * (they have none) but the "DELETE" string must match.
 */
export const deleteAccountSchema = z.object({
  confirmation: z.literal("DELETE", { message: 'Tape "DELETE" pour confirmer.' }),
  currentPassword: z.string().optional(),
});

export type DeleteAccountBody = z.infer<typeof deleteAccountSchema>;

/* ---------- /api/auth/verify-launch-token ---------- */

/**
 * GandalNexus launch token verification by BitLab (server-to-server).
 * Minimal body: `{ token }`. No other field: everything comes from the JWT.
 */
export const verifyLaunchTokenSchema = z.object({
  token: z.string().min(32, "Launch token invalide.").max(4096),
});

export type VerifyLaunchTokenBody = z.infer<typeof verifyLaunchTokenSchema>;

/* ---------- /api/bitlab/proof ---------- */

export const BITLAB_NETWORKS = ["testnet4", "signet", "regtest"] as const;
export const BITLAB_PROOF_KINDS = ["TX", "BLOCK", "INVOICE", "CHANNEL", "ADDRESS"] as const;

/**
 * Mission proof submission. Shape intentionally permissive on
 * the payload: each kind has its expected fields and business validation
 * (mempool check / BOLT11 decoding) lives in the handler, not the schema.
 */
export const bitlabProofSchema = z.object({
  questCode: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "questCode doit être en kebab-case."),
  kind: z.enum(BITLAB_PROOF_KINDS),
  network: z.enum(BITLAB_NETWORKS),
  payload: z.record(z.string(), z.unknown()).default({}),
  /**
   * Required challenge JWT (Phase 3 hardening). Issued by
   * /api/bitlab/challenge, verified + nonce consumed (Redis).
   */
  challenge: z.string().min(16, "JWT challenge requis."),
});

export type BitlabProofBody = z.infer<typeof bitlabProofSchema>;

/* ---------- /api/bitlab/challenge ---------- */

export const bitlabChallengeSchema = z.object({
  questCode: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "questCode doit être en kebab-case."),
  kind: z.enum(BITLAB_PROOF_KINDS),
  /**
   * MissionAttempt ID issued by /api/bitlab/deep-link. Optional: legacy
   * clients calling challenge directly (outside deep-link) may
   * omit it, but the attempt will not be traced in the dashboard.
   */
  attemptId: z.string().trim().min(1).max(64).optional(),
});

export type BitlabChallengeBody = z.infer<typeof bitlabChallengeSchema>;

/* ---------- /api/bitlab/deep-link ---------- */

export const bitlabDeepLinkSchema = z.object({
  questCode: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "questCode doit être en kebab-case."),
  kind: z.enum(BITLAB_PROOF_KINDS),
  network: z.enum(BITLAB_NETWORKS),
  returnTo: z.string().url("returnTo doit être une URL absolue."),
});

export type BitlabDeepLinkBody = z.infer<typeof bitlabDeepLinkSchema>;

/**
 * Action on a MissionAttempt (LOT 1). For now, only `abandon`
 * is accepted: server terminal transitions (COMPLETED, FAILED,
 * EXPIRED) are not exposed to the client.
 */
export const bitlabAttemptActionSchema = z.object({
  action: z.literal("abandon"),
});

export type BitlabAttemptActionBody = z.infer<typeof bitlabAttemptActionSchema>;

export const bitlabDeepLinkVerifySchema = z.object({
  questCode: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "questCode doit être en kebab-case."),
  kind: z.enum(BITLAB_PROOF_KINDS),
  network: z.enum(BITLAB_NETWORKS),
  ts: z.number().int().positive(),
  sig: z.string().min(16).max(128),
  /**
   * Protocol version read from the BitLab return URL. Optional,
   * to support URLs emitted before P0.3 (legacy fallback on verify).
   */
  v: z.number().int().positive().max(999).optional(),
});

export type BitlabDeepLinkVerifyBody = z.infer<typeof bitlabDeepLinkVerifySchema>;

/* ---------- /api/auth/verify-email ---------- */

export const verifyEmailSchema = z.object({
  token: z.string().trim().min(16).max(128),
});

export type VerifyEmailBody = z.infer<typeof verifyEmailSchema>;

/* ---------- Generic helper ---------- */

/**
 * Parses the request JSON body and validates it against a Zod schema.
 * - Success → `{ ok: true, data }`.
 * - Parse / schema failure → `{ ok: false, response: Response(400) }` to return as-is.
 */
export async function parseJsonBody<T extends z.ZodTypeAny>(
  req: Request,
  schema: T,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return {
      ok: false,
      response: Response.json({ error: "Corps JSON invalide." }, { status: 400 }),
    };
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    const message = first?.message ?? "Payload invalide.";
    return {
      ok: false,
      response: Response.json(
        { error: message, issues: result.error.issues },
        { status: 400 },
      ),
    };
  }
  return { ok: true, data: result.data };
}
