# Contributing to BitQuest

Thank you for your interest in contributing to BitQuest!

## Code of Conduct

By participating in this project, you agree to abide by our code of conduct. Be
respectful, inclusive, and constructive in all your interactions.

## How to Contribute

### Report Bugs

If you find a bug:

1. First check that the bug hasn't already been reported in
   [Issues](https://github.com/your-username/bitquest/issues)
2. Open a new issue with the "Bug Report" template
3. Include:
   - A clear description of the problem
   - Steps to reproduce
   - Expected vs actual behavior
   - Your environment (OS, Node version, etc.)
   - Screenshots if relevant

### Propose Features

To propose a new feature:

1. Open an issue with the "Feature Request" template
2. Clearly describe the feature and its usefulness
3. Explain how it fits into the project vision
4. Wait for feedback before starting development

### Submit Pull Requests

1. **Fork** the repository
2. **Create a branch** from `main`:
   ```bash
   git checkout -b feature/my-feature
   ```
3. **Make your changes** following code conventions
4. **Commit** with clear messages:
   ```bash
   git commit -m "feat: add notification system"
   ```
5. **Push** to your fork:
   ```bash
   git push origin feature/my-feature
   ```
6. **Open a Pull Request** to the `main` branch

### Commit Conventions

We use [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:` New feature
- `fix:` Bug fix
- `docs:` Documentation
- `style:` Formatting, missing semicolons, etc.
- `refactor:` Code refactoring
- `test:` Adding tests
- `chore:` Maintenance, dependencies, etc.

Examples:

```
feat: add badge system
fix: correct XP calculation
docs: update README
```

## Code Standards

### TypeScript

- Use strict TypeScript
- Type all functions and variables
- Avoid `any`, prefer `unknown` if necessary
- Use interfaces for complex objects

### React

- Use functional components with hooks
- Prefer Server Components when possible
- Use `'use client'` only when necessary
- Name components in PascalCase

### Style

- Use Tailwind CSS for styling
- Follow existing naming conventions
- Keep components small and reusable
- Comment complex code

### Database

- Use **Prisma** ORM for all queries (schema in `prisma/schema.prisma`).
- Create migrations additively (no DROP / no rename) for backward compat.
- All existing migrations ship with CI, see `prisma/migrations/`.
- Index composites on hot paths (cf. LOT 39, 41).

## Project Structure (actuel)

```
bitquest/
├── src/app/             # Next.js 16 pages + API routes
│   ├── (admin)/         # Admin + Studio route groups
│   ├── (app)/           # Learner pages (AppShell layout)
│   ├── api/             # API handlers (REST-ish)
│   └── academy/         # Public academy catalogue
├── src/components/       # Reusable components (shadcn-like)
├── src/lib/              # Business logic, helpers, BitLab protocol
├── prisma/              # Schema + migrations + seed.ts
├── tests/e2e/           # Playwright scenarios
├── scripts/             # Bash helpers (setup-dev, smoke, backup-postgres…)
└── docs/                # 6 public deliverables (see below)
```

## Development Setup

**Fast path** (recommended, Docker):

```bash
git clone <repo>
cd bitquest
./scripts/setup-dev.sh         # 6 idempotent steps, ~2 min
# Optional variables: SKIP_SEED=1, BASE=<url>
```

The script:
1. Checks Docker + compose v2.
2. Starts `docker-compose.dev.yml` (postgres + redis + Next.js app).
3. Waits for postgres to be healthy (polling up to 60s).
4. Applies the Prisma migrations.
5. Idempotent seed (users, quests, academy, ChapterQuest, flags).
6. Smoke tests the routes (22 public routes).

## Testing

```bash
# Unit (vitest): 898 tests
docker exec bitquest-dev npx vitest run

# Typecheck
docker exec bitquest-dev npx tsc --noEmit

# Lint
docker exec bitquest-dev npx eslint src/

# E2E Playwright (API-level, 23 scenarios)
docker exec bitquest-dev npx playwright test tests/e2e/

# Smoke HTTP (22 routes)
./scripts/smoke-routes.sh
```

Before submitting a PR, **all four must pass** (vitest + tsc + eslint +
smoke). Adding a new mutation route **without CSRF** will be caught by
the property-freeze test (`src/lib/auth/csrf-coverage.test.ts`).

## Reference documents

- `docs/BITQUEST_ARCHITECTURE.md`, target architecture.
- `docs/BITQUEST_ROADMAP.md`, phase-by-phase development plan.
- `docs/CERTIFICATES_V1.md`, Certificate v1 HMAC spec.
- `docs/POSTGRES_PROD.md` + `docs/POSTGRES_PROD_HARDENING.md`, production Postgres.
- `docs/NEON_ONLINE_DEPLOYMENT.md`, managed Postgres (Neon) + Redis (Upstash) deployment.
- `docs/OPS_RUNBOOK.md`, production operations.

## License

By contributing to BitQuest, you agree that your contributions will be licensed
under AGPL-3.0.

---

Thank you for helping make Bitcoin education accessible to everyone! ⚡
