import { z } from "zod";

import { createPagedResponseSchema } from "./common.contract.js";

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

export const kpiSummarySchema = z.object({
  grossVolumeCents: z.number().int(),
  netRevenueCents: z.number().int(),
  failedCount: z.number().int().nonnegative(),
  refundRatePercent: z.number().nonnegative(),
  periodDays: z.number().int().positive(),
});
export type KpiSummary = z.infer<typeof kpiSummarySchema>;
