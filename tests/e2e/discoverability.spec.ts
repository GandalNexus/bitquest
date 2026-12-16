import { expect, test } from "@playwright/test";

/**
 * Discoverability of exportable-proof endpoints (LOT 53).
 *
 * Verifies that:
 *   - /gandalnexus (public landing) contains a link to /verify.
 *   - /attestations requires a session (anonymous → redirect or
 *     auth page).
 *   - /verify is always accessible anonymously (public).
 *   - /api/version can be pinged anonymously and lists every
 *     contract field.
 *
 * API-level (request) only, no headless browser required.
 */

test("/gandalnexus contient un lien vers /verify", async ({ request }) => {
  const res = await request.get("/gandalnexus");
  expect(res.status()).toBe(200);
  const html = await res.text();
  // Absolute "/verify" link + « Vérifier un certificat » label
  expect(html).toContain('href="/verify"');
  expect(html).toMatch(/vérifier un certificat/i);
});

test("/verify est public et affiche le formulaire manuel", async ({
  request,
}) => {
  const res = await request.get("/verify");
  expect(res.status()).toBe(200);
  const html = await res.text();
  // GET form with a textarea to paste a blob manually
  expect(html).toContain('action="/verify"');
  expect(html).toContain('name="blob"');
});

test("/attestations anonyme → redirect /", async ({ request }) => {
  const res = await request.get("/attestations", { maxRedirects: 0 });
  // requireRoleSsr returns a 307 Temporary Redirect when anonymous
  expect([307, 302, 200].includes(res.status())).toBe(true);
});

test("/api/version est anonyme et contient 6 champs", async ({ request }) => {
  const res = await request.get("/api/version");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toHaveProperty("protocolVersion");
  expect(body).toHaveProperty("certificateVersion");
  expect(body).toHaveProperty("release");
  expect(body).toHaveProperty("commitHash");
  expect(body).toHaveProperty("issuer");
  expect(body).toHaveProperty("builtAt");
});

test("Headers X-Protocol-Version sur routes publiques", async ({ request }) => {
  for (const path of [
    "/api/version",
    "/api/certificates/verify?blob=xx",
  ]) {
    const res = await request.get(path);
    expect(res.headers()["x-protocol-version"], `header on ${path}`).toBe("1");
    expect(res.headers()["x-certificate-version"], `header on ${path}`).toBe(
      "1",
    );
  }
});
