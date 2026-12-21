# BitQuest online deployment: Neon (Postgres) + Upstash (Redis)

**Date**: 2026-12-22
**Status**: Active runbook for the "online" deployment mode, alongside
`docs/POSTGRES_PROD.md` (self-hosted Postgres + Redis via
`docker-compose.prod.yml`).

---

## 1. Context

BitQuest historically runs its data layer locally:

- `docker-compose.prod.yml` spins up a `postgres:16-alpine` container and a
  `redis:7-alpine` container next to the app container.
- The app connects through the internal Docker network
  (`DATABASE_URL=postgresql://...@postgres:5432/...`,
  `REDIS_URL=redis://...@redis:6379`).

The online mode replaces both containers with managed services:

| Component | Before (local)            | After (online)                        |
|-----------|---------------------------|---------------------------------------|
| Postgres  | `postgres:16-alpine` container | **Neon** (serverless Postgres, AWS us-east-1) |
| Redis     | `redis:7-alpine` container | **Upstash** (TLS-only Redis, `rediss://`) |
| Compose   | `docker-compose.prod.yml` | `docker-compose.online.yml`           |

The application code requires **no change**: `DATABASE_URL` and `REDIS_URL`
are already read from the environment (`src/lib/db.ts`,
`src/lib/cache/redis.ts`), and ioredis transparently supports `rediss://`
TLS URLs. Only the deployment plumbing changes.

---

## 2. Neon: two URLs, two roles

Neon exposes every compute endpoint twice:

- **Direct (unpooled)** — `ep-xxx.region.aws.neon.tech`: real Postgres
  connection. Used by **migrations and seed** (`prisma migrate deploy`,
  `prisma db push`, `prisma/seed.ts`).
- **Pooled** — `ep-xxx-pooler.region.aws.neon.tech`: same endpoint behind
  PgBouncer in transaction mode. Used by the **app at runtime**.

Prisma behind PgBouncer transaction mode **must** declare `pgbouncer=true`
on the connection string (it disables prepared statements, which PgBouncer
cannot map across server connections):

```
DATABASE_URL="postgresql://<user>:<password>@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require&channel_binding=require&pgbouncer=true"
DIRECT_DATABASE_URL="postgresql://<user>:<password>@ep-xxx.region.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
```

Why `DIRECT_DATABASE_URL` is not wired into `prisma/schema.prisma`
(`directUrl = env(...)`) on purpose: `npx prisma generate` runs in CI and at
`npm ci` time **without** any database configured; a mandatory `directUrl`
would break every one of those contexts. Keeping the split at the
environment level (runtime URL vs. migration URL) preserves CI as-is.

The production stack keeps `REDIS_REQUIRED=1`: in online mode the app
**fail-closes** on protected routes (anti-replay nonces, rate limiting) if
Redis is unreachable — same posture as the classic stack.

---

## 3. Env file

Fill `.env.prod` (from `.env.prod.example`), the online section:

```
DATABASE_URL="postgresql://...@ep-xxx-pooler...neon.tech/neondb?sslmode=require&channel_binding=require&pgbouncer=true"
DIRECT_DATABASE_URL="postgresql://...@ep-xxx...neon.tech/neondb?sslmode=require&channel_binding=require"
REDIS_URL="rediss://default:<password>@<host>.upstash.io:6379"

CSRF_SECRET=<openssl rand -hex 32>
BITLAB_JWT_SECRET=<openssl rand -hex 32>
BITLAB_LAUNCH_SECRET=<openssl rand -hex 32>
BITLAB_SIGN_SECRET=<openssl rand -hex 32>
CERTIFICATE_SIGN_SECRET=<openssl rand -hex 32>

BITLAB_ALLOWED_ORIGINS=https://www.bitlab.gandalnexus.xyz
NEXT_PUBLIC_BITLAB_URL=https://www.bitlab.gandalnexus.xyz
NEXT_PUBLIC_BITQUEST_HOST=https://www.bitquest.gandalnexus.xyz
```

Rules enforced at boot by the env validator (`src/lib/config/env-validator.ts`):

- the 5 secrets must be ≥ 32 chars, pairwise distinct, not placeholders;
- `REDIS_URL` must start with `redis://` or `rediss://` — use `rediss://`
  with Upstash;
- `BITLAB_ALLOWED_ORIGINS` must be exact https origins, no wildcard;
- `REDIS_REQUIRED=0` is forbidden in production.

Sanity check without starting the stack:

```bash
NODE_ENV=production \
DATABASE_URL="..." REDIS_URL="rediss://..." \
CSRF_SECRET=... BITLAB_JWT_SECRET=... BITLAB_LAUNCH_SECRET=... \
BITLAB_SIGN_SECRET=... CERTIFICATE_SIGN_SECRET=... \
BITLAB_ALLOWED_ORIGINS=... NEXT_PUBLIC_BITLAB_URL=... NEXT_PUBLIC_BITQUEST_HOST=... \
npm run validate:env
```

---

## 4. Schema, migrations, seed

Run from a clone of the repo (workstation or CI job with Node 20+), never
from the runtime container (the standalone image ships no Prisma CLI):

```bash
npm ci

# Apply the versioned migrations to Neon — DIRECT URL only:
DATABASE_URL="$DIRECT_DATABASE_URL" npx prisma migrate deploy

# Seed the platform content (badges, quests, academy, challenges):
DATABASE_URL="$DIRECT_DATABASE_URL" npx tsx prisma/seed.ts
```

`prisma migrate deploy` is idempotent: it applies only pending migrations.
Current baseline: 4 migrations (`init`, `add_bitlab_proof`,
`add_quest_mission_kind`, `add_email_verification`).

---

## 5. Bringing existing local data over

Two situations:

1. **Fresh environment** (fork test, staging): just migrations + seed.
2. **Carry over production data from the local container**:
   `pg_dump --format=custom` from the old container, `pg_restore` to Neon —
   direct URL only (the pooler is not a safe restore target):

   ```bash
   # Dump from the local stack (data in container `bitquest-db`):
   docker exec bitquest-db pg_dump --format=custom --no-owner --no-acl \
     -U bitquest bitquest > bitquest-$(date -u +%Y%m%d).dump

   # Restore into Neon:
   pg_restore --no-owner --no-acl --dbname "$DIRECT_DATABASE_URL" \
     bitquest-YYYYMMDD.dump
   ```

   The Neon role owning the database is a member of the `owner` role, so
   `--no-owner --no-acl` keeps the restore clean. Run migrations
   afterwards to reconcile the `prisma_migrations` table, then re-seed
   (upsert-based, non-destructive).

---

## 6. Deploy the app container

```bash
docker compose --env-file .env.prod -f docker-compose.online.yml up -d
```

The stack contains the `app` service only: no local Postgres/Redis to back
up, no data volumes. Reverse proxy (Caddy/Nginx/Traefik) in front of
`127.0.0.1:3000` as usual — keep terminating TLS at the proxy and rely on
it to overwrite `X-Forwarded-For` (see BQ-04 in the security audit).

Upgrade flow: bump `BITQUEST_IMAGE` in `.env.prod`, `docker compose ... up -d`
(recreates the container), migrations stay a separate out-of-band step.

---

## 7. Post-deployment verification

| Check | Command | Expected |
|---|---|---|
| Container healthy | `docker compose -f docker-compose.online.yml ps` | `bitquest-app  Up (healthy)` |
| Aggregated health | `curl -s http://127.0.0.1:3000/api/health` | `status:"ok"` (or `degraded` if Neon latency > 500 ms), `db.status:"ok"`, `redis.status:"ok"` |
| Redis TLS connected | app logs: `docker logs bitquest-app 2>&1 | grep "redis connected"` | one `redis connected` line (URL masked) |
| Env validator | `docker logs bitquest-app 2>&1 | grep "env validator"` | `aucune anomalie détectée` |
| Migrations applied | `DATABASE_URL="$DIRECT_DATABASE_URL" npx prisma migrate status` | `Database schema is up to date` |

Notes on the health endpoint (`src/lib/health.ts`): `degraded` with
`db.status:"ok"` simply means the Neon round-trip exceeds the 500 ms
threshold configured in `HEALTH_DEGRADED_MS` — normal when the app region
is far from AWS `us-east-1`, and a signal to pick a closer Neon region
later.

---

## 8. Security notes specific to the online mode

- **TLS everywhere**: Neon URL carries `sslmode=require` (keep it);
  Upstash is `rediss://` (TLS-only). Never downgrade either.
- **Secrets stay out of git**: `.env*` is gitignored (only `.env.example`
  and `.env.prod.example` are whitelisted). The Neon/Upstash credentials
  live in `.env.prod` on the server, and in the deploy platform's secret
  store when applicable.
- **Least privilege**: Neon role used by the app is the project owner
  role; if a dedicated role is desired later, follow
  `docs/POSTGRES_PROD_HARDENING.md` §3 and restrict with
  `GRANT`/`REVOKE` after migration.
- **Fail-closed Redis kept** (`REDIS_REQUIRED=1`): same strictness as the
  self-hosted mode; the in-memory fallback remains dev-only.
- **Connection discipline**: the pooler URL (`pgbouncer=true`) keeps
  server-side connections low; do not point migrations at the pooler.

---

## 9. Rollback

The two modes are independent: keep `docker-compose.prod.yml` and its
volumes intact while validating the online stack. Rollback = stop the
online stack, start the classic one (`docker compose --env-file .env.prod
-f docker-compose.prod.yml up -d`). Data written to Neon during the online
window does not flow back automatically — plan a `pg_dump` from Neon →
`pg_restore` into the local container if meaningful traffic happened.
