import { db } from "@/lib/db";
import { authenticate, buildClearSessionCookie } from "@/lib/bitquest/session";
import { buildClearCsrfCookie } from "@/lib/auth/csrf";
import crypto from "crypto";

export async function POST(req: Request) {
  const user = await authenticate(req);
  if (user) {
    await db.user.update({
      where: { id: user.id },
      data: { token: crypto.randomBytes(24).toString("hex") },
    });
  }
  const headers = new Headers({ "Content-Type": "application/json" });
  headers.append("Set-Cookie", buildClearSessionCookie());
  headers.append("Set-Cookie", buildClearCsrfCookie());
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
