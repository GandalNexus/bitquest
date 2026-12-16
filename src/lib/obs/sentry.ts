/**
 * Thin wrapper around @sentry/nextjs: Sentry phase.
 *
 * Goal: expose a tiny, stable API for application code, and above all
 * **no-op cleanly** when SENTRY_DSN is unset (current dev environment,
 * CI without secrets, tests). Business code does not need to know
 * whether Sentry is configured.
 */
import * as Sentry from "@sentry/nextjs";

export const sentryEnabled = Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN ?? process.env.SENTRY_DSN);

/** Captures an exception, no-op if Sentry is not configured. */
export function captureException(err: unknown, context: Record<string, unknown> = {}): void {
  if (!sentryEnabled) return;
  try {
    Sentry.captureException(err, { extra: context });
  } catch {
    // Silence any internal Sentry error so caller code paths never break.
  }
}

/** Informative message: useful to trace a state that is not an error. */
export function captureMessage(message: string, context: Record<string, unknown> = {}): void {
  if (!sentryEnabled) return;
  try {
    Sentry.captureMessage(message, { level: "info", extra: context });
  } catch {
    /* silent */
  }
}

/**
 * Reports an abnormal business event (reward FAILED, cron anomaly,
 * forged verification…). Level `warning`: monitor without paging
 * PagerDuty. Use `tags` to group in the Sentry UI.
 */
export function captureBusinessWarning(
  message: string,
  tags: Record<string, string>,
  context: Record<string, unknown> = {},
): void {
  if (!sentryEnabled) return;
  try {
    Sentry.withScope((scope) => {
      Object.entries(tags).forEach(([k, v]) => scope.setTag(k, v));
      Sentry.captureMessage(message, { level: "warning", extra: context });
    });
  } catch {
    /* silent */
  }
}
