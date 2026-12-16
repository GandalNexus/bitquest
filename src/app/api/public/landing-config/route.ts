import { db } from "@/lib/db";

// Next 16 revalidates the route every 60s (aligned with the CDN cache
// announced via `cache-control`). Otherwise the route handler would be
// built statically and admin changes would never show.
export const revalidate = 60;

const SINGLETON_ID = "singleton";

const DEFAULT_URLS = {
  bitquestUrl: "https://www.bitquest.gandalnexus.xyz",
  bitlabUrl: "https://www.bitlab.gandalnexus.xyz",
  landingUrl: "https://www.gandalnexus.xyz",
  githubOrgUrl: "https://github.com/GandalNexus",
  verifyUrl: "https://www.bitquest.gandalnexus.xyz/verify",
};

const PUBLIC_CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-max-age": "3600",
  // Short CDN cache to avoid hitting the DB on every visit.
  // 60s is the compromise: admin changes show up quickly,
  // while repeated visits do not touch the DB.
  "cache-control": "public, max-age=60, s-maxage=60",
} as const;

/**
 * GET /api/public/landing-config: consumed by the static landing (repo
 * `landing/`) to fetch the redirect URLs + team members
 * + sponsors/partners configured on the admin side.
 *
 * Deliberately public, no auth, CORS *. Zero sensitive data: everything
 * returned is already publicly exposed on `/gandalnexus`.
 *
 * If the DB is down, we return a minimal payload with just the URL
 * defaults, so the static landing never breaks: it also carries
 * its own HTML defaults (double safety net).
 */
export async function GET() {
  try {
    const [row, teamRows, partnerRows] = await Promise.all([
      db.landingConfig.findUnique({ where: { id: SINGLETON_ID } }),
      db.teamMember.findMany({
        where: { publishedAt: { not: null } },
        orderBy: [{ order: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          name: true,
          role: true,
          contribution: true,
          initials: true,
          avatarUrl: true,
        },
        take: 20,
      }),
      db.partner.findMany({
        where: { publishedAt: { not: null } },
        orderBy: [{ order: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          name: true,
          tier: true,
          description: true,
          websiteUrl: true,
          logoUrl: true,
          initials: true,
        },
        take: 30,
      }),
    ]);

    const payload = {
      ...(row
        ? {
            bitquestUrl: row.bitquestUrl,
            bitlabUrl: row.bitlabUrl,
            landingUrl: row.landingUrl,
            githubOrgUrl: row.githubOrgUrl,
            verifyUrl: row.verifyUrl,
            contactEmail: row.contactEmail,
            twitterUrl: row.twitterUrl,
            nostrPubkey: row.nostrPubkey,
            docsUrl: row.docsUrl,
          }
        : {
            ...DEFAULT_URLS,
            contactEmail: null,
            twitterUrl: null,
            nostrPubkey: null,
            docsUrl: null,
          }),
      team: teamRows,
      partners: partnerRows,
    };

    return Response.json(payload, { headers: PUBLIC_CORS_HEADERS });
  } catch {
    // DB unreachable: minimal payload, the landing has its own defaults.
    return Response.json(
      {
        ...DEFAULT_URLS,
        contactEmail: null,
        twitterUrl: null,
        nostrPubkey: null,
        docsUrl: null,
        team: [],
        partners: [],
      },
      { headers: PUBLIC_CORS_HEADERS },
    );
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS });
}
