import { expect, test, type BrowserContext } from "@playwright/test";

/**
 * Smoke test LOT 15: the 5 admin/CRUD pages now expose a
 * search bar (`name="q"` field handled by CrudSearchBar).
 *
 * LOT 75 fix: admin login via APIRequestContext, then transfer
 * the cookies to the `page` BrowserContext so page.goto sees the
 * admin session (otherwise redirect to /).
 */

const ADMIN_EMAIL = "admin@bitquest.local";
const ADMIN_PWD = "Admin2026!";

async function loginAsAdminIntoBrowser(
  context: BrowserContext,
  request: import("@playwright/test").APIRequestContext,
) {
  const res = await request.post("/api/auth", {
    data: { action: "login", email: ADMIN_EMAIL, password: ADMIN_PWD },
  });
  expect(res.status()).toBe(200);
  const state = await request.storageState();
  // Carry the cookies over to the BrowserContext so page.goto
  // is authenticated.
  await context.addCookies(
    state.cookies.map((c) => ({
      ...c,
      // Base URL is http://localhost:3000, align with it.
      domain: c.domain || "localhost",
    })),
  );
}

const PAGES = [
  "/admin/courses",
  "/admin/chapters",
  "/admin/lessons",
  "/admin/challenges",
  "/admin/badges",
];

test.describe("admin search bars", () => {
  test.beforeEach(async ({ context, request }) => {
    await loginAsAdminIntoBrowser(context, request);
  });

  for (const path of PAGES) {
    test(`${path} rend un champ de recherche et accepte ?q=`, async ({ page }) => {
      const res = await page.goto(`${path}?q=zzz-aucun-match-zzz`);
      expect(res?.status() ?? 200).toBeLessThan(400);
      // The search input is marked by an aria-label starting with "Rechercher".
      const input = page.locator('input[aria-label^="Rechercher"]').first();
      await expect(input).toBeVisible();
    });
  }
});
