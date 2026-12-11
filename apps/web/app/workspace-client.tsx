"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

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
}

interface TransactionsDataState {
  loadedKey: string | null;
  pageData: TransactionPagedModel;
}

export function WorkspaceClient() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { activeMembership, isAuthenticated, canRunCopilot, canViewAudit } = useSession();

  const filters = useMemo(() => parseWorkspaceFilters(new URLSearchParams(searchParams.toString())), [searchParams]);

  const workspaceId = activeMembership?.workspaceId;
  const copilot = useCopilotStream(workspaceId, activeMembership?.dailyAiQuota ?? 50);

  const [analyticsState, setAnalyticsState] = useState<AnalyticsDataState>({
    loadedKey: null,
    kpi: null,
    timeseries: [],
    anomalies: [],
    auditLogs: [],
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
  });

  const analyticsKey = workspaceId
    ? `${workspaceId}:${filters.periodDays}:${filters.segment ?? "ALL"}:${canViewAudit ? "audit" : "no-audit"}`
    : null;

  const txKey = workspaceId
    ? `${workspaceId}:${filters.page}:${filters.pageSize}:${filters.sortBy}:${filters.sortDir}:${filters.status ?? "ALL"}:${filters.segment ?? "ALL"}:${filters.periodDays}:${filters.search}`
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
        });
      } catch {
        if (isCancelled) {
          return;
        }
        setAnalyticsState((prev) => ({ ...prev, loadedKey: analyticsKey }));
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
        });
      } catch {
        if (isCancelled) {
          return;
        }
        setTxState((prev) => ({ ...prev, loadedKey: txKey }));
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

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <KpiOverview />
        <LoginPanel />
        <CopilotPreview />
      </div>
    );
  }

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

      <KpiOverview kpi={analyticsState.kpi} isLoading={isLoadingAnalytics} />

      <RevenueDashboard
        points={analyticsState.timeseries}
        anomalies={analyticsState.anomalies}
        canRunCopilot={canRunCopilot}
        isLoading={isLoadingAnalytics}
        onInvestigateAnomaly={(prompt) => {
          void copilot.startRun(prompt);
        }}
      />

      <div className="grid gap-6 xl:grid-cols-12">
        <div className="xl:col-span-7">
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

        <div className="xl:col-span-5">
          <CopilotWorkspace
            prompt={copilot.prompt}
            status={copilot.status}
            steps={copilot.steps}
            widgets={copilot.widgets}
            streamedText={copilot.streamedText}
            errorMessage={copilot.errorMessage}
            remainingQuota={copilot.remainingQuota}
            dailyAiQuota={copilot.dailyAiQuota}
            llmMode={analyticsState.llmMode}
            llmModel={analyticsState.llmModel}
            recentRuns={copilot.recentRuns}
            onChangePrompt={copilot.setPrompt}
            onStartRun={copilot.startRun}
            onStopRun={copilot.stopRun}
            onSelectRun={copilot.loadHistoricalRun}
          />
        </div>
      </div>

      <AuditLogPanel logs={analyticsState.auditLogs} canViewAudit={canViewAudit} />
    </div>
  );
}
