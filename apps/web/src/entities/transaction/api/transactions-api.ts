import {
  mapTransactionDtoToModel,
  type TransactionModel,
  transactionPagedResponseSchema,
  type TransactionsQuery,
} from "@finops/shared";
import { apiFetch } from "@shared/api/http-client";

export interface TransactionPagedModel {
  items: TransactionModel[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export async function fetchTransactionsPage(
  workspaceId: string,
  query: Partial<TransactionsQuery>,
  signal?: AbortSignal,
): Promise<TransactionPagedModel> {
  const params = new URLSearchParams();
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  if (query.sortBy) params.set("sortBy", query.sortBy);
  if (query.sortDir) params.set("sortDir", query.sortDir);
  if (query.status) params.set("status", query.status);
  if (query.segment) params.set("segment", query.segment);
  if (query.periodDays) params.set("periodDays", String(query.periodDays));
  if (query.search) params.set("search", query.search);

  const response = await apiFetch(`/workspaces/${workspaceId}/transactions?${params.toString()}`, {
    signal,
    schema: transactionPagedResponseSchema,
  });

  return {
    items: response.items.map(mapTransactionDtoToModel),
    total: response.total,
    page: response.page,
    pageSize: response.pageSize,
    totalPages: response.totalPages,
  };
}
