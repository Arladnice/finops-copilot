import { type CustomerSegment, type Prisma, type TransactionStatus } from "@prisma/client";

import { utcStartOfDaysAgo } from "./date-window.util.js";

export interface TransactionFilterInput {
  status?: TransactionStatus;
  segment?: CustomerSegment;
  periodDays?: number;
  search?: string;
}

export function buildTransactionsWhereInput(
  workspaceId: string,
  filters: TransactionFilterInput,
  now: Date = new Date(),
): Prisma.TransactionWhereInput {
  const where: Prisma.TransactionWhereInput = { workspaceId };

  if (filters.status) {
    where.status = filters.status;
  }

  if (filters.segment) {
    where.customer = { segment: filters.segment };
  }

  if (filters.periodDays) {
    where.occurredAt = { gte: utcStartOfDaysAgo(filters.periodDays, now) };
  }

  if (filters.search && filters.search.trim().length > 0) {
    const needle = filters.search.trim();
    where.OR = [
      { customer: { name: { contains: needle, mode: "insensitive" } } },
      { failureCode: { contains: needle, mode: "insensitive" } },
    ];
  }

  return where;
}
