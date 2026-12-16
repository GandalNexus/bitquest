/**
 * Next.js instrumentation: unified entry point for server + edge.
 *
 * Replaces the 3 legacy `sentry.*.config.ts` files with the pattern
 * recommended in Next.js 15+: the `register()` hook runs once per
 * runtime (nodejs | edge). The client config stays in
 * `sentry.client.config.ts`, loaded by the Sentry webpack plugin
 * in the browser bundle.
 *
 * Env vars:
 *   - SENTRY_DSN: server / edge DSN (never exposed to the client).
 *   - SENTRY_TRACES_SAMPLE_RATE: tracing sample rate (0.0-1.0, default 0.1).
 *   - NEXT_PUBLIC_SENTRY_DSN: browser DSN (bundled).
 *
 * Without a DSN, Sentry stays silent (local dev). No partial init:
 * Sentry.init(undefined) is a no-op.
 */
import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Env validation: fail-closed in prod/preprod if secrets are missing
    // or the config is permissive (wildcard CORS, optional Redis).
    const { validateOrThrow } = await import("./src/lib/config/env-validator");
    const { logger } = await import("./src/lib/log");
    validateOrThrow(logger("env-validator"));

    await import("./sentry.server.config");
    // Event-bus handlers: attach at node boot so events
    // (quest.completed, etc.) are consumed from the very
    // first request.
    const { registerAttestationHandlers } = await import(
      "./src/lib/handlers/attestations"
    );
    registerAttestationHandlers();
    // AI scheduler: internal tick every 15 min. Actual per-type
    // cadences live in the AIGenerationConfig table; this tick
    // reads the table and generates only what is due.
    // Disable with AI_SCHEDULER_INTERNAL=0 for setups where an
    // external cron (Vercel Cron, k8s CronJob) calls /api/admin/ai/cron-tick.
    if (process.env.AI_SCHEDULER_INTERNAL !== "0") {
      const { startInternalScheduler } = await import("./src/lib/ai/internal-scheduler");
      startInternalScheduler();
    }
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

/**
 * Captures unhandled errors thrown while rendering RSC and Route
 * Handlers. Sentry exports it; we re-export it here as required
 * by the Next.js contract.
 */
export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (!process.env.SENTRY_DSN) return;
  const Sentry = await import("@sentry/nextjs");
  Sentry.captureRequestError(...args);
};
