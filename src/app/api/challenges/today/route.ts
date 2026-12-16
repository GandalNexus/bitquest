import { db } from "@/lib/db";
import { SESSION_COOKIE, parseCookieHeader } from "@/lib/bitquest/session";
import { getTodayChallenge } from "@/lib/bitquest/challenges";

/** GET /api/challenges/today: daily challenge (optional auth). */
export async function GET(req: Request) {
  // Best-effort auth: accept cookie OR legacy header, never unauthorized.
  let userId: string | null = null;
  const cookieToken = parseCookieHeader(req.headers.get("cookie"))[SESSION_COOKIE];
  if (cookieToken) {
    const user = await db.user.findUnique({ where: { token: cookieToken } });
    if (user) userId = user.id;
  } else {
    const hUser = req.headers.get("x-gn-user-id");
    const hToken = req.headers.get("x-gn-token");
    if (hUser && hToken) {
      const user = await db.user.findUnique({ where: { id: hUser } });
      if (user && user.token === hToken) userId = user.id;
    }
  }
  const challenge = await getTodayChallenge(userId);
  return Response.json({ challenge });
}
