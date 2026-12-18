import { desc } from "drizzle-orm";
import { withUser, type DatabaseHandle } from "./client.ts";
import { agentActions, type AGENT_ACTION_STATUSES } from "./schema.ts";

export interface AgentActionInput {
  userId: string;
  task: string;
  promptVersion: string;
  provider: string;
  model: string;
  status: (typeof AGENT_ACTION_STATUSES)[number];
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
  costMicroUsd: number;
  durationMs: number;
}

/** Writes one AI call to the log, as the person it was for (row-level security applies). */
export function createAgentActionLogger(db: DatabaseHandle) {
  return async (r: AgentActionInput): Promise<void> => {
    await withUser(db, r.userId, (tx) =>
      tx.insert(agentActions).values({
        userId: r.userId,
        task: r.task,
        promptVersion: r.promptVersion,
        provider: r.provider,
        model: r.model,
        status: r.status,
        inputTokens: r.usage.inputTokens,
        outputTokens: r.usage.outputTokens,
        cacheReadTokens: r.usage.cacheReadTokens,
        cacheWriteTokens: r.usage.cacheWriteTokens,
        costMicroUsd: r.costMicroUsd,
        durationMs: Math.round(r.durationMs),
      }),
    );
  };
}

export async function listAgentActions(db: DatabaseHandle, userId: string, limit = 50) {
  return withUser(db, userId, (tx) =>
    tx.select().from(agentActions).orderBy(desc(agentActions.createdAt)).limit(limit),
  );
}
