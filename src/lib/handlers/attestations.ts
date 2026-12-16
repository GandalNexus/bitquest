import { db } from "@/lib/db";
import { logger } from "@/lib/log";
import { on } from "@/lib/event-bus";
import { captureBusinessWarning } from "@/lib/obs/sentry";

const log = logger("attestations");

/**
 * Event-bus handler: automatically creates an immutable `Attestation`
 * whenever a quest is completed (`quest.completed` payload). P3
 * schema LOT 11 T4.
 *
 * Idempotent via the model's `@@unique([userId, kind, targetCode])`
 * constraint: if the attestation already exists, Prisma raises P2002 →
 * we log silently and return 0 on the handler side (manifesto: never
 * block the main flow).
 *
 * Persisted metadata:
 *   { xpEarned, satsEarned, questCode, issuedAtEpoch }
 *
 * The nostr/NIP module comes later; the Attestation is the foundation.
 */

interface QuestCompletedPayload {
  userId: string;
  questCode: string;
  xpEarned: number;
  satsEarned: number;
}

async function createQuestAttestation(payload: QuestCompletedPayload): Promise<string | null> {
  try {
    const attestation = await db.attestation.create({
      data: {
        userId: payload.userId,
        kind: "QUEST",
        targetCode: payload.questCode,
        metadata: JSON.stringify({
          xpEarned: payload.xpEarned,
          satsEarned: payload.satsEarned,
          questCode: payload.questCode,
          issuedAtEpoch: Date.now(),
        }),
      },
    });
    log.info(
      { userId: payload.userId, questCode: payload.questCode, attestationId: attestation.id },
      "attestation QUEST créée",
    );
    return attestation.id;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "P2002") {
      // Unique violation = replay, expected behavior (idempotent).
      log.info(
        { userId: payload.userId, questCode: payload.questCode },
        "attestation QUEST déjà existante — idempotent",
      );
      return null;
    }
    const errMessage = err instanceof Error ? err.message : String(err);
    log.warn(
      {
        userId: payload.userId,
        questCode: payload.questCode,
        prismaCode: code,
        err: errMessage,
      },
      "création attestation QUEST échouée (ignorée)",
    );
    // LOT 38: non-P2002 errors (P1001 DB down, arbitrary throw…) are
    // an ops incident to investigate. Report to Sentry without blocking.
    captureBusinessWarning(
      "attestation QUEST create failed",
      { scope: "attestations", outcome: "CREATE_FAILED", prismaCode: code ?? "unknown" },
      {
        userId: payload.userId,
        questCode: payload.questCode,
        errMessage,
      },
    );
    return null;
  }
}

/** Wires the handler to the event bus. Called at boot. Idempotent. */
let registered = false;
export function registerAttestationHandlers(): void {
  if (registered) return;
  // Wrap to satisfy the Handler<"quest.completed"> type, which wants
  // `Promise<void>`: we only lose the returned id (only tests consume
  // it directly via createQuestAttestation).
  on("quest.completed", async (payload) => {
    await createQuestAttestation(payload);
  });
  registered = true;
  log.info("handler attestations monté sur event-bus");
}

/** Direct export for unit tests (without wiring the event bus). */
export { createQuestAttestation };
