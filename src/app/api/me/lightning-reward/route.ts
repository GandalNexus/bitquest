import { z } from "zod";
import { requireRoleAndCsrf } from "@/lib/auth/guard";
import { parseJsonBody } from "@/lib/validation/schemas";
import { sendReward } from "@/lib/lightning/rewards";
import { isFeatureEnabled } from "@/lib/feature-flag";

const bodySchema = z.object({
  invoiceBolt11: z
    .string()
    .trim()
    .min(50, "Invoice trop courte.")
    .max(2048, "Invoice trop longue.")
    .regex(/^ln[a-z0-9]+$/i, "Format d'invoice BOLT11 invalide."),
});

export async function POST(req: Request) {
  const guard = await requireRoleAndCsrf(req, "APPRENTICE");
  if (!guard.ok) return guard.response;

  const parsed = await parseJsonBody(req, bodySchema);
  if (!parsed.ok) return parsed.response;

  // generic error returned by sendReward).
  const flagOn = await isFeatureEnabled("lightning.rewards", guard.user.id);
  if (!flagOn) {
    return Response.json(
      {
        error:
          "Les récompenses Lightning ne sont pas encore activées pour ton compte. Reviens quand le programme sera ouvert.",
      },
      { status: 403 },
    );
  }

  const result = await sendReward({
    userId: guard.user.id,
    invoiceBolt11: parsed.data.invoiceBolt11,
    context: { source: "self_redeem" },
  });

  const httpStatus = result.status === "PAID" ? 200 : 400;
  return Response.json(
    {
      status: result.status,
      rewardId: result.rewardId,
      amountMsat: result.amountMsat,
      feeMsat: result.feeMsat,
      preimageHex: result.preimageHex,
      failureReason: result.failureReason,
    },
    { status: httpStatus },
  );
}
