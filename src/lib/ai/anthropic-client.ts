/**
 * Shared Anthropic client (lazy singleton).
 *
 * Throws a clear error when `ANTHROPIC_API_KEY` is missing instead of
 * letting the SDK return a cryptic 401 on the first call.
 */
import Anthropic from "@anthropic-ai/sdk";

let client: Anthropic | null = null;

export function getAnthropicClient(): Anthropic {
  if (client) return client;
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY manquant. Configure la variable d'environnement pour activer la génération IA.",
    );
  }
  client = new Anthropic({ apiKey });
  return client;
}

/**
 * Global kill-switch: AI generation is only active when `AI_GENERATION_ENABLED=1`.
 * Separates the product decision (feature flag) from the ops decision (actually
 * opening token payments). Same pattern as `LND_SEND_REWARDS_LIVE`.
 */
export function isAIGenerationLive(): boolean {
  return process.env.AI_GENERATION_ENABLED === "1";
}

/** Default model for content generators. */
export const DEFAULT_GENERATION_MODEL = "claude-opus-4-7" as const;
