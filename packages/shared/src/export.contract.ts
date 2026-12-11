import { z } from "zod";

import { customerSegmentSchema, transactionStatusSchema } from "./analytics.contract.js";

export const createExportRequestSchema = z.object({
  periodDays: z.coerce.number().int().min(1).max(365).optional(),
  segment: customerSegmentSchema.optional(),
  status: transactionStatusSchema.optional(),
  search: z.string().trim().max(100).optional(),
});
export type CreateExportRequest = z.infer<typeof createExportRequestSchema>;

export const exportJobStatusSchema = z.enum(["queued", "active", "completed", "failed"]);
export type ExportJobStatus = z.infer<typeof exportJobStatusSchema>;

export const exportJobDtoSchema = z.object({
  jobId: z.string().min(1),
  workspaceId: z.string().uuid(),
  status: exportJobStatusSchema,
  progress: z.number().int().min(0).max(100),
  rowCount: z.number().int().nonnegative().nullable(),
  filename: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type ExportJobDto = z.infer<typeof exportJobDtoSchema>;
