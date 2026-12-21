/**
 * Security tests for the GET /api/auth/bitlab-sso route.
 *
 * Covered scenarios:
 *   - 429 IP rate limit (30/60s window).
 *   - 400 missing / malformed / dangerous returnTo (javascript:, data:).
 *   - 400 returnTo hors allowlist BITLAB_ALLOWED_ORIGINS.
 *   - 302 to "/" with returnTo preserved when there is no session.
 *   - 302 to <returnTo>?launch_token=XXX on a valid session.
 *   - Preserves returnTo path + existing query (only adds the token).
 *
 * Mocks :
 *   - @/lib/db : user.findUnique → session fake.
 *   - @/lib/cache/redis: null, in-memory rate-limit fallback (unique IP
 *     key per test to avoid leaks between scenarios).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Direct mock of `authenticate` (more reliable than mocking Prisma, which
 * depends on the full import graph of the `session.ts` module). The other
 * exports (clientIp, rateLimit) use the real implementations.
 */
const authenticateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/bitquest/session", async () => {
  const actual = await vi.importActual<typeof import("@/lib/bitquest/session")>(
    "@/lib/bitquest/session",
  );
  return { ...actual, authenticate: authenticateMock };
});

const getRedisMock = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock("@/lib/cache/redis", () => ({ getRedis: () => getRedisMock(), isRedisStrict: () => false }));

/* ---------- Imports: AFTER the vi.mock calls ---------- */

import { GET } from "@/app/api/auth/bitlab-sso/route";

const JWT_SECRET = "dev-sso-secret-at-least-32-bytes-ok-abc";

/** Unique IP per test: the in-memory rate-limit fallback is global
 * and persists between tests. A random suffix guarantees isolation. */
let testIp = "";
function freshIp(): string {
  testIp = `10.0.0.${Math.floor(Math.random() * 250) + 1}-${Date.now()}`;
  return testIp;
}

function makeGet(url: string, ip = testIp): Request {
  return new Request(url, {
    method: "GET",
    headers: {
      "x-forwarded-for": ip,
      cookie: "", // by default, no session
    },
  });
}

function makeGetWithSession(url: string, token: string, ip = testIp): Request {
  return new Request(url, {
    method: "GET",
    headers: {
      "x-forwarded-for": ip,
      cookie: `bq_session=${encodeURIComponent(token)}`,
    },
  });
}

beforeEach(() => {
  freshIp();
  authenticateMock.mockReset();
  authenticateMock.mockResolvedValue(null);
  process.env.BITLAB_LAUNCH_SECRET = JWT_SECRET;
});

afterEach(() => {
  vi.clearAllMocks();
  delete process.env.BITLAB_ALLOWED_ORIGINS;
});

describe("GET /api/auth/bitlab-sso — validation returnTo", () => {
  it("rejette 400 si returnTo absent", async () => {
    const res = await GET(makeGet("http://localhost/api/auth/bitlab-sso"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/returnTo/i);
  });

  it("rejette 400 si returnTo malformé", async () => {
    const res = await GET(
      makeGet("http://localhost/api/auth/bitlab-sso?returnTo=not-a-url"),
    );
    expect(res.status).toBe(400);
  });

  it("rejette 400 si returnTo utilise javascript:", async () => {
    const res = await GET(
      makeGet(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent("javascript:alert(1)")}`,
      ),
    );
    expect(res.status).toBe(400);
  });

  it("rejette 400 si returnTo utilise data:", async () => {
    const res = await GET(
      makeGet(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent("data:text/html,<script>alert(1)</script>")}`,
      ),
    );
    expect(res.status).toBe(400);
  });

  it("rejette 400 si returnTo hors allowlist BITLAB_ALLOWED_ORIGINS", async () => {
    process.env.BITLAB_ALLOWED_ORIGINS = "https://bitlab.example.com";
    const res = await GET(
      makeGet(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent("https://attacker.io/steal")}`,
      ),
    );
    expect(res.status).toBe(400);
  });

  it("accepte returnTo dans l'allowlist", async () => {
    process.env.BITLAB_ALLOWED_ORIGINS = "https://bitlab.example.com";
    authenticateMock.mockResolvedValue(null); // pas de session
    const res = await GET(
      makeGet(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent("https://bitlab.example.com/")}`,
      ),
    );
    expect(res.status).toBe(302);
  });

  it("accepte toute URL http(s) si allowlist = * (dev)", async () => {
    // BITLAB_ALLOWED_ORIGINS unset: permissive "*" fallback
    authenticateMock.mockResolvedValue(null);
    const res = await GET(
      makeGet(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent("http://localhost:3001/foo")}`,
      ),
    );
    expect(res.status).toBe(302);
  });
});

describe("GET /api/auth/bitlab-sso — redirects", () => {
  const SESSION_TOKEN = "session-tok-xyz";
  const USER = {
    id: "user-123",
    pseudo: "satoshi",
    role: "APPRENTICE",
    email: "s@example.com",
    emailVerifiedAt: null,
    token: SESSION_TOKEN,
    deletedAt: null,
  };

  /**
   * Simulates an authenticated user via the direct authenticate mock.
   * We do not re-check the cookie in the mock (that is the real
   * `authenticate`'s job, tested elsewhere). Here we only control the
   * returned value.
   */
  function mockUserByToken(user: (typeof USER & { deletedAt: Date | null }) | null) {
    authenticateMock.mockImplementation(async () => {
      if (!user) return null;
      if (user.deletedAt !== null) return null;
      return user;
    });
  }

  it("sans session → redirige vers / avec returnTo préservé", async () => {
    mockUserByToken(null);
    const returnTo = "http://localhost:3001/foo";
    const res = await GET(
      makeGet(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent(returnTo)}`,
      ),
    );
    expect(res.status).toBe(302);
    const loc = res.headers.get("location");
    expect(loc).toBeTruthy();
    const url = new URL(loc!);
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("returnTo")).toBe(returnTo);
  });

  it("silent=1 sans session → redirige vers returnTo?sso_silent=none (pas de login)", async () => {
    mockUserByToken(null);
    const returnTo = "http://localhost:3001/foo";
    const res = await GET(
      makeGet(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent(returnTo)}&silent=1`,
      ),
    );
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get("location")!);
    expect(url.origin + url.pathname).toBe("http://localhost:3001/foo");
    expect(url.searchParams.get("sso_silent")).toBe("none");
    // Must NOT bounce back to the BitQuest home in silent mode.
    expect(url.pathname).not.toBe("/");
  });

  it("silent=1 avec session → même comportement (launch_token)", async () => {
    mockUserByToken(USER);
    const returnTo = "http://localhost:3001/bitlab";
    const res = await GET(
      makeGetWithSession(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent(returnTo)}&silent=1`,
        SESSION_TOKEN,
      ),
    );
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get("location")!);
    expect(url.searchParams.get("launch_token")).toBeTruthy();
    expect(url.searchParams.get("sso_silent")).toBeNull();
  });

  it("avec session → redirige vers <returnTo>?launch_token=XXX", async () => {
    mockUserByToken(USER);
    const returnTo = "http://localhost:3001/bitlab";
    const res = await GET(
      makeGetWithSession(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent(returnTo)}`,
        SESSION_TOKEN,
      ),
    );
    expect(res.status).toBe(302);
    const loc = res.headers.get("location");
    expect(loc).toBeTruthy();
    const url = new URL(loc!);
    expect(url.origin + url.pathname).toBe("http://localhost:3001/bitlab");
    const token = url.searchParams.get("launch_token");
    expect(token).toBeTruthy();
    // JWT format: 3 base64url segments separated by dots.
    expect(token!.split(".")).toHaveLength(3);
  });

  it("préserve les query params existants du returnTo", async () => {
    mockUserByToken(USER);
    const returnTo = "http://localhost:3001/bitlab?foo=bar&tab=wallet";
    const res = await GET(
      makeGetWithSession(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent(returnTo)}`,
        SESSION_TOKEN,
      ),
    );
    const url = new URL(res.headers.get("location")!);
    expect(url.searchParams.get("foo")).toBe("bar");
    expect(url.searchParams.get("tab")).toBe("wallet");
    expect(url.searchParams.get("launch_token")).toBeTruthy();
  });

  it("utilisateur soft-deleted → traité comme pas de session", async () => {
    mockUserByToken({ ...USER, deletedAt: new Date() as unknown as null });
    const returnTo = "http://localhost:3001/bitlab";
    const res = await GET(
      makeGetWithSession(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent(returnTo)}`,
        SESSION_TOKEN,
      ),
    );
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get("location")!);
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("launch_token")).toBeNull();
  });
});

describe("GET /api/auth/bitlab-sso — rate limit", () => {
  it("rejette 429 après 30 requêtes dans la fenêtre 60s", async () => {
    const ip = freshIp();
    authenticateMock.mockResolvedValue(null);
    const returnTo = "http://localhost:3001/";
    // 30 requests allowed, the 31st must get a 429.
    for (let i = 0; i < 30; i++) {
      const res = await GET(
        makeGet(
          `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent(returnTo)}`,
          ip,
        ),
      );
      // Even without a session we get a 302 (not 429 while under the limit).
      expect(res.status).toBe(302);
    }
    const blocked = await GET(
      makeGet(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent(returnTo)}`,
        ip,
      ),
    );
    expect(blocked.status).toBe(429);
  });

  it("une IP différente n'est pas bloquée par l'historique d'une autre", async () => {
    authenticateMock.mockResolvedValue(null);
    const ip1 = freshIp();
    const ip2 = freshIp();
    const returnTo = "http://localhost:3001/";
    // Saturer ip1
    for (let i = 0; i < 30; i++) {
      await GET(
        makeGet(
          `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent(returnTo)}`,
          ip1,
        ),
      );
    }
    // ip2 must always pass
    const res = await GET(
      makeGet(
        `http://localhost/api/auth/bitlab-sso?returnTo=${encodeURIComponent(returnTo)}`,
        ip2,
      ),
    );
    expect(res.status).toBe(302);
  });
});
