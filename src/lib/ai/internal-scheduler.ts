/**
 * Internal Node scheduler: `setInterval` triggering `runSchedulerTick`
 * every 15 min. Simple and sufficient for single-process.
 *
 * Note: if the app runs multi-instance (horizontal scale), enable the external
 * cron (`AI_SCHEDULER_INTERNAL=0`) + call `/api/admin/ai/cron-tick`
 * from a single cron job instead, otherwise each instance would generate N duplicates.
 */
import { logger } from "@/lib/log";

const log = logger("ai-scheduler");
const INTERVAL_MS = 15 * 60 * 1000;

let started = false;

export function startInternalScheduler(): void {
  if (started) return;
  started = true;

  // Random 0-60s initial delay to prevent several replicas from firing
  // at exactly the same time if AI_SCHEDULER_INTERNAL=0 is forgotten.
  const initialDelay = Math.floor(Math.random() * 60_000);

  setTimeout(() => {
    void tickSafely();
    setInterval(() => {
      void tickSafely();
    }, INTERVAL_MS);
  }, initialDelay);

  log.info({ intervalMs: INTERVAL_MS, initialDelay }, "AI internal scheduler started");
}

async function tickSafely(): Promise<void> {
  try {
    const { runSchedulerTick } = await import("./scheduler");
    const result = await runSchedulerTick();
    if (result.skippedReason) {
      log.debug({ result }, "AI tick skipped");
    } else {
      log.info({ result }, "AI tick done");
    }
  } catch (err) {
    log.error({ err }, "AI tick failed");
  }
}
