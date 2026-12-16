import { logger } from "@/lib/log";

const log = logger("event-bus");

/* ============================================================
 * EventBus GandalNexus (P3).
 *
 * In-process domain bus, no external dependency. Goal: let future
 * modules (analytics, Nostr, email, badges) subscribe to business
 * events (quest completed, badge unlocked, launch token issued, …)
 * without the producer knowing about them.
 *
 * Non-goals:
 *   - No persistence (if the process restarts, emitted events are
 *     lost → do not use it for critical side effects until
 *     persistence is added).
 *   - No Kafka / Redis Streams: deliberate, YAGNI at this stage.
 *   - No retry: throwing handlers are logged as warn and ignored.
 *     The emitter never blocks.
 *
 * Deliberately strict-typed signature per event: lets the compiler
 * reject a malformed payload.
 * ============================================================ */

/** Event catalogue. Add an entry to emit a new type. */
export interface EventPayloadMap {
  "quest.completed": { userId: string; questCode: string; xpEarned: number; satsEarned: number };
  "badge.earned": { userId: string; badgeCode: string };
  "launch-token.issued": { userId: string; nonce: string };
  "lesson.completed": { userId: string; lessonId: string };
  "mission-attempt.completed": { userId: string; attemptId: string; questCode: string };
}

export type EventName = keyof EventPayloadMap;

type Handler<E extends EventName> = (payload: EventPayloadMap[E]) => void | Promise<void>;

/** One process-wide shared instance. */
const handlers: Map<EventName, Set<Handler<EventName>>> = new Map();

/**
 * Subscribes a handler to an event. Returns an unsubscribe function
 * (handy for React hooks / test cleanup).
 */
export function on<E extends EventName>(event: E, handler: Handler<E>): () => void {
  const set = handlers.get(event) ?? new Set();
  set.add(handler as Handler<EventName>);
  handlers.set(event, set);
  return () => {
    set.delete(handler as Handler<EventName>);
  };
}

/**
 * Emits an event. Calls each handler in try/catch: a throwing
 * handler does not block the others. Returns the number of handlers
 * invoked (useful for tests + observability).
 *
 * Handlers run in parallel via Promise.allSettled. If you need
 * ordering, subscribe to a "parent" event that re-emits in sequence.
 */
export async function emit<E extends EventName>(
  event: E,
  payload: EventPayloadMap[E],
): Promise<number> {
  const set = handlers.get(event);
  if (!set || set.size === 0) return 0;
  const results = await Promise.allSettled(
    Array.from(set).map(async (h) => {
      try {
        await (h as Handler<E>)(payload);
      } catch (err) {
        log.warn(
          { event, err: err instanceof Error ? err.message : String(err) },
          "handler event-bus a throw, ignoré",
        );
      }
    }),
  );
  return results.length;
}

/**
 * Unsubscribes all handlers of an event. Useful in tests
 * (`afterEach(() => clearAll())`). Never call in runtime.
 */
export function clearAll(): void {
  handlers.clear();
}
