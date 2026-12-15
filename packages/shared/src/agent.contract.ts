import { z } from "zod";

import { customerSegmentSchema } from "./analytics.contract.js";
import { createPagedResponseSchema } from "./common.contract.js";

export const toolNameSchema = z.enum(["query_revenue_metrics", "detect_anomalies", "search_runbooks", "emit_widget"]);
export type ToolName = z.infer<typeof toolNameSchema>;

export const queryRevenueMetricsInputSchema = z.object({
  periodDays: z.number().int().min(1).max(365).default(30),
  segment: customerSegmentSchema.optional(),
  groupBy: z.enum(["day", "segment", "status"]).default("day"),
});
export type QueryRevenueMetricsInput = z.infer<typeof queryRevenueMetricsInputSchema>;

export const detectAnomaliesInputSchema = z.object({
  lookbackDays: z.number().int().min(7).max(90).default(14),
  metric: z.enum(["failed_rate", "refund_rate", "revenue_drop"]).default("failed_rate"),
});
export type DetectAnomaliesInput = z.infer<typeof detectAnomaliesInputSchema>;

export const searchRunbooksInputSchema = z.object({
  query: z.string().min(2).max(200),
  limit: z.number().int().min(1).max(10).default(4),
});
export type SearchRunbooksInput = z.infer<typeof searchRunbooksInputSchema>;

export const chartWidgetSchema = z.object({
  kind: z.literal("chart"),
  title: z.string().min(1),
  chartType: z.enum(["line", "bar"]),
  series: z.array(
    z.object({
      label: z.string().min(1),
      value: z.number(),
    }),
  ),
});
export type ChartWidget = z.infer<typeof chartWidgetSchema>;

export const tableWidgetSchema = z.object({
  kind: z.literal("table"),
  title: z.string().min(1),
  columns: z.array(z.string().min(1)),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))),
});
export type TableWidget = z.infer<typeof tableWidgetSchema>;

export const emitWidgetInputSchema = z.discriminatedUnion("kind", [chartWidgetSchema, tableWidgetSchema]);
export type AgentWidget = z.infer<typeof emitWidgetInputSchema>;

export const agentRunStatusSchema = z.enum(["QUEUED", "RUNNING", "COMPLETED", "CANCELLED", "FAILED"]);
export type AgentRunStatus = z.infer<typeof agentRunStatusSchema>;

export const createAgentRunRequestSchema = z.object({
  prompt: z.string().trim().min(3).max(2000),
});
export type CreateAgentRunRequest = z.infer<typeof createAgentRunRequestSchema>;

export const agentStepDtoSchema = z.object({
  id: z.string().uuid(),
  stepIndex: z.number().int().nonnegative(),
  toolName: z.string().nullable(),
  inputJson: z.unknown().nullable(),
  outputJson: z.unknown().nullable(),
  durationMs: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type AgentStepDto = z.infer<typeof agentStepDtoSchema>;

export const agentRunDtoSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  userId: z.string().uuid(),
  prompt: z.string(),
  status: agentRunStatusSchema,
  totalTokens: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  summary: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  steps: z.array(agentStepDtoSchema).optional(),
});
export type AgentRunDto = z.infer<typeof agentRunDtoSchema>;

export const createAgentRunResponseSchema = z.object({
  run: agentRunDtoSchema,
  remainingDailyQuota: z.number().int().nonnegative(),
});
export type CreateAgentRunResponse = z.infer<typeof createAgentRunResponseSchema>;

export const agentRunPagedResponseSchema = createPagedResponseSchema(agentRunDtoSchema);
export type AgentRunPagedResponse = z.infer<typeof agentRunPagedResponseSchema>;

export const agentSseEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("step.started"),
    runId: z.string(),
    stepIndex: z.number().int().nonnegative(),
    title: z.string(),
  }),
  z.object({
    type: z.literal("tool.called"),
    runId: z.string(),
    tool: toolNameSchema,
    args: z.record(z.string(), z.unknown()),
  }),
  z.object({
    type: z.literal("tool.finished"),
    runId: z.string(),
    tool: toolNameSchema,
    durationMs: z.number().nonnegative(),
  }),
  z.object({
    type: z.literal("message.delta"),
    runId: z.string(),
    delta: z.string(),
  }),
  z.object({
    type: z.literal("artifact.created"),
    runId: z.string(),
    widget: emitWidgetInputSchema,
  }),
  z.object({
    type: z.literal("run.completed"),
    runId: z.string(),
    totalTokens: z.number().int().nonnegative(),
    durationMs: z.number().nonnegative(),
    fallbackUsed: z.boolean().optional(),
    providerModel: z.string().optional(),
  }),
  z.object({
    type: z.literal("run.cancelled"),
    runId: z.string(),
    reason: z.string(),
  }),
  z.object({
    type: z.literal("run.failed"),
    runId: z.string(),
    message: z.string(),
  }),
]);
export type AgentSseEvent = z.infer<typeof agentSseEventSchema>;
