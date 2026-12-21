import { getHealthStatus } from "@/lib/health";

export const dynamic = "force-dynamic";

export async function GET() {
  const report = await getHealthStatus();
  const httpStatus = report.status === "down" ? 503 : 200;
  return Response.json(report, { status: httpStatus });
}
