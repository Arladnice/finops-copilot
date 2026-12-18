"use client";

import { AlertTriangle, RotateCw } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  fetchAnomalies,
  fetchApiHealth,
  fetchAuditLogs,
  fetchKpiSummary,
  fetchTimeseries,
} from "@entities/analytics/api/analytics-api";
import { useSession } from "@entities/session/model/useSession";
import { fetchTransactionsPage, type TransactionPagedModel } from "@entities/transaction/api/transactions-api";
import {
  type PeriodDaysOption,
  parseWorkspaceFilters,
  serializeWorkspaceFilters,
  type WorkspaceUrlFilters,
} from "@features/analytics-filters/model/url-filters";
import { FilterToolbar } from "@features/analytics-filters/ui/filter-toolbar";
import { LoginPanel } from "@features/auth-session/ui/login-panel";
import { RoleSwitcher } from "@features/auth-session/ui/role-switcher";
import { CopilotPreview } from "@features/copilot-prompt";
import { ExportCsvButton } from "@features/transactions-table/ui/export-csv-button";
import { TransactionsVirtualTable } from "@features/transactions-table/ui/transactions-virtual-table";
import type {
  AnomalyItem,
  AuditLogDto,
  CustomerSegment,
  KpiSummary,
  TimeseriesPoint,
  TransactionSortBy,
  TransactionStatus,
} from "@finops/shared";
import { ApiError } from "@shared/api/http-client";
import { AuditLogPanel } from "@widgets/audit-log-panel/ui/audit-log-panel";
import { KpiOverview } from "@widgets/kpi-overview";
import { RevenueDashboard } from "@widgets/revenue-dashboard/ui/revenue-dashboard";

import { CopilotSection, type CopilotSectionHandle } from "./copilot-section";

interface MetricsDataState {
  loadedKey: string | null;
  kpi: KpiSummary | null;
  timeseries: TimeseriesPoint[];
  errorMessage: string | null;
}

interface AnomaliesDataState {
  loadedKey: string | null;
  anomalies: AnomalyItem[];
  errorMessage: string | null;
}

interface AuditDataState {
  loadedKey: string | null;
  logs: AuditLogDto[];
  errorMessage: string | null;
}

interface HealthMetaState {
  llmMode?: "demo" | "openai_compatible";
  llmModel?: string;
}

interface TransactionsDataState {
  loadedKey: string | null;
  pageData: TransactionPagedModel;
  errorMessage: string | null;
}

const INITIAL_METRICS_STATE: MetricsDataState = {
  loadedKey: null,
  kpi: null,
  timeseries: [],
  errorMessage: null,
};

const INITIAL_ANOMALIES_STATE: AnomaliesDataState = {
  loadedKey: null,
  anomalies: [],
  errorMessage: null,
};

const INITIAL_AUDIT_STATE: AuditDataState = {
  loadedKey: null,
  logs: [],
  errorMessage: null,
};

const INITIAL_TX_STATE: TransactionsDataState = {
  loadedKey: null,
  pageData: {
    items: [],
    total: 0,
    page: 1,
    pageSize: 50,
    totalPages: 0,
  },
  errorMessage: null,
};

function mapAnomalyMetricToStatus(metric: AnomalyItem["metric"]): TransactionStatus | undefined {
  if (metric === "failed_rate") {
    return "FAILED";
  }
  if (metric === "refund_rate") {
    return "REFUNDED";
  }
  return undefined;
}

export function WorkspaceClient() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user, activeMembership, isAuthenticated, canRunCopilot, canViewAudit } = useSession();

  const filters = useMemo(() => parseWorkspaceFilters(new URLSearchParams(searchParams.toString())), [searchParams]);

  const workspaceId = activeMembership?.workspaceId;
  const scopeKey = isAuthenticated && workspaceId ? workspaceId : null;

  const copilotSectionRef = useRef<CopilotSectionHandle | null>(null);
  const tableSectionRef = useRef<HTMLDivElement | null>(null);
  const latestFiltersRef = useRef<WorkspaceUrlFilters>(filters);

  useEffect(() => {
    latestFiltersRef.current = filters;
  }, [filters]);

  const [metricsRetryNonce, setMetricsRetryNonce] = useState(0);
  const [anomaliesRetryNonce, setAnomaliesRetryNonce] = useState(0);
  const [auditRetryNonce, setAuditRetryNonce] = useState(0);
  const [txRetryNonce, setTxRetryNonce] = useState(0);

  const [prevScopeKey, setPrevScopeKey] = useState<string | null>(scopeKey);
  const [metricsState, setMetricsState] = useState<MetricsDataState>(INITIAL_METRICS_STATE);
  const [anomaliesState, setAnomaliesState] = useState<AnomaliesDataState>(INITIAL_ANOMALIES_STATE);
  const [auditState, setAuditState] = useState<AuditDataState>(INITIAL_AUDIT_STATE);
  const [healthMeta, setHealthMeta] = useState<HealthMetaState>({});
  const [txState, setTxState] = useState<TransactionsDataState>(INITIAL_TX_STATE);

  if (prevScopeKey !== scopeKey) {
    setPrevScopeKey(scopeKey);
    setMetricsState(INITIAL_METRICS_STATE);
    setAnomaliesState(INITIAL_ANOMALIES_STATE);
    setAuditState(INITIAL_AUDIT_STATE);
    setTxState(INITIAL_TX_STATE);
  }

  const refreshAuditLogs = useCallback(() => {
    if (!workspaceId || !canViewAudit) {
      return;
    }
    void fetchAuditLogs(workspaceId, 1, 9)
      .then((auditRes) => {
        setAuditState((prev) => ({
          ...prev,
          logs: auditRes.items,
          errorMessage: null,
        }));
      })
      .catch(() => {
        // Non-blocking audit log refresh
      });
  }, [canViewAudit, workspaceId]);

  const metricsKey = workspaceId
    ? `${workspaceId}:${filters.periodDays}:${filters.segment ?? "ALL"}:${metricsRetryNonce}`
    : null;
  const anomaliesKey = workspaceId ? `${workspaceId}:${anomaliesRetryNonce}` : null;
  const auditKey = workspaceId && canViewAudit ? `${workspaceId}:${auditRetryNonce}` : null;
  const txKey = workspaceId
    ? `${workspaceId}:${filters.page}:${filters.pageSize}:${filters.sortBy}:${filters.sortDir}:${filters.status ?? "ALL"}:${filters.segment ?? "ALL"}:${filters.periodDays}:${filters.search}:${txRetryNonce}`
    : null;

  const isLoadingMetrics = Boolean(isAuthenticated && metricsKey && metricsState.loadedKey !== metricsKey);
  const isLoadingAnomalies = Boolean(isAuthenticated && anomaliesKey && anomaliesState.loadedKey !== anomaliesKey);
  const isLoadingAudit = Boolean(isAuthenticated && auditKey && auditState.loadedKey !== auditKey);
  const isLoadingTransactions = Boolean(isAuthenticated && txKey && txState.loadedKey !== txKey);

  const updateUrlFilters = useCallback(
    (patch: Partial<WorkspaceUrlFilters>, shouldResetPage = true) => {
      const base = latestFiltersRef.current;
      const next: WorkspaceUrlFilters = {
        ...base,
        ...patch,
        page: patch.page ?? (shouldResetPage ? 1 : base.page),
      };
      latestFiltersRef.current = next;
      const qs = serializeWorkspaceFilters(next);
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  // Filter-dependent analytics: KPI summary + daily timeseries
  useEffect(() => {
    if (!isAuthenticated || !workspaceId || !metricsKey) {
      return;
    }

    let isCancelled = false;
    const controller = new AbortController();

    const loadMetrics = async () => {
      try {
        const [kpiRes, tsRes] = await Promise.all([
          fetchKpiSummary(workspaceId, { periodDays: filters.periodDays, segment: filters.segment }, controller.signal),
          fetchTimeseries(workspaceId, { periodDays: filters.periodDays, segment: filters.segment }, controller.signal),
        ]);

        if (isCancelled) {
          return;
        }
        setMetricsState({
          loadedKey: metricsKey,
          kpi: kpiRes,
          timeseries: tsRes.points,
          errorMessage: null,
        });
      } catch (error) {
        if (isCancelled) {
          return;
        }
        const message =
          error instanceof ApiError ? error.message : "Не удалось загрузить KPI и график динамики. Проверьте сеть.";
        setMetricsState((prev) => ({
          ...prev,
          loadedKey: metricsKey,
          errorMessage: message,
        }));
      }
    };

    void loadMetrics();
    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, [filters.periodDays, filters.segment, isAuthenticated, metricsKey, workspaceId]);

  // Filter-independent workspace anomalies (fixed 14-day window)
  useEffect(() => {
    if (!isAuthenticated || !workspaceId || !anomaliesKey) {
      return;
    }

    let isCancelled = false;
    const controller = new AbortController();

    const loadAnomalies = async () => {
      try {
        const anomaliesRes = await fetchAnomalies(workspaceId, 14, controller.signal);
        if (isCancelled) {
          return;
        }
        setAnomaliesState({
          loadedKey: anomaliesKey,
          anomalies: anomaliesRes.anomalies,
          errorMessage: null,
        });
      } catch (error) {
        if (isCancelled) {
          return;
        }
        const message =
          error instanceof ApiError ? error.message : "Не удалось загрузить аномалии. Проверьте соединение.";
        setAnomaliesState((prev) => ({
          ...prev,
          loadedKey: anomaliesKey,
          errorMessage: message,
        }));
      }
    };

    void loadAnomalies();
    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, [anomaliesKey, isAuthenticated, workspaceId]);

  // Filter-independent audit logs
  useEffect(() => {
    if (!isAuthenticated || !workspaceId || !auditKey || !canViewAudit) {
      return;
    }

    let isCancelled = false;
    const controller = new AbortController();

    const loadAudit = async () => {
      try {
        const auditRes = await fetchAuditLogs(workspaceId, 1, 9, controller.signal);
        if (isCancelled) {
          return;
        }
        setAuditState({
          loadedKey: auditKey,
          logs: auditRes.items,
          errorMessage: null,
        });
      } catch (error) {
        if (isCancelled) {
          return;
        }
        const message =
          error instanceof ApiError ? error.message : "Не удалось загрузить журнал аудита. Попробуйте снова.";
        setAuditState((prev) => ({
          ...prev,
          loadedKey: auditKey,
          errorMessage: message,
        }));
      }
    };

    void loadAudit();
    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, [auditKey, canViewAudit, isAuthenticated, workspaceId]);

  // Filter-independent API health / LLM metadata
  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }

    let isCancelled = false;
    const controller = new AbortController();

    void fetchApiHealth(controller.signal)
      .then((healthRes) => {
        if (isCancelled) {
          return;
        }
        setHealthMeta({
          llmMode: healthRes.llmMode,
          llmModel: healthRes.llmModel,
        });
      })
      .catch(() => {
        // Non-blocking health check
      });

    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, [isAuthenticated]);

  // Paginated transactions table
  useEffect(() => {
    if (!isAuthenticated || !workspaceId || !txKey) {
      return;
    }

    let isCancelled = false;
    const controller = new AbortController();

    const loadTransactions = async () => {
      try {
        const pageData = await fetchTransactionsPage(
          workspaceId,
          {
            page: filters.page,
            pageSize: filters.pageSize,
            sortBy: filters.sortBy,
            sortDir: filters.sortDir,
            status: filters.status,
            segment: filters.segment,
            periodDays: filters.periodDays,
            search: filters.search || undefined,
          },
          controller.signal,
        );

        if (isCancelled) {
          return;
        }
        setTxState({
          loadedKey: txKey,
          pageData,
          errorMessage: null,
        });
      } catch (error) {
        if (isCancelled) {
          return;
        }
        const message =
          error instanceof ApiError ? error.message : "Не удалось загрузить список транзакций. Попробуйте снова.";
        setTxState((prev) => ({
          ...prev,
          loadedKey: txKey,
          errorMessage: message,
        }));
      }
    };

    void loadTransactions();
    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, [
    filters.page,
    filters.pageSize,
    filters.periodDays,
    filters.search,
    filters.segment,
    filters.sortBy,
    filters.sortDir,
    filters.status,
    isAuthenticated,
    txKey,
    workspaceId,
  ]);

  const handleSortChange = useCallback(
    (sortBy: TransactionSortBy) => {
      const current = latestFiltersRef.current;
      const nextDir = current.sortBy === sortBy && current.sortDir === "desc" ? "asc" : "desc";
      updateUrlFilters({ sortBy, sortDir: nextDir }, true);
    },
    [updateUrlFilters],
  );

  const handleInvestigateAnomaly = useCallback((prompt: string) => {
    copilotSectionRef.current?.startInvestigation(prompt);
  }, []);

  const handleInspectAnomalyTransactions = useCallback(
    (anomaly: AnomalyItem) => {
      updateUrlFilters(
        {
          status: mapAnomalyMetricToStatus(anomaly.metric),
          segment: anomaly.segment ?? undefined,
          search: anomaly.failureCode ?? "",
        },
        true,
      );
      tableSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [updateUrlFilters],
  );

  const handleRetryData = () => {
    if (metricsState.errorMessage) {
      setMetricsRetryNonce((prev) => prev + 1);
    }
    if (anomaliesState.errorMessage) {
      setAnomaliesRetryNonce((prev) => prev + 1);
    }
    if (auditState.errorMessage) {
      setAuditRetryNonce((prev) => prev + 1);
    }
    if (txState.errorMessage) {
      setTxRetryNonce((prev) => prev + 1);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <KpiOverview />
        <LoginPanel />
        <CopilotPreview />
      </div>
    );
  }

  const combinedError =
    metricsState.errorMessage ??
    anomaliesState.errorMessage ??
    (canViewAudit ? auditState.errorMessage : null) ??
    txState.errorMessage;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <span>Workspace:</span>
          <strong className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-100">
            {activeMembership?.workspaceName}
          </strong>
        </div>
        <RoleSwitcher />
      </div>

      <FilterToolbar
        periodDays={filters.periodDays}
        segment={filters.segment}
        onChangePeriod={(periodDays: PeriodDaysOption) => updateUrlFilters({ periodDays }, true)}
        onChangeSegment={(segment: CustomerSegment | undefined) => updateUrlFilters({ segment }, true)}
      />

      {combinedError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{combinedError}</span>
          </div>
          <button
            type="button"
            onClick={handleRetryData}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-100 transition hover:bg-rose-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          >
            <RotateCw className="h-3.5 w-3.5" />
            Повторить
          </button>
        </div>
      ) : null}

      <KpiOverview kpi={metricsState.kpi} isLoading={isLoadingMetrics} />

      <RevenueDashboard
        points={metricsState.timeseries}
        anomalies={anomaliesState.anomalies}
        canRunCopilot={canRunCopilot}
        isLoading={isLoadingMetrics}
        isAnomaliesLoading={isLoadingAnomalies}
        onInvestigateAnomaly={handleInvestigateAnomaly}
        onInspectAnomalyTransactions={handleInspectAnomalyTransactions}
      />

      <div className="grid gap-6 xl:grid-cols-12">
        <div ref={tableSectionRef} className="xl:col-span-7">
          <TransactionsVirtualTable
            items={txState.pageData.items}
            total={txState.pageData.total}
            page={txState.pageData.page}
            pageSize={filters.pageSize}
            totalPages={txState.pageData.totalPages}
            statusFilter={filters.status}
            searchQuery={filters.search}
            sortBy={filters.sortBy}
            sortDir={filters.sortDir}
            isLoading={isLoadingTransactions}
            headerAction={
              workspaceId ? (
                <ExportCsvButton
                  workspaceId={workspaceId}
                  canExport={canRunCopilot}
                  onExportCompleted={refreshAuditLogs}
                  filters={{
                    periodDays: filters.periodDays,
                    segment: filters.segment,
                    status: filters.status,
                    search: filters.search || undefined,
                  }}
                />
              ) : null
            }
            onChangeStatus={(status: TransactionStatus | undefined) => updateUrlFilters({ status }, true)}
            onChangeSearch={(search: string) => updateUrlFilters({ search }, true)}
            onChangeSort={handleSortChange}
            onChangePage={(page: number) => updateUrlFilters({ page }, false)}
            onChangePageSize={(pageSize) => updateUrlFilters({ pageSize }, true)}
          />
        </div>

        <CopilotSection
          ref={copilotSectionRef}
          workspaceId={workspaceId}
          dailyAiQuota={activeMembership?.dailyAiQuota ?? 50}
          userId={user?.id}
          llmMode={healthMeta.llmMode}
          llmModel={healthMeta.llmModel}
          onAuditEvent={refreshAuditLogs}
        />
      </div>

      <AuditLogPanel
        logs={canViewAudit ? auditState.logs : []}
        canViewAudit={canViewAudit}
        isLoading={isLoadingAudit}
      />
    </div>
  );
}
