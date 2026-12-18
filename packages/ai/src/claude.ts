import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { modelForTier } from "./models.ts";
import { UNTRUSTED_RULE } from "./untrusted.ts";
import { AiError, type AiProvider, type AiTask, type ProviderResult, type Usage } from "./types.ts";

/** The one SDK call this provider makes. Tests pass a stand-in with the same shape. */
export interface ParseClient {
  messages: { parse: Anthropic["messages"]["parse"] };
}

export interface ClaudeProviderOptions {
  /** Defaults to a real SDK client, which reads ANTHROPIC_API_KEY from the environment. */
  client?: ParseClient;
  env?: Record<string, string | undefined>;
}

/**
 * Claude, through the official SDK. Every call:
 * - sends no tools (see AiTask),
 * - asks for structured output matching the task's schema,
 * - caches the fixed instructions,
 * - sets effort explicitly, because model defaults differ.
 */
export function createClaudeProvider(opts: ClaudeProviderOptions = {}): AiProvider {
  const env = opts.env ?? process.env;
  const configured = Boolean(opts.client) || Boolean(env.ANTHROPIC_API_KEY?.trim());
  let client = opts.client;

  return {
    name: "claude",
    configured,
    async complete<I, O>(task: AiTask<I, O>, input: I): Promise<ProviderResult> {
      if (!configured) {
        throw new AiError("error", "AI is not connected. Set ANTHROPIC_API_KEY on the server to turn it on.");
      }
      client ??= new Anthropic();
      const model = modelForTier(task.tier, env);
      let res;
      try {
        res = await client.messages.parse({
          model,
          max_tokens: task.maxTokens,
          system: [{ type: "text", text: `${task.system}\n\n${UNTRUSTED_RULE}`, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: task.buildPrompt(input) }],
          output_config: { format: zodOutputFormat(task.schema), effort: task.effort },
        });
      } catch (err) {
        if (err instanceof Anthropic.RateLimitError) throw new AiError("error", "The AI service is busy. Try again in a minute.", model);
        if (err instanceof Anthropic.AuthenticationError) throw new AiError("error", "The AI service rejected the server's API key.", model);
        if (err instanceof Anthropic.APIError) throw new AiError("error", `The AI service returned an error (${String(err.status)}).`, model);
        throw new AiError("error", "Could not reach the AI service.", model);
      }

      const usage: Usage = {
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
        cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0,
      };
      if (res.stop_reason === "refusal") throw new AiError("refused", "The AI declined this request.", res.model, usage);
      if (res.stop_reason === "max_tokens") throw new AiError("truncated", "The AI answer was cut off before it finished.", res.model, usage);
      if (res.parsed_output == null) throw new AiError("invalid_output", "The AI answer did not match the expected form.", res.model, usage);
      return { output: res.parsed_output, model: res.model, usage };
    },
  };
}
