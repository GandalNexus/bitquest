import { PROTOCOL_VERSION } from "./protocol";

/**
 * Wrapper around `Response.json` that adds `X-Protocol-Version` and
 * `X-Certificate-Version` headers on BitLab route responses and public
 * certificates (LOT 42).
 *
 * Lets third-party clients (BitLab, future Nostr relay, portfolio
 * verifier) detect the supported version without parsing the payload.
 *
 * These headers are read-only: the server never reads them back as
 * input (the `v` stays in the signed JWT / HMAC payload).
 */
export function jsonWithProtocolVersion(
  body: unknown,
  init: ResponseInit = {},
): Response {
  const headers = new Headers(init.headers);
  headers.set("X-Protocol-Version", String(PROTOCOL_VERSION));
  headers.set("X-Certificate-Version", "1");
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { ...Object.fromEntries(headers), "Content-Type": "application/json" },
  });
}
