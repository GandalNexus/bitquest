/**
 * Version of the BitQuest ↔ BitLab integration contract.
 *
 * Shared between both integration channels:
 *   - JWT challenge/proof (`src/lib/bitlab/jwt.ts`)
 *   - Signed HMAC deep link (`src/lib/bitlab/deep-link.ts`)
 *
 * Bump only when a format change makes old tokens/URLs
 * incompatible. For a purely optional addition, no bump.
 *
 * Compatibility rules:
 *   - On emission: every new token/URL carries `v: PROTOCOL_VERSION`.
 *   - On reception:
 *     - `v` absent → tolerated (legacy grace, disappears naturally with TTLs).
 *     - `v === PROTOCOL_VERSION` → accepted.
 *     - `v > PROTOCOL_VERSION` → rejected (server anti-downgrade protection).
 *     - non-integer `v` or `v < 1` → rejected.
 */
export const PROTOCOL_VERSION = 1;
