/**
 * Client-side validation of a `returnTo` parameter received as a query param.
 *
 * Used by the BitQuest home to detect a BitLab SSO return
 * (via `/api/auth/bitlab-sso` when there is no session). After login, we
 * navigate back to the SSO route, which performs strict origin validation
 * server-side (allowlist `BITLAB_ALLOWED_ORIGINS`).
 *
 * On the client we only do **minimal defensive** validation:
 *   - parseable URL
 *   - http(s) protocol only (anti `javascript:`, `data:`, etc.)
 *   - reasonable length (anti ReDoS / abuse)
 *
 * The real allowlist is server-side and cannot be reproduced here
 * (environment variable). We do not reject unknown URLs: we
 * let the server decide. The important point is that we never execute
 * a dangerous URL in `window.location.href`.
 */

const MAX_RETURN_TO_LENGTH = 2048;

export function isSafeReturnTo(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  if (raw.length === 0 || raw.length > MAX_RETURN_TO_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return url.protocol === "http:" || url.protocol === "https:";
}

/**
 * Builds the SSO bounce URL to use after a successful login.
 * Relative path → navigates to BitQuest, then BitQuest redirects to
 * BitLab (or elsewhere, per the server allowlist).
 */
export function buildBitlabSsoRedirectUrl(returnTo: string): string {
  const params = new URLSearchParams({ returnTo });
  return `/api/auth/bitlab-sso?${params.toString()}`;
}
