/**
 * POST /api/admin/ai/enrich/[code]: generates an enrichment (theory + quiz)
 * for the target quest and applies it directly:
 *   - `quest.theorySections` ← JSON.stringify(sections)
 *   - creates `QuizQuestion` rows (after deleting the old ones)
 *
 * "One-shot" endpoint: no review drafts (unlike new-resource
 * generations). The admin sees the final result in the editor UI.
 * To trace the operation we log via `logAdminAction` and persist an
 * `AIDraft` entry type `QUEST_ENRICHMENT` status=APPROVED (traceability +
 * counter in the usage dashboard).
 */
import { db } from "@/lib/db";
import { requireRoleAndCsrf } from "@/lib/auth/guard";
import { logAdminAction } from "@/lib/auth/audit";
import { isAIGenerationLive } from "@/lib/ai/anthropic-client";
import { generateQuestEnrichment } from "@/lib/ai/generate-enrichment";

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> },
) {
  const guard = await requireRoleAndCsrf(req, "EDITOR");
  if (!guard.ok) return guard.response;

  if (!isAIGenerationLive()) {
    return Response.json(
      { error: "Génération IA désactivée (AI_GENERATION_ENABLED=0)." },
      { status: 503 },
    );
  }

  const { code } = await context.params;
  const quest = await db.quest.findUnique({ where: { code } });
  if (!quest) return Response.json({ error: "Quête introuvable." }, { status: 404 });

  let result;
  try {
    result = await generateQuestEnrichment({
      quest: {
        code: quest.code,
        track: quest.track,
        title: quest.title,
        subtitle: quest.subtitle,
        description: quest.description,
        intro: quest.intro,
        missionType: quest.missionType,
      },
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Erreur IA inconnue." },
      { status: 502 },
    );
  }

  // Atomic application: theory + quiz in one transaction.
  await db.$transaction(async (tx) => {
    await tx.quest.update({
      where: { id: quest.id },
      data: { theorySections: JSON.stringify(result.payload.theorySections) },
    });
    await tx.quizQuestion.deleteMany({ where: { questId: quest.id } });
    await tx.quizQuestion.createMany({
      data: result.payload.quizQuestions.map((q, idx) => ({
        questId: quest.id,
        order: idx,
        type: q.type,
        question: q.question,
        options: JSON.stringify(q.type === "MCQ" ? q.options : []),
        correct: JSON.stringify(
          q.type === "MCQ"
            ? { index: q.correctIndex }
            : { bool: q.correctBool },
        ),
        explanation: q.explanation,
      })),
    });
  });

  // Audit draft: status=APPROVED (already applied), feeds the tokens dashboard.
  const draft = await db.aIDraft.create({
    data: {
      type: "QUEST_ENRICHMENT",
      payload: JSON.stringify(result.payload),
      aiModel: result.model,
      status: "APPROVED",
      reviewedAt: new Date(),
      reviewedBy: guard.user.id,
      publishedId: quest.id,
      tokensInput: result.usage.input + result.usage.cacheRead + result.usage.cacheCreated,
      tokensOutput: result.usage.output,
    },
  });

  await logAdminAction(guard.user.id, "AI_DRAFT_APPROVE", `ai_draft:${draft.id}`, {
    type: "QUEST_ENRICHMENT",
    questCode: code,
    sections: result.payload.theorySections.length,
    questions: result.payload.quizQuestions.length,
  });

  return Response.json({
    ok: true,
    questId: quest.id,
    sections: result.payload.theorySections.length,
    questions: result.payload.quizQuestions.length,
  });
}
