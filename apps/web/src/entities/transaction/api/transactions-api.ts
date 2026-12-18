import {
  type CreateExportRequest,
  type ExportJobDto,
  exportJobDtoSchema,
  mapTransactionDtoToModel,
  type TransactionModel,
  transactionPagedResponseSchema,
  type TransactionsQuery,
} from "@finops/shared";
import { ApiError, apiFetch, forceRefreshAccessToken, getValidAccessToken } from "@shared/api/http-client";
import { getClientEnv } from "@shared/config/env";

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

export async function enqueueTransactionsExport(
  workspaceId: string,
  filters: CreateExportRequest,
  signal?: AbortSignal,
): Promise<ExportJobDto> {
  return apiFetch(`/workspaces/${workspaceId}/exports`, {
    method: "POST",
    body: filters,
    signal,
    schema: exportJobDtoSchema,
  });
}

export async function fetchExportJobStatus(
  workspaceId: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<ExportJobDto> {
  return apiFetch(`/workspaces/${workspaceId}/exports/${jobId}`, {
    signal,
    schema: exportJobDtoSchema,
  });
}

export async function downloadExportCsv(
  workspaceId: string,
  jobId: string,
  filename: string,
  signal?: AbortSignal,
): Promise<void> {
  const { apiUrl } = getClientEnv();
  const url = `${apiUrl}/workspaces/${workspaceId}/exports/${jobId}/download`;

  const requestFile = async (token: string | null) =>
    fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal,
    });

  let response = await requestFile(getValidAccessToken());
  if (response.status === 401 && !signal?.aborted) {
    const refreshed = await forceRefreshAccessToken();
    if (refreshed && !signal?.aborted) {
      response = await requestFile(refreshed);
    }
  }

  if (signal?.aborted) {
    return;
  }

  if (!response.ok) {
    throw new ApiError(response.status, `Не удалось скачать CSV (HTTP ${response.status})`);
  }

  const blob = await response.blob();
  if (signal?.aborted) {
    return;
  }

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}
