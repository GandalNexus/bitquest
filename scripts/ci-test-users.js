/**
 * Idempotent script used by CI to create the test accounts
 * (editor-test, learner-test) after the seed. No interactive
 * equivalent in the main seed: these accounts are specific to E2E tests.
 *
 * NB: .js file deliberately in CommonJS to run with `node`
 * without an intermediate build.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
const { PrismaClient } = require("@prisma/client");
const crypto = require("crypto");

const db = new PrismaClient();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

async function upsertTestUser({ email, pseudo, role, password }) {
  const passwordHash = hashPassword(password);
  const token = crypto.randomBytes(24).toString("hex");
  await db.user.upsert({
    where: { email },
    update: { role, passwordHash, token },
    create: {
      pseudo,
      email,
      passwordHash,
      role,
      token,
      lastActiveDate: new Date().toISOString().slice(0, 10),
    },
  });
  console.log(`✓ ${pseudo} (${role})`);
}

(async () => {
  await upsertTestUser({
    email: "admin@bitquest.local",
    pseudo: "admin-test",
    role: "ADMIN",
    password: "Admin2026!",
  });
  await upsertTestUser({
    email: "editor@bitquest.local",
    pseudo: "editor-test",
    role: "EDITOR",
    password: "Editor2026!",
  });
  await upsertTestUser({
    email: "learner@bitquest.local",
    pseudo: "learner-test",
    role: "APPRENTICE",
    password: "Learner2026!",
  });
  await db.$disconnect();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
