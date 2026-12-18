import type { Tier, Usage } from "./types.ts";

/**
 * Which model each tier uses. Defaults follow the approved proposal (section 10
 * and 13): Haiku for small jobs, Sonnet for most, Opus kept for the hardest.
 * Override per tier with EOS_MODEL_SMALL, EOS_MODEL_STANDARD, EOS_MODEL_LARGE.
 */
export const DEFAULT_MODELS: Record<Tier, string> = {
  small: "claude-haiku-5-5",
  standard: "claude-sonnet-5-5",
  large: "claude-opus-5-5",
};

export function modelForTier(tier: Tier, env: Record<string, string | undefined> = process.env): string {
  const override = env[`EOS_MODEL_${tier.toUpperCase()}`]?.trim();
  return override || DEFAULT_MODELS[tier];
}

/**
 * US dollars per million tokens, from Anthropic's pricing page
 * (https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-08).
 * Cache writes (5 minute) cost 1.25x input. Haiku 5.5 prices are for prompts
 * up to 100k tokens; resumes are far below that.
 */
export const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};

/** Cost in millionths of a dollar (integer), or 0 for an unknown model or a fixture. */
export function costMicroUsd(model: string, usage: Usage): number {
  const p = PRICES[model];
  if (!p) return 0;
  // Price per million tokens equals micro-dollars per token.
  const micro =
    usage.inputTokens * p.input +
    usage.outputTokens * p.output +
    usage.cacheReadTokens * p.cacheRead +
    usage.cacheWriteTokens * p.input * 1.25;
  return Math.round(micro);
}
