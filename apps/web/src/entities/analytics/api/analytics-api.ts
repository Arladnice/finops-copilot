import {
  anomaliesResponseSchema,
  type AnomaliesResponse,
  auditLogPagedResponseSchema,
  type AuditLogPagedResponse,
  type HealthStatusResponse,
  healthStatusResponseSchema,
  type KpiQuery,
  type KpiSummary,
  kpiSummarySchema,
  timeseriesResponseSchema,
  type TimeseriesResponse,
} from "@finops/shared";
import { apiFetch } from "@shared/api/http-client";

export async function fetchApiHealth(signal?: AbortSignal): Promise<HealthStatusResponse> {
  return apiFetch("/health", {
    isPublic: true,
    signal,
    schema: healthStatusResponseSchema,
  });
}

function buildAnalyticsSearch(query: Partial<KpiQuery>): string {
  const params = new URLSearchParams();
  if (query.periodDays) {
    params.set("periodDays", String(query.periodDays));
  }
  if (query.segment) {
    params.set("segment", query.segment);
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

export async function fetchKpiSummary(
  workspaceId: string,
  query: Partial<KpiQuery>,
  signal?: AbortSignal,
): Promise<KpiSummary> {
  return apiFetch(`/workspaces/${workspaceId}/analytics/kpi${buildAnalyticsSearch(query)}`, {
    signal,
    schema: kpiSummarySchema,
  });
}

export async function fetchTimeseries(
  workspaceId: string,
  query: Partial<KpiQuery>,
  signal?: AbortSignal,
): Promise<TimeseriesResponse> {
  return apiFetch(`/workspaces/${workspaceId}/analytics/timeseries${buildAnalyticsSearch(query)}`, {
    signal,
    schema: timeseriesResponseSchema,
  });
}

export async function fetchAnomalies(
  workspaceId: string,
  lookbackDays = 14,
  signal?: AbortSignal,
): Promise<AnomaliesResponse> {
  return apiFetch(`/workspaces/${workspaceId}/analytics/anomalies?lookbackDays=${lookbackDays}`, {
    signal,
    schema: anomaliesResponseSchema,
  });
}

export async function fetchAuditLogs(
  workspaceId: string,
  page = 1,
  pageSize = 15,
  signal?: AbortSignal,
): Promise<AuditLogPagedResponse> {
  return apiFetch(`/workspaces/${workspaceId}/audit-logs?page=${page}&pageSize=${pageSize}&sortDir=desc`, {
    signal,
    schema: auditLogPagedResponseSchema,
  });
}
