import pino, { type Logger, type LoggerOptions } from "pino";
import { captureException } from "@/lib/obs/sentry";

/* ============================================================
 * Structured logger: Phase 5.1b
 *
 * - Pretty in dev (pino-pretty), compact JSON in prod.
 * - Redaction of sensitive fields so a token or password is never
 *   exposed in application logs.
 * - `log.child({ scope: "foo" })` to tag subsystems.
 * ============================================================ */

/**
 * Paths to redact from any logged payload.
 * Supports pino wildcards (`*.token`, `headers["x-csrf-token"]`, etc.).
 */
const REDACT_PATHS = [
  "token",
  "passwordHash",
  "password",
  "*.token",
  "*.passwordHash",
  "*.password",
  "headers.authorization",
  "headers.cookie",
  'headers["x-csrf-token"]',
  'headers["x-gn-token"]',
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-csrf-token"]',
  'req.headers["x-gn-token"]',
] as const;

const isProd = process.env.NODE_ENV === "production";

const baseOptions: LoggerOptions = {
  level: process.env.LOG_LEVEL ?? (isProd ? "info" : "debug"),
  redact: {
    paths: [...REDACT_PATHS],
    censor: "[redacted]",
  },
  base: {
    service: "bitquest",
    env: process.env.NODE_ENV ?? "unknown",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
};

/**
 * Pretty transport in dev. pino-pretty is only loaded outside prod to
 * avoid shipping it in the production bundle.
 */
function makeLogger(): Logger {
  if (isProd) {
    return pino(baseOptions);
  }
  try {
    return pino({
      ...baseOptions,
      transport: {
        target: "pino-pretty",
        options: {
          colorize: true,
          translateTime: "SYS:HH:MM:ss",
          ignore: "service,env,pid,hostname",
          messageFormat: "{scope} · {msg}",
        },
      },
    });
  } catch {
    // pino-pretty missing (forgotten in prod build?) → raw JSON fallback
    return pino(baseOptions);
  }
}

/** Root logger. Use `log.child({ scope: "…" })` instead of this direct singleton. */
export const log = makeLogger();

/**
 * Ergonomic helper to create a sub-logger with a named scope.
 *
 * We wrap `.error()` to automatically relay to Sentry (when a DSN is
 * configured). Callers only issue a single `log.error(...)` and the
 * observability switch is transparent.
 */
export function logger(scope: string): Logger {
  const child = log.child({ scope });
  const originalError = child.error.bind(child);
  child.error = ((...args: Parameters<Logger["error"]>) => {
    try {
      const [first, msg] = args;
      if (first && typeof first === "object" && "err" in first) {
        const err = (first as { err: unknown }).err;
        if (err) captureException(err, { scope, msg, ...(first as Record<string, unknown>) });
      } else if (first instanceof Error) {
        captureException(first, { scope, msg });
      }
    } catch {
      /* Sentry no-op, swallow */
    }
    return originalError(...args);
  }) as Logger["error"];
  return child;
}
