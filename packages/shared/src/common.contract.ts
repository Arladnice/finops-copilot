import { z } from "zod";

export const workspaceRoleSchema = z.enum(["OWNER", "ANALYST", "VIEWER"]);
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

export const sortDirectionSchema = z.enum(["asc", "desc"]);
export type SortDirection = z.infer<typeof sortDirectionSchema>;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sortDir: sortDirectionSchema.default("desc"),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export function createPagedResponseSchema<TItem extends z.ZodTypeAny>(itemSchema: TItem) {
  return z.object({
    items: z.array(itemSchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    totalPages: z.number().int().nonnegative(),
  });
}

export const healthStatusResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.string(),
  llmMode: z.enum(["demo", "openai_compatible"]),
  llmModel: z.string(),
  dependencies: z.object({
    postgres: z.enum(["ok", "down"]),
    redis: z.enum(["ok", "down"]),
  }),
  timestamp: z.string(),
});
export type HealthStatusResponse = z.infer<typeof healthStatusResponseSchema>;
