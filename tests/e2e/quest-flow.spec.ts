import { expect, test } from "@playwright/test";

/**
 * Quest flow: API-level integration scenario.
 *
 *   register → start quest → read section → mission_start blocked by quiz.
 *
 * We do not go all the way to mission_submit → COMPLETED because quiz
 * answers are stored server-side (encrypted JSON) and the test must not
 * depend on seed knowledge. What is tested here:
 *   1. Register pipeline → session cookie + CSRF.
 *   2. Zod password validation ≥ 10 chars (LOT 14).
 *   3. `start` action on a SIMULATED quest (genesis = block_explorer).
 *   4. `read_section` progression → sectionsRead++.
 *   5. State machine: `mission_start` refused 403 if quiz not yet passed.
 *
 * Idempotency: each test uses a unique email via `Date.now()`.
 */

test("register avec password 9 chars → 400 (Zod)", async ({ request }) => {
  const now = Date.now();
  const res = await request.post("/api/auth", {
    data: {
      action: "register",
      email: `e2e-short-${now}@test.local`,
      pseudo: `e2e-short-${now % 10_000_000}`,
      password: "123456789", // 9 chars < 10 required
    },
  });
  expect(res.status()).toBe(400);
});

test("register → start genesis → read section → mission_start bloquée", async ({
  request,
}) => {
  const now = Date.now();
  const email = `e2e-flow-${now}@test.local`;
  const pseudo = `e2e-${now % 10_000_000}`;

  // 1. Register (password ≥ 10 → OK)
  const register = await request.post("/api/auth", {
    data: {
      action: "register",
      email,
      pseudo,
      password: "AzertyLongPwd!",
    },
  });
  expect(register.status()).toBe(200);
  const regBody = await register.json();
  expect(regBody.user.pseudo).toBe(pseudo);

  // 2. Read the CSRF (readable) cookie
  const state = await request.storageState();
  const csrf = state.cookies.find((c) => c.name === "bq_csrf");
  expect(csrf).toBeTruthy();
  const headers = { "X-CSRF-Token": csrf!.value };

  // 3. Start quest `genesis` (SIMULATED: block_explorer)
  const start = await request.post("/api/quests/genesis/progress", {
    headers,
    data: { action: "start" },
  });
  expect(start.status()).toBe(200);
  const startBody = await start.json();
  expect(startBody.progress.status).toBeTruthy();

  // 4. Read section 0 → sectionsRead must increment to 1
  const section0 = await request.post("/api/quests/genesis/progress", {
    headers,
    data: { action: "read_section", sectionIndex: 0 },
  });
  expect(section0.status()).toBe(200);
  const section0Body = await section0.json();
  expect(section0Body.progress.sectionsRead).toBeGreaterThanOrEqual(1);

  // 5. Try mission_start without having passed the quiz → 403
  //    (QUIZ_PASS_THRESHOLD = 70%, quiz not attempted so blocked)
  const missionStart = await request.post("/api/quests/genesis/progress", {
    headers,
    data: { action: "mission_start" },
  });
  expect(missionStart.status()).toBe(403);
  const err = await missionStart.json();
  expect(err.error).toMatch(/quiz/i);
});
