import { costMicroUsd } from "./models.ts";
import { AiError, type ActionStatus, type AgentActionRecord, type AiProvider, type AiTask, type Usage } from "./types.ts";

export type ActionLogger = (record: AgentActionRecord) => Promise<void>;

export type RunResult<O> =
  | { ok: true; output: O; model: string; costMicroUsd: number }
  | { ok: false; status: Exclude<ActionStatus, "ok">; message: string };

const ZERO: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * Run one task for one person. The answer is checked against the task's
 * schema again here, whatever the provider claims, and every call is logged
 * (counts and cost only) whether it worked or not.
 */
export async function runTask<I, O>(
  provider: AiProvider,
  task: AiTask<I, O>,
  input: I,
  ctx: { userId: string; log: ActionLogger; now?: () => number },
): Promise<RunResult<O>> {
  const now = ctx.now ?? Date.now;
  const started = now();
  let status: ActionStatus = "ok";
  let model = "unknown";
  let usage = ZERO;
  let result: RunResult<O>;

  try {
    const res = await provider.complete(task, input);
    model = res.model;
    usage = res.usage;
    const checked = task.schema.safeParse(res.output);
    if (checked.success) {
      result = { ok: true, output: checked.data, model, costMicroUsd: costMicroUsd(model, usage) };
    } else {
      status = "invalid_output";
      result = { ok: false, status, message: "The AI answer did not match the expected form." };
    }
  } catch (err) {
    const e = err instanceof AiError ? err : new AiError("error", "Something went wrong talking to the AI.");
    status = e.status;
    model = e.model;
    usage = e.usage;
    result = { ok: false, status: e.status, message: e.message };
  }

  await ctx.log({
    userId: ctx.userId,
    task: task.name,
    promptVersion: task.promptVersion,
    provider: provider.name,
    model,
    status,
    usage,
    costMicroUsd: costMicroUsd(model, usage),
    durationMs: Math.max(0, now() - started),
  });
  return result;
}
