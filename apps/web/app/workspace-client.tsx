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
import { useCopilotStream } from "@features/copilot-chat/model/useCopilotStream";
import { CopilotWorkspace } from "@features/copilot-chat/ui/copilot-workspace";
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

interface AnalyticsDataState {
  loadedKey: string | null;
  kpi: KpiSummary | null;
  timeseries: TimeseriesPoint[];
  anomalies: AnomalyItem[];
  auditLogs: AuditLogDto[];
  llmMode?: "demo" | "openai_compatible";
  llmModel?: string;
  errorMessage: string | null;
}

interface TransactionsDataState {
  loadedKey: string | null;
  pageData: TransactionPagedModel;
  errorMessage: string | null;
}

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
  const copilotSectionRef = useRef<HTMLDivElement | null>(null);
  const tableSectionRef = useRef<HTMLDivElement | null>(null);

  const [analyticsRetryNonce, setAnalyticsRetryNonce] = useState(0);
  const [txRetryNonce, setTxRetryNonce] = useState(0);

  const [analyticsState, setAnalyticsState] = useState<AnalyticsDataState>({
    loadedKey: null,
    kpi: null,
    timeseries: [],
    anomalies: [],
    auditLogs: [],
    errorMessage: null,
  });

  const [txState, setTxState] = useState<TransactionsDataState>({
    loadedKey: null,
    pageData: {
      items: [],
      total: 0,
      page: 1,
      pageSize: 50,
      totalPages: 0,
    },
    errorMessage: null,
  });

  const refreshAuditLogs = useCallback(() => {
    if (!workspaceId || !canViewAudit) {
      return;
    }
    void fetchAuditLogs(workspaceId, 1, 9)
      .then((auditRes) => {
        setAnalyticsState((prev) => ({
          ...prev,
          auditLogs: auditRes.items,
        }));
      })
      .catch(() => {
        // Non-blocking audit log refresh
      });
  }, [canViewAudit, workspaceId]);

  const copilot = useCopilotStream(workspaceId, activeMembership?.dailyAiQuota ?? 50, user?.id, refreshAuditLogs);

  const analyticsKey = workspaceId
    ? `${workspaceId}:${filters.periodDays}:${filters.segment ?? "ALL"}:${canViewAudit ? "audit" : "no-audit"}:${analyticsRetryNonce}`
    : null;

  const txKey = workspaceId
    ? `${workspaceId}:${filters.page}:${filters.pageSize}:${filters.sortBy}:${filters.sortDir}:${filters.status ?? "ALL"}:${filters.segment ?? "ALL"}:${filters.periodDays}:${filters.search}:${txRetryNonce}`
    : null;

  const isLoadingAnalytics = Boolean(isAuthenticated && analyticsKey && analyticsState.loadedKey !== analyticsKey);
  const isLoadingTransactions = Boolean(isAuthenticated && txKey && txState.loadedKey !== txKey);

  const updateUrlFilters = useCallback(
    (patch: Partial<WorkspaceUrlFilters>, shouldResetPage = true) => {
      const next: WorkspaceUrlFilters = {
        ...filters,
        ...patch,
        page: patch.page ?? (shouldResetPage ? 1 : filters.page),
      };
      const qs = serializeWorkspaceFilters(next);
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [filters, pathname, router],
  );

  useEffect(() => {
    if (!isAuthenticated || !workspaceId || !analyticsKey) {
      return;
    }

    let isCancelled = false;
    const controller = new AbortController();

    const loadAnalytics = async () => {
      try {
        const [kpiRes, tsRes, anomaliesRes, auditRes, healthRes] = await Promise.all([
          fetchKpiSummary(workspaceId, { periodDays: filters.periodDays, segment: filters.segment }, controller.signal),
          fetchTimeseries(workspaceId, { periodDays: filters.periodDays, segment: filters.segment }, controller.signal),
          fetchAnomalies(workspaceId, 14, controller.signal),
          canViewAudit ? fetchAuditLogs(workspaceId, 1, 9, controller.signal) : Promise.resolve(null),
          fetchApiHealth(controller.signal).catch(() => null),
        ]);

        if (isCancelled) {
          return;
        }
        setAnalyticsState({
          loadedKey: analyticsKey,
          kpi: kpiRes,
          timeseries: tsRes.points,
          anomalies: anomaliesRes.anomalies,
          auditLogs: auditRes ? auditRes.items : [],
          llmMode: healthRes?.llmMode,
          llmModel: healthRes?.llmModel,
          errorMessage: null,
        });
      } catch (error) {
        if (isCancelled) {
          return;
        }
        const message =
          error instanceof ApiError
            ? error.message
            : "Не удалось загрузить аналитику и аномалии. Проверьте соединение.";
        setAnalyticsState((prev) => ({
          ...prev,
          loadedKey: analyticsKey,
          errorMessage: message,
        }));
      }
    };

    void loadAnalytics();
    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, [analyticsKey, canViewAudit, filters.periodDays, filters.segment, isAuthenticated, workspaceId]);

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
      const nextDir = filters.sortBy === sortBy && filters.sortDir === "desc" ? "asc" : "desc";
      updateUrlFilters({ sortBy, sortDir: nextDir }, true);
    },
    [filters.sortBy, filters.sortDir, updateUrlFilters],
  );

  const handleInvestigateAnomaly = useCallback(
    (prompt: string) => {
      copilotSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      void copilot.startRun(prompt);
    },
    [copilot],
  );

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
    if (analyticsState.errorMessage) {
      setAnalyticsRetryNonce((prev) => prev + 1);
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

  const combinedError = analyticsState.errorMessage ?? txState.errorMessage;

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

      <KpiOverview kpi={analyticsState.kpi} isLoading={isLoadingAnalytics} />

      <RevenueDashboard
        points={analyticsState.timeseries}
        anomalies={analyticsState.anomalies}
        canRunCopilot={canRunCopilot}
        isLoading={isLoadingAnalytics}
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

        <div ref={copilotSectionRef} className="xl:col-span-5">
          <CopilotWorkspace
            prompt={copilot.prompt}
            status={copilot.status}
            activeRunId={copilot.activeRunId}
            steps={copilot.steps}
            widgets={copilot.widgets}
            streamedText={copilot.streamedText}
            errorMessage={copilot.errorMessage}
            remainingQuota={copilot.remainingQuota}
            dailyAiQuota={copilot.dailyAiQuota}
            llmMode={analyticsState.llmMode}
            llmModel={analyticsState.llmModel}
            recentRuns={copilot.recentRuns}
            totalRuns={copilot.totalRuns}
            hasMoreRuns={copilot.hasMoreRuns}
            isLoadingHistory={copilot.isLoadingHistory}
            isLoadingMoreRuns={copilot.isLoadingMoreRuns}
            isFallbackUsed={copilot.isFallbackUsed}
            lastRunDurationMs={copilot.lastRunDurationMs}
            lastRunTokens={copilot.lastRunTokens}
            onChangePrompt={copilot.setPrompt}
            onStartRun={copilot.startRun}
            onStopRun={copilot.stopRun}
            onSelectRun={copilot.loadHistoricalRun}
            onLoadMoreRuns={copilot.loadMoreRuns}
            onDeleteRun={copilot.deleteRun}
          />
        </div>
      </div>

      <AuditLogPanel logs={analyticsState.auditLogs} canViewAudit={canViewAudit} />
    </div>
  );
}
