# BitQuest Architecture

> System overview for contributors: stack, runtime layers, data model,
> integration loops, deployment modes and CI. For release history see
> `CHANGELOG.md`; for the security posture see `docs/SECURITY_CHECKLIST.md`.

---

## 1. Stack at a glance

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router, `output: "standalone"`) |
| Language | TypeScript (strict) |
| UI | React + Tailwind CSS + shadcn/ui primitives |
| Database | PostgreSQL via Prisma 6 |
| Cache / counters | Redis 7+ (`ioredis`), in-memory fallback |
| Auth | HttpOnly cookie session, `scrypt` password hashing, HMAC double-submit CSRF |
| Email | Transactional delivery (optional, no-op without credentials) |
| Observability | `/api/health` aggregate + Sentry (no-op without DSN) |
| i18n | French (default) + Wolof dictionaries |
| Tests | Vitest (unit, `tests/unit/`) + Playwright (E2E, `tests/e2e/`) |
| CI | GitHub Actions: lint, typecheck, i18n coverage, unit tests |

---

## 2. Repository layout

```
src/
  app/            Next.js App Router: pages + route handlers under app/api/
  components/     bitquest/ feature components + ui/ primitives
  hooks/          Shared React hooks
  lib/
    bitquest/     Domain layer: progression, quests, missions, session
    auth/         Session, CSRF, guest accounts
    bitlab/       BitLab proof-loop client (JWT challenge → proof)
    certificates/ Attestation signing + verification
    cache/        Redis client (lazy singleton)
    config/       Environment validator
    mail/         Email delivery
    lightning/    Testnet reward routing (feature-flagged)
    obs/          Health aggregation
  i18n/           fr + wo message dictionaries
prisma/           schema.prisma + versioned migrations + seed
tests/
  unit/           Vitest unit tests (mirrors src/ layout)
  e2e/            Playwright scenarios
  setup.ts        Vitest global setup
scripts/          Ops + CI helpers (env validation, backups, test users)
docs/             ARCHITECTURE, SECURITY_CHECKLIST, SENTRY_OPS
```

---

## 3. Runtime layers

### API route handlers

All mutations go through `src/app/api/**/route.ts` handlers. Every
mutating route validates a CSRF double-submit token against the HMAC
secret; coverage is enforced by a property-freeze test that walks the
route tree. Cron-style endpoints authenticate with a timing-safe
`X-Cron-Secret` header instead of a user session.

### Domain layer

`src/lib/bitquest/` owns the learning mechanics: quest state machine
(theory → quiz at ≥ 70% → practical mission → reward), XP / sats
ledger, streaks, daily challenges and the leaderboard. Rewards are
**educational points**, never on-chain transfers.

### Auth and session

Sessions are HttpOnly cookies backed by a signed token; passwords use
`scrypt`. Guest accounts are first-class (instant play, later upgrade),
email verification is tracked per user, and GDPR soft-delete wipes PII
while keeping an audit row.

### Rate limiting and anti-replay

`src/lib/cache/redis.ts` exposes a lazy Redis singleton. When Redis is
absent or unreachable, call sites fall back to in-memory behavior, so
the app never hard-fails on cache loss; `/api/health` reports the Redis
check as `degraded` instead of `down`. In production the rate limiter
and SSO/challenge anti-replay nonces run on Redis (`INCR`/`PEXPIRE`
fixed windows and single-use `SET NX` keys).

---

## 4. Data model

PostgreSQL is the only database (SQLite is fully retired). Prisma owns
the schema, versioned migrations live under `prisma/migrations/`, and
`prisma/seed.ts` is idempotent (badges, quests, academy content,
challenge window, team, partners, feature flags). Main models:

- `User` — account, role (`APPRENTICE`/`EDITOR`/`ADMIN`), XP/sats, streak, soft-delete.
- `Quest` / `QuizQuestion` — tracks, rewards, mission generator config.
- `UserQuestProgress` / `LessonProgress` / `DailyChallengeCompletion`.
- `Badge` / `UserBadge`, `WalletTransaction`, `UserEvent` (audit trail).
- `BitLabProof`, `MissionAttempt`, `LightningReward`, `Attestation`.
- Academy: `Course` / `Chapter` / `Lesson`; plus `AdminAuditLog` and
  `AIGenerationConfig` for the optional content scheduler.

---

## 5. BitLab integration loop

External missions hand off to BitLab:

1. BitQuest issues a signed JWT challenge (expiry-bounded, contains
   user, quest and required action).
2. The learner performs the action in BitLab (build a transaction,
   decode an invoice, open a channel, mine a nonce, …).
3. BitLab returns a proof; BitQuest validates it server-side
   (`src/lib/bitlab/`), then grants the quest reward. Proof kinds map
   to mission types via a single dispatcher; Lightning coverage uses
   mempool.space (mainnet) or an operator-provided LND node
   (testnet/signet/regtest).

---

## 6. Certificates

Certificate attestations are HMAC-signed payloads (v1 format) that the
learner exports and shares; anyone can verify the signature offline.
The signing secret is one of the production-only secrets enforced by
the environment validator.

---

## 7. Internationalization

French is the default locale; Wolof (`wo`) mirrors it and CI fails the
build when the Wolof dictionary misses a French key. Dictionaries are
plain JSON under `src/i18n/messages/`.

---

## 8. Deployment modes

| Mode | Compose file | Data layer |
|---|---|---|
| Dev | `docker-compose.dev.yml` | Local Postgres 16 + Redis 7 containers, hot-reload app |
| Self-hosted prod | `docker-compose.prod.yml` | Local Postgres + Redis, no host ports published, secrets via env file |
| Managed prod ("online") | `docker-compose.online.yml` | App-only container pointing at managed endpoints (pooled Postgres URL at runtime, `rediss://` for Redis); migrations run separately against the direct URL |

Production boots fail-closed: the environment validator
(`src/lib/config/env-validator.ts`) crashes startup on missing or
weak secrets, permissive CORS or an absent `REDIS_URL`.

---

## 9. Observability

`GET /api/health` aggregates DB latency, Redis latency, uptime and
version (`ok` / `degraded` / `down`) for load balancers and the admin
dashboard. Sentry initializes through `instrumentation.ts` for server
and edge runtimes and stays silent without a DSN.

---

## 10. CI pipeline

GitHub Actions runs on every push/PR to `main`/`develop`: oxlint +
eslint, `tsc --noEmit`, Wolof dictionary coverage (100% of FR keys),
and the unit test suite. E2E scenarios run via Playwright locally
(`npm run e2e:api` covers the public API flows).

---

## 11. Testing strategy

- **Unit**: Vitest, colocated by mirror layout in `tests/unit/`
  (`tests/unit/lib/<module>/<file>.test.ts` mirrors `src/lib/<module>/`).
  Pure domain functions, auth/CSRF coverage, env validator, route
  handlers with mocked Prisma.
- **E2E**: Playwright in `tests/e2e/` — auth, challenge, quest flow,
  certificates, admin security gates, health, a11y and mobile layout.
- **Property-freeze tests** guard invariants such as "every mutation
  route is CSRF-protected".
