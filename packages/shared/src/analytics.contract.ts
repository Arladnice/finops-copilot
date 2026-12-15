import { z } from "zod";

import { createPagedResponseSchema, paginationQuerySchema } from "./common.contract.js";

export const transactionStatusSchema = z.enum(["PAID", "FAILED", "REFUNDED"]);
export type TransactionStatus = z.infer<typeof transactionStatusSchema>;

export const customerSegmentSchema = z.enum(["ENTERPRISE", "SMB", "SELF_SERVE"]);
export type CustomerSegment = z.infer<typeof customerSegmentSchema>;

export const transactionDtoSchema = z.object({
  id: z.string().uuid(),
  customer_id: z.string().uuid(),
  customer_name: z.string().min(1),
  segment: customerSegmentSchema,
  amount_cents: z.number().int(),
  currency: z.string().length(3),
  status: transactionStatusSchema,
  failure_code: z.string().nullable(),
  occurred_at: z.string(),
});
export type TransactionDto = z.infer<typeof transactionDtoSchema>;

export interface TransactionModel {
  id: string;
  customerId: string;
  customerName: string;
  segment: CustomerSegment;
  amount: number;
  currency: string;
  status: TransactionStatus;
  failureCode: string | null;
  occurredAt: Date;
}

export function mapTransactionDtoToModel(dto: TransactionDto): TransactionModel {
  return {
    id: dto.id,
    customerId: dto.customer_id,
    customerName: dto.customer_name,
    segment: dto.segment,
    amount: dto.amount_cents / 100,
    currency: dto.currency,
    status: dto.status,
    failureCode: dto.failure_code,
    occurredAt: new Date(dto.occurred_at),
  };
}

export const transactionPagedResponseSchema = createPagedResponseSchema(transactionDtoSchema);
export type TransactionPagedResponse = z.infer<typeof transactionPagedResponseSchema>;

export const transactionSortBySchema = z.enum(["occurredAt", "amountCents", "status"]);
export type TransactionSortBy = z.infer<typeof transactionSortBySchema>;

export const transactionsQuerySchema = paginationQuerySchema.extend({
  sortBy: transactionSortBySchema.default("occurredAt"),
  status: transactionStatusSchema.optional(),
  segment: customerSegmentSchema.optional(),
  search: z.string().trim().max(100).optional(),
  periodDays: z.coerce.number().int().min(1).max(365).optional(),
});
export type TransactionsQuery = z.infer<typeof transactionsQuerySchema>;

export const kpiQuerySchema = z.object({
  periodDays: z.coerce.number().int().min(1).max(365).default(30),
  segment: customerSegmentSchema.optional(),
});
export type KpiQuery = z.infer<typeof kpiQuerySchema>;

export const kpiSummarySchema = z.object({
  grossVolumeCents: z.number().int(),
  netRevenueCents: z.number().int(),
  failedCount: z.number().int().nonnegative(),
  refundRatePercent: z.number().nonnegative(),
  periodDays: z.number().int().positive(),
});
export type KpiSummary = z.infer<typeof kpiSummarySchema>;

export const timeseriesPointSchema = z.object({
  date: z.string(),
  paidCents: z.number().int(),
  failedCount: z.number().int().nonnegative(),
  refundedCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
});
export type TimeseriesPoint = z.infer<typeof timeseriesPointSchema>;

export const timeseriesResponseSchema = z.object({
  periodDays: z.number().int().positive(),
  segment: customerSegmentSchema.nullable(),
  points: z.array(timeseriesPointSchema),
});
export type TimeseriesResponse = z.infer<typeof timeseriesResponseSchema>;

export const anomalyMetricSchema = z.enum(["failed_rate", "refund_rate", "revenue_drop"]);
export type AnomalyMetric = z.infer<typeof anomalyMetricSchema>;

export const anomalySeveritySchema = z.enum(["low", "medium", "high"]);
export type AnomalySeverity = z.infer<typeof anomalySeveritySchema>;

export const anomaliesQuerySchema = z.object({
  lookbackDays: z.coerce.number().int().min(7).max(90).default(14),
  metric: anomalyMetricSchema.optional(),
});
export type AnomaliesQuery = z.infer<typeof anomaliesQuerySchema>;

export const anomalyItemSchema = z.object({
  date: z.string(),
  metric: anomalyMetricSchema,
  segment: customerSegmentSchema.nullable(),
  failureCode: z.string().nullable(),
  currentValue: z.number(),
  baselineValue: z.number(),
  zScore: z.number(),
  severity: anomalySeveritySchema,
  description: z.string(),
});
export type AnomalyItem = z.infer<typeof anomalyItemSchema>;

export const anomaliesResponseSchema = z.object({
  lookbackDays: z.number().int().positive(),
  anomalies: z.array(anomalyItemSchema),
});
export type AnomaliesResponse = z.infer<typeof anomaliesResponseSchema>;

export const auditLogDtoSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  userId: z.string().uuid().nullable(),
  userEmail: z.string().nullable(),
  action: z.string(),
  metaJson: z.unknown().nullable(),
  createdAt: z.string(),
});
export type AuditLogDto = z.infer<typeof auditLogDtoSchema>;

export const auditLogPagedResponseSchema = createPagedResponseSchema(auditLogDtoSchema);
export type AuditLogPagedResponse = z.infer<typeof auditLogPagedResponseSchema>;
