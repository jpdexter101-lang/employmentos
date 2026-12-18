import { createHash } from "node:crypto";
import { AiError, type AiProvider, type AiTask, type ProviderResult } from "./types.ts";

/** Stable key for a task + prompt version + input, so a recording only replays for the same question. */
export function fixtureKey(task: { name: string; promptVersion: string }, prompt: string): string {
  return createHash("sha256").update(`${task.name}\n${task.promptVersion}\n${prompt}`).digest("hex").slice(0, 16);
}

export interface Recording {
  output: unknown;
  /** Where the recording came from, shown to people so a stand-in is never mistaken for a real AI answer. */
  source: "recorded_live" | "hand_written";
}

/**
 * Replays saved answers. Used in tests (free, same result every time) and on
 * Test Grounds before an API key is set. Unknown inputs fail loudly instead
 * of making something up.
 */
export function createFixtureProvider(recordings: Map<string, Recording> = new Map()): AiProvider & {
  record(task: { name: string; promptVersion: string }, prompt: string, rec: Recording): void;
} {
  return {
    name: "fixture",
    configured: true,
    record(task, prompt, rec) {
      recordings.set(fixtureKey(task, prompt), rec);
    },
    async complete<I, O>(task: AiTask<I, O>, input: I): Promise<ProviderResult> {
      const rec = recordings.get(fixtureKey(task, task.buildPrompt(input)));
      if (!rec) throw new AiError("error", `No recorded answer for ${task.name} with this input.`, "fixture");
      return {
        output: structuredClone(rec.output),
        model: `fixture:${rec.source}`,
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}
