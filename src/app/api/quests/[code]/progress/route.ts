import { db } from "@/lib/db";
import { authenticate, unauthorized, rateLimit } from "@/lib/bitquest/session";
import { isCookieAuthenticated, requireCsrf } from "@/lib/auth/csrf";
import { logger } from "@/lib/log";

const log = logger("quest-progress");
import {
  XP_RULES,
  QUIZ_PASS_THRESHOLD,
  MISSION_MAX_ATTEMPTS,
  updateStreak,
  awardXp,
  awardSats,
  evaluateBadges,
  publicUser,
} from "@/lib/bitquest/progression";
import { generateMission, validateMission } from "@/lib/bitquest/missions";
import { parseJsonBody, questProgressBodySchema } from "@/lib/validation/schemas";
import { consumeBitlabProof } from "@/lib/bitlab/consume";
import { fireProofAttempt } from "@/lib/bitlab/audit";
import { snapshotAttemptResult } from "@/lib/bitlab/attempt";
import { emit } from "@/lib/event-bus";

type XpResult = Awaited<ReturnType<typeof awardXp>>;

async function touchStreak(userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const { streak } = updateStreak(user);
  if (streak !== user.streak || user.lastActiveDate !== new Date().toISOString().slice(0, 10)) {
    await db.user.update({
      where: { id: userId },
      data: { streak, lastActiveDate: new Date().toISOString().slice(0, 10) },
    });
  }
  return db.user.findUniqueOrThrow({ where: { id: userId } });
}

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const user = await authenticate(req);
  if (!user) return unauthorized();
  if (isCookieAuthenticated(req)) {
    const csrf = requireCsrf(req, user.token);
    if (!csrf.ok) return csrf.response;
  }
  if (!(await rateLimit("progress:" + user.id, 100, 60_000))) {
    return Response.json({ error: "Trop de requêtes, ralentis un peu." }, { status: 429 });
  }
  const { code } = await params;
  const parsed = await parseJsonBody(req, questProgressBodySchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const quest = await db.quest.findUnique({
    where: { code },
    include: { quizQuestions: { orderBy: { order: "asc" } } },
  });
  if (!quest) return Response.json({ error: "Quête introuvable." }, { status: 404 });

  let progress = await db.userQuestProgress.findUnique({
    where: { userId_questId: { userId: user.id, questId: quest.id } },
  });

  const ensureProgress = async () => {
    if (!progress) {
      progress = await db.userQuestProgress.create({
        data: { userId: user.id, questId: quest.id, status: "IN_PROGRESS" },
      });
    }
    return progress;
  };

  try {
    /* ---------- START ---------- */
    if (body.action === "start") {
      await touchStreak(user.id);
      let p = await ensureProgress();
      if (p.status === "AVAILABLE") {
        p = await db.userQuestProgress.update({ where: { id: p.id }, data: { status: "IN_PROGRESS" } });
      }
      return Response.json({ progress: p, user: publicUser(user) });
    }

    /* ---------- THEORY SECTION READ ---------- */
    if (body.action === "read_section") {
      await touchStreak(user.id);
      let p = await ensureProgress();
      const total = (JSON.parse(quest.theorySections) as unknown[]).length;
      const index = body.sectionIndex;
      if (index < 0 || index >= total) {
        return Response.json({ error: "Section invalide." }, { status: 400 });
      }
      let xp: XpResult | null = null;
      const alreadyRead = p.sectionsRead;
      if (index + 1 > alreadyRead) {
        const newRead = index + 1;
        const data: { sectionsRead: number; status?: string } = { sectionsRead: newRead };
        if (newRead >= total && (p.status === "AVAILABLE" || p.status === "IN_PROGRESS")) {
          data.status = "THEORY_DONE";
        }
        await db.userQuestProgress.update({ where: { id: p.id }, data });
        // Reading XP: only for new sections
        const newlyRead = newRead - alreadyRead;
        if (newlyRead > 0) {
          xp = await awardXp(user.id, XP_RULES.THEORY_SECTION * newlyRead, "theory");
        }
        p = await db.userQuestProgress.findUniqueOrThrow({ where: { id: p.id } });
      }
      return Response.json({
        progress: p,
        xp,
        user: await db.user.findUniqueOrThrow({ where: { id: user.id } }).then(publicUser),
      });
    }

    /* ---------- QUIZ SUBMISSION ---------- */
    if (body.action === "quiz_submit") {
      await touchStreak(user.id);
      let p = await ensureProgress();
      const answers = body.answers;
      if (answers.length !== quest.quizQuestions.length) {
        return Response.json({ error: "Réponses incomplètes." }, { status: 400 });
      }
      const results = quest.quizQuestions.map((q, i) => {
        const correct = JSON.parse(q.correct || "{}");
        const ans = answers[i];
        const isCorrect =
          q.type === "TRUE_FALSE"
            ? Boolean(ans) === Boolean(correct.bool)
            : Number(ans) === Number(correct.index);
        return {
          index: i,
          isCorrect,
          correctIndex: q.type === "MCQ" ? Number(correct.index) : null,
          correctBool: q.type === "TRUE_FALSE" ? Boolean(correct.bool) : null,
          explanation: q.explanation,
        };
      });
      const score = Math.round((results.filter((r) => r.isCorrect).length / results.length) * 100);
      const passed = score >= QUIZ_PASS_THRESHOLD;
      const perfect = score === 100;

      const alreadyPassed = p.quizBestScore >= QUIZ_PASS_THRESHOLD;
      const data: {
        quizAttempts: number;
        quizBestScore: number;
        perfectQuiz: boolean;
        status?: string;
      } = {
        quizAttempts: p.quizAttempts + 1,
        quizBestScore: Math.max(p.quizBestScore, score),
        perfectQuiz: p.perfectQuiz || perfect,
      };
      if (passed && (p.status === "AVAILABLE" || p.status === "IN_PROGRESS" || p.status === "THEORY_DONE")) {
        data.status = "QUIZ_PASSED";
      }
      await db.userQuestProgress.update({ where: { id: p.id }, data });
      p = await db.userQuestProgress.findUniqueOrThrow({ where: { id: p.id } });

      let xp: XpResult | null = null;
      if (passed && !alreadyPassed) {
        xp = await awardXp(user.id, XP_RULES.QUIZ_PASS, "quiz");
      }
      const newBadges = await evaluateBadges(user.id);
      const refreshed = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      return Response.json({
        score,
        passed,
        perfect,
        alreadyPassed,
        results,
        progress: p,
        xp,
        user: publicUser(refreshed),
        badges: newBadges,
      });
    }

    /* ---------- BITLAB MISSION START ---------- */
    if (body.action === "mission_start") {
      await touchStreak(user.id);
      const p = await ensureProgress();
      if (p.quizBestScore < QUIZ_PASS_THRESHOLD) {
        return Response.json(
          { error: "Réussis d'abord le quiz (score minimum 70 %) pour débloquer la mission." },
          { status: 403 },
        );
      }
      if (p.missionAttempts >= MISSION_MAX_ATTEMPTS && p.status !== "COMPLETED") {
        return Response.json(
          { error: "Nombre maximum de tentatives atteint pour cette mission. Reviens demain." },
          { status: 429 },
        );
      }
      const config = JSON.parse(quest.missionConfig || "{}");
      const { challenge, expected } = generateMission(quest.missionType, config);
      await db.userQuestProgress.update({
        where: { id: p.id },
        data: {
          missionSession: JSON.stringify({ challenge, expected }),
          status: p.status === "COMPLETED" ? "COMPLETED" : "QUIZ_PASSED",
        },
      });
      const refreshed = await db.userQuestProgress.findUniqueOrThrow({ where: { id: p.id } });
      return Response.json({
        challenge,
        missionType: quest.missionType,
        attemptsLeft: Math.max(0, MISSION_MAX_ATTEMPTS - p.missionAttempts),
        progress: refreshed,
      });
    }

    /* ---------- SOUMISSION MISSION BITLAB ---------- */
    if (body.action === "mission_submit") {
      await touchStreak(user.id);
      const p = await ensureProgress();
      if (p.status === "COMPLETED") {
        return Response.json({ error: "Quête déjà complétée." }, { status: 400 });
      }
      if (p.missionAttempts >= MISSION_MAX_ATTEMPTS) {
        return Response.json({ error: "Nombre maximum de tentatives atteint." }, { status: 429 });
      }

      /**
       * Phase 3: BITLAB_PROOF quests use a real proof
       * (testnet/signet) persisted via /api/bitlab/proof. We consume
       * a non-consumed BitLabProof instead of the simulated validator.
       *
       * Consommation atomique via `consumeBitlabProof` (updateMany conditionnel) :
       * guarantees that replaying `mission_submit` credits the rewards
       * only once, even with concurrent requests (P0.2).
       */
      let result: { success: boolean; feedback: string; proof?: Record<string, unknown> };
      if (quest.missionKind === "BITLAB_PROOF") {
        const startedAt = Date.now();
        const consumption = await consumeBitlabProof(db.bitLabProof, user.id, quest.code);

        if (consumption.status === "NO_PROOF") {
          await db.userQuestProgress.update({
            where: { id: p.id },
            data: { missionAttempts: p.missionAttempts + 1 },
          });
          const refreshed = await db.userQuestProgress.findUniqueOrThrow({ where: { id: p.id } });
          return Response.json({
            success: false,
            feedback:
              "Aucune preuve BitLab enregistrée. Soumets d'abord ta preuve via /api/bitlab/proof.",
            attemptsLeft: Math.max(0, MISSION_MAX_ATTEMPTS - refreshed.missionAttempts),
            progress: refreshed,
          });
        }

        if (consumption.status === "DUPLICATE") {
          // Replay after consumption. We do NOT credit rewards and trace
          // a DUPLICATE outcome in the BitLab audit log.
          const existing = consumption.existing;
          fireProofAttempt({
            userId: user.id,
            questCode: quest.code,
            kind: existing.kind,
            network: existing.network,
            outcome: "DUPLICATE",
            reasonMessage: "mission_submit après consommation de la preuve",
            startedAt,
          });
          const refreshed = await db.userQuestProgress.findUniqueOrThrow({ where: { id: p.id } });
          const alreadyCompleted = refreshed.status === "COMPLETED";
          return Response.json({
            success: alreadyCompleted,
            idempotent: true,
            feedback: alreadyCompleted
              ? "Mission déjà validée — aucune récompense supplémentaire attribuée."
              : "Preuve BitLab déjà utilisée pour cette quête.",
            proof: alreadyCompleted && refreshed.missionProof
              ? (JSON.parse(refreshed.missionProof) as Record<string, unknown>)
              : undefined,
            progress: refreshed,
            attemptsLeft: Math.max(0, MISSION_MAX_ATTEMPTS - refreshed.missionAttempts),
          });
        }

        // consumption.status === "CONSUMED"
        const proof = consumption.proof;
        const parsedPayload = (() => {
          try {
            return JSON.parse(proof.payload) as Record<string, unknown>;
          } catch {
            return {};
          }
        })();
        result = {
          success: true,
          feedback: "Preuve BitLab vérifiée — mission validée !",
          proof: {
            type: proof.kind.toLowerCase(),
            network: proof.network,
            verifiedAt: proof.verifiedAt.toISOString(),
            ...parsedPayload,
          },
        };
      } else {
        // Chemin historique SIMULATED : validator local.
        if (!p.missionSession) {
          return Response.json(
            { error: "Aucune mission en cours. Lance d'abord la mission dans BitLab." },
            { status: 400 },
          );
        }
        const session = JSON.parse(p.missionSession) as {
          challenge: Record<string, unknown>;
          expected: Record<string, unknown>;
        };
        result = validateMission(quest.missionType, session, body.answer);
      }

      await db.userQuestProgress.update({
        where: { id: p.id },
        data: { missionAttempts: p.missionAttempts + 1 },
      });

      if (!result.success || !result.proof) {
        const refreshed = await db.userQuestProgress.findUniqueOrThrow({ where: { id: p.id } });
        return Response.json({
          success: false,
          feedback: result.feedback,
          attemptsLeft: Math.max(0, MISSION_MAX_ATTEMPTS - refreshed.missionAttempts),
          progress: refreshed,
        });
      }

      /* ---- Mission success: atomic quest completion ----
       * conditional updateMany on `status != COMPLETED` guarantees the
       * rewards (mission XP, completion XP, sats, events) are granted
       * only once even with a concurrent double submission
       * (P0.2: strict idempotency). */
      const completion = await db.userQuestProgress.updateMany({
        where: { id: p.id, status: { not: "COMPLETED" } },
        data: {
          missionProof: JSON.stringify(result.proof),
          status: "COMPLETED",
          completedAt: new Date(),
        },
      });
      const justCompleted = completion.count > 0;

      let xp: XpResult | null = null;
      let bonusXp: XpResult | null = null;
      let satsResult = { granted: 0, fullReward: 0, streakBonusPct: 0, capped: false, streakBonus: 0 };

      if (justCompleted) {
        if (!p.missionProof) {
          xp = await awardXp(user.id, XP_RULES.MISSION_SUCCESS, "mission");
        }
        bonusXp = await awardXp(user.id, XP_RULES.QUEST_BONUS, "completion");
        await db.userEvent.create({
          data: {
            userId: user.id,
            type: "QUEST_COMPLETED",
            payload: JSON.stringify({ questCode: quest.code, questTitle: quest.title, proof: result.proof }),
          },
        });

        /* ---- Sats rewards (daily cap + streak bonus) ---- */
        const fresh = await db.user.findUniqueOrThrow({ where: { id: user.id } });
        satsResult = await awardSats(user.id, quest.satsReward, fresh.streak, quest.title);
        await db.user.update({
          where: { id: user.id },
          data: {
            sats: { increment: satsResult.granted },
            satsEarnedTotal: { increment: satsResult.granted },
          },
        });
        if (satsResult.granted > 0) {
          await db.userEvent.create({
            data: {
              userId: user.id,
              type: "SATS_EARNED",
              payload: JSON.stringify({ amount: satsResult.granted, questCode: quest.code }),
            },
          });
        }
      }

      const newBadges = await evaluateBadges(user.id);
      const finalUser = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      const finalProgress = await db.userQuestProgress.findUniqueOrThrow({ where: { id: p.id } });

      // LOT 4A: snapshot the rewards into the active MissionAttempt (if one
      // exists). Lets the "Mes missions" list (dashboard + bitlab) show
      // the gains without redoing a progress-to-attempt join. Silent no-op if
      // no active attempt (backward compatible: legacy flows without a
      // deep link do not create one).
      if (justCompleted) {
        const totalXpEarned = (xp?.xpGained ?? 0) + (bonusXp?.xpGained ?? 0);
        await snapshotAttemptResult({
          userId: user.id,
          questCode: quest.code,
          result: {
            questStatus: "COMPLETED",
            xpEarned: totalXpEarned,
            satsEarned: satsResult.granted,
            satsCapped: satsResult.capped,
            streakBonusPct: satsResult.streakBonusPct,
            badges: newBadges.map((b) => ({ code: b.code, name: b.name })),
            completedAt: new Date().toISOString(),
          },
        });
        // Event bus: the handlers (attestations, analytics, Nostr...)
        // s'abonnent via `on("quest.completed", …)`. Non bloquant : si
        // a handler throws or is slow, the HTTP response does not wait
        // for it (internal Promise.allSettled).
        void emit("quest.completed", {
          userId: user.id,
          questCode: quest.code,
          xpEarned: totalXpEarned,
          satsEarned: satsResult.granted,
        });
      }

      return Response.json({
        success: true,
        feedback: result.feedback,
        proof: result.proof,
        progress: finalProgress,
        xp,
        bonusXp,
        sats: justCompleted ? satsResult : null,
        idempotent: !justCompleted,
        user: publicUser(finalUser),
        badges: newBadges,
      });
    }

    return Response.json({ error: "Action inconnue." }, { status: 400 });
  } catch (e) {
    log.error({ err: e, questCode: code, action: body.action, userId: user.id }, "progress handler failed");
    return Response.json({ error: "Erreur serveur." }, { status: 500 });
  }
}
