import { expect, test } from "@playwright/test";

test("/rewards accessible sans crash (gate server-side non bloquant)", async ({
  page,
}) => {
  // still renders the SSR in 200 with the redirect in HTML/client.
  // This smoke only checks the absence of a 5xx crash; the UX gate
  // is covered by the certificate-flow + admin-security E2E tests.
  const res = await page.goto("/rewards", { waitUntil: "domcontentloaded" });
  expect(res?.status() ?? 200).toBeLessThan(400);
});
