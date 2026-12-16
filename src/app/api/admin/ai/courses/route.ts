/**
 * GET /api/admin/ai/courses: lightweight course list for the AI picker.
 * Returns slug + title + chapters count. Role EDITOR+.
 */
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth/roles";

export async function GET(req: Request) {
  // GET read-only, no CSRF (idempotent operation).
  const guard = await requireRole(req, "EDITOR");
  if (!guard.ok) return guard.response;

  const courses = await db.course.findMany({
    orderBy: [{ order: "asc" }, { title: "asc" }],
    select: {
      slug: true,
      title: true,
      subtitle: true,
      publishedAt: true,
      _count: { select: { chapters: true } },
      chapters: {
        orderBy: { order: "asc" },
        select: { slug: true, title: true },
      },
    },
  });

  return Response.json({
    courses: courses.map((c) => ({
      slug: c.slug,
      title: c.title,
      subtitle: c.subtitle,
      published: c.publishedAt !== null,
      chaptersCount: c._count.chapters,
      chapters: c.chapters,
    })),
  });
}
