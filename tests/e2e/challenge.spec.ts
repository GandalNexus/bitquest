import { expect, test } from "@playwright/test";

/**
 * Daily challenge flow: public GET, authenticated complete, idempotency.
 */
test("défi du jour : GET public → challenge visible, complete → XP + sats", async ({ request }) => {
  const anon = await request.get("/api/challenges/today");
  expect(anon.status()).toBe(200);
  const anonBody = await anon.json();
  // In dev the seed sets a challenge, so we check the shape without enforcing the value.
  expect(anonBody.challenge).toBeTruthy();
  expect(typeof anonBody.challenge.title).toBe("string");

  // Guest login to get an identity
  const login = await request.post("/api/auth", { data: { action: "guest" } });
  expect(login.status()).toBe(200);

  // Read the CSRF token from the (readable) cookie
  const state = await request.storageState();
  const csrfCookie = state.cookies.find((c) => c.name === "bq_csrf");
  expect(csrfCookie).toBeTruthy();

  // First complete → xpGained > 0
  const first = await request.post("/api/challenges/complete", {
    headers: { "X-CSRF-Token": csrfCookie!.value },
    data: {},
  });
  expect(first.status()).toBe(200);
  const firstBody = await first.json();
  expect(firstBody.ok).toBe(true);
  expect(firstBody.alreadyCompleted).toBe(false);
  expect(firstBody.xpGained).toBeGreaterThan(0);

  // Second complete → alreadyCompleted:true, xp=0 (idempotent)
  const second = await request.post("/api/challenges/complete", {
    headers: { "X-CSRF-Token": csrfCookie!.value },
    data: {},
  });
  expect(second.status()).toBe(200);
  const secondBody = await second.json();
  expect(secondBody.alreadyCompleted).toBe(true);
  expect(secondBody.xpGained).toBe(0);
});
