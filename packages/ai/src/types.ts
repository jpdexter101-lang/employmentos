import type { z } from "zod";

/**
 * A model tier, mapped to a real model in config (models.ts). Tasks ask for a
 * tier, never a model id, so switching models is a one-line change.
 */
export type Tier = "small" | "standard" | "large";
export type Effort = "low" | "medium" | "high";

/**
 * One AI task. Tasks, not prompts, are the unit: each has a name, a prompt
 * version and an output schema. A prompt change means a new version.
 *
 * There is deliberately no `tools` field. No MVP task gives the model tools,
 * so text inside a resume, job post or email can never make it act. It can
 * only fill in the form (the schema), which our code checks.
 */
export interface AiTask<Input, Output> {
  name: string;
  promptVersion: string;
  tier: Tier;
  effort: Effort;
  maxTokens: number;
  /** Fixed instructions. Sent with prompt caching, so keep it free of per-request data. */
  system: string;
  schema: z.ZodType<Output>;
  /** The per-request message. Untrusted text must go through `untrusted()`. */
  buildPrompt(input: Input): string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ProviderResult {
  /** Raw structured output, not yet trusted. The runner validates it again. */
  output: unknown;
  model: string;
  usage: Usage;
}

export interface AiProvider {
  readonly name: string;
  /** False when the provider cannot run (for example, no API key set). */
  readonly configured: boolean;
  complete<I, O>(task: AiTask<I, O>, input: I): Promise<ProviderResult>;
}

export type ActionStatus = "ok" | "refused" | "invalid_output" | "truncated" | "error";

/**
 * What gets logged for every AI call. Counts and cost only, never the
 * prompt or the answer: those can hold a person's whole work history.
 */
export interface AgentActionRecord {
  userId: string;
  task: string;
  promptVersion: string;
  provider: string;
  model: string;
  status: ActionStatus;
  usage: Usage;
  costMicroUsd: number;
  durationMs: number;
}

/** Errors from a provider that the runner turns into a logged status. */
export class AiError extends Error {
  constructor(
    readonly status: Exclude<ActionStatus, "ok">,
    message: string,
    readonly model = "unknown",
    readonly usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  ) {
    super(message);
  }
}
