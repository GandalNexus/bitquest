/**
 * Centralized CORS: cross-origin endpoints BitLab ↔ BitQuest.
 *
 * Behavior:
 *   - Dev (NODE_ENV !== "production"): if `BITLAB_ALLOWED_ORIGINS` is empty
 *     or "*", reflect the incoming Origin (permissive, only logged
 *     via logger if needed). Eases tunneled flows (ngrok, cloudflared).
 *   - Prod (NODE_ENV === "production"): explicit list REQUIRED.
 *     If the variable is absent, empty, or contains "*", ALL cross-origin
 *     requests are rejected (no Access-Control-Allow-Origin header emitted).
 *     No wildcard, no reflected origin.
 *
 * Always strip trim + filter to support `a,b , c` without surprises.
 */

function isProd(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * List of origins allowed by the raw configuration.
 * Returns `null` when the configuration is permissive (wildcard or empty in dev).
 * Returns `[]` when the configuration rejects everything (prod without explicit list).
 */
export function allowedOrigins(): string[] | null {
  const raw = process.env.BITLAB_ALLOWED_ORIGINS?.trim();
  if (!raw || raw === "*") {
    return isProd() ? [] : null;
  }
  const list = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => s !== "*");
  if (list.length === 0) return isProd() ? [] : null;
  return list;
}

/**
 * Checks whether a specific origin is allowed.
 *   - Permissive (null)    → true if origin provided, otherwise false.
 *   - Explicit list        → true if origin is exactly in the list.
 *   - Total refusal ([])   → always false.
 */
export function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return false;
  const list = allowedOrigins();
  if (list === null) return true;
  return list.includes(origin);
}

/**
 * CORS headers to emit for a given request.
 *   - If origin allowed → emit Access-Control-Allow-Origin exactly
 *     (never `*`, even in permissive mode: the incoming Origin is reflected).
 *   - If refused → no Allow-Origin header emitted; the browser will block
 *     the response, the server discloses nothing.
 *
 * @param methods List of exposed HTTP methods (default POST, OPTIONS).
 */
export function corsHeaders(
  reqOrigin: string | null,
  methods: string[] = ["POST", "OPTIONS"],
): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": methods.join(", "),
    "Access-Control-Allow-Headers": "content-type, authorization",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  if (isOriginAllowed(reqOrigin) && reqOrigin) {
    headers["Access-Control-Allow-Origin"] = reqOrigin;
  }
  return headers;
}

/** Standardized preflight OPTIONS 204. */
export function preflight(req: Request, methods?: string[]): Response {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(req.headers.get("origin"), methods),
  });
}
