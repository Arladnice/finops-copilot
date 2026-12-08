import { z } from "zod";

import { customerSegmentSchema } from "./analytics.contract.js";

export const toolNameSchema = z.enum(["query_revenue_metrics", "detect_anomalies", "search_runbooks", "emit_widget"]);
export type ToolName = z.infer<typeof toolNameSchema>;

export const queryRevenueMetricsInputSchema = z.object({
  periodDays: z.number().int().min(1).max(365).default(30),
  segment: customerSegmentSchema.optional(),
  groupBy: z.enum(["day", "segment", "status"]).default("day"),
});

export const detectAnomaliesInputSchema = z.object({
  lookbackDays: z.number().int().min(7).max(90).default(14),
  metric: z.enum(["failed_rate", "refund_rate", "revenue_drop"]).default("failed_rate"),
});

export const searchRunbooksInputSchema = z.object({
  query: z.string().min(2).max(200),
  limit: z.number().int().min(1).max(10).default(4),
});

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

export const tableWidgetSchema = z.object({
  kind: z.literal("table"),
  title: z.string().min(1),
  columns: z.array(z.string().min(1)),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))),
});

export const emitWidgetInputSchema = z.discriminatedUnion("kind", [chartWidgetSchema, tableWidgetSchema]);
export type AgentWidget = z.infer<typeof emitWidgetInputSchema>;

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
  }),
  z.object({
    type: z.literal("run.failed"),
    runId: z.string(),
    message: z.string(),
  }),
]);
export type AgentSseEvent = z.infer<typeof agentSseEventSchema>;
