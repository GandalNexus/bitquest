import { expect, test } from "@playwright/test";

/**
 * API-side authentication flows: guest + login + bad login.
 * Checks that bq_session is set and that /api/me is valid.
 */

test("guest login pose les cookies et /api/me répond avec le user", async ({ request }) => {
  const login = await request.post("/api/auth", {
    data: { action: "guest" },
  });
  expect(login.status()).toBe(200);
  const body = await login.json();
  expect(body.user).toBeTruthy();
  expect(body.user.isGuest).toBe(true);
  expect(body.user.role).toBe("APPRENTICE");

  // Check that the server set the cookies.
  const cookies = await request.storageState();
  const names = cookies.cookies.map((c) => c.name);
  expect(names).toContain("bq_session");
  expect(names).toContain("bq_csrf");

  // /api/me must now respond with the same user.
  const me = await request.get("/api/me");
  expect(me.status()).toBe(200);
  const meBody = await me.json();
  expect(meBody.user.id).toBe(body.user.id);
});

test("login avec mauvais mot de passe → 401", async ({ request }) => {
  const res = await request.post("/api/auth", {
    data: {
      action: "login",
      email: "editor@bitquest.local",
      password: "wrong-password-definitely-not-right",
    },
  });
  expect(res.status()).toBe(401);
});

test("login editor-test (compte seedé) → 200 avec rôle EDITOR", async ({ request }) => {
  const res = await request.post("/api/auth", {
    data: {
      action: "login",
      email: "editor@bitquest.local",
      password: "Editor2026!",
    },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.user.pseudo).toBe("editor-test");
  expect(body.user.role).toBe("EDITOR");
});
