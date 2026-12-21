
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
