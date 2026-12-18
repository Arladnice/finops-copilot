"use client";

import { Activity, AlertOctagon, ListFilter, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";

import type { AnomalyItem, TimeseriesPoint } from "@finops/shared";
import { formatShortDay, formatUsdFromCents } from "@shared/lib/formatters";
import { AnalyticsChart } from "@shared/ui/analytics-chart";
import { StatusBadge } from "@shared/ui/status-badge";

interface RevenueDashboardProps {
  points: TimeseriesPoint[];
  anomalies: AnomalyItem[];
  canRunCopilot: boolean;
  isLoading: boolean;
  isAnomaliesLoading?: boolean;
  onInvestigateAnomaly: (prompt: string) => void;
  onInspectAnomalyTransactions?: (anomaly: AnomalyItem) => void;
}

const SEVERITY_TONES = {
  high: "rose",
  medium: "amber",
  low: "sky",
} as const;

export function RevenueDashboard({
  points,
  anomalies,
  canRunCopilot,
  isLoading,
  isAnomaliesLoading,
  onInvestigateAnomaly,
  onInspectAnomalyTransactions,
}: RevenueDashboardProps) {
  const [chartMode, setChartMode] = useState<"revenue" | "failures">("revenue");
  const isAnomalySectionLoading = isAnomaliesLoading ?? isLoading;
  const isChartSkeletonVisible = isLoading && points.length === 0;
  const isAnomaliesSkeletonVisible = isAnomalySectionLoading && anomalies.length === 0;

  const series = useMemo(() => {
    if (chartMode === "revenue") {
      return points.map((pt) => ({
        label: formatShortDay(pt.date),
        value: Math.round(pt.paidCents / 100),
        hint: `${pt.totalCount} операций`,
      }));
    }

    return points.map((pt) => ({
      label: formatShortDay(pt.date),
      value: pt.failedCount,
      hint: `возвратов: ${pt.refundedCount}`,
    }));
  }, [chartMode, points]);

  return (
    <section className="grid gap-4 lg:grid-cols-12" aria-busy={isLoading || isAnomalySectionLoading}>
      <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 lg:col-span-7">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-sky-400" />
            <h2 className="text-base font-semibold text-slate-100">Динамика операций по дням</h2>
          </div>

          <div
            role="group"
            aria-label="Переключатель метрики графика"
            className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/80 p-1"
          >
            <button
              type="button"
              aria-pressed={chartMode === "revenue"}
              onClick={() => setChartMode("revenue")}
              className={`rounded px-2.5 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                chartMode === "revenue" ? "bg-sky-500 text-slate-950" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Выручка ($)
            </button>
            <button
              type="button"
              aria-pressed={chartMode === "failures"}
              onClick={() => setChartMode("failures")}
              className={`rounded px-2.5 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                chartMode === "failures" ? "bg-rose-500 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Отказы
            </button>
          </div>
        </div>

        {isChartSkeletonVisible ? (
          <div
            data-testid="revenue-chart-skeleton"
            aria-label="Загрузка графика динамики"
            className="flex h-[210px] animate-pulse flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/60 p-4"
          >
            <div className="h-3 w-36 rounded bg-slate-800" />
            <div className="flex h-32 items-end gap-2">
              {[45, 70, 55, 85, 65, 95, 60, 75, 50, 80].map((heightPct, idx) => (
                <div key={idx} className="flex-1 rounded-t bg-slate-800/80" style={{ height: `${heightPct}%` }} />
              ))}
            </div>
            <div className="flex justify-between">
              <div className="h-2.5 w-12 rounded bg-slate-800/70" />
              <div className="h-2.5 w-12 rounded bg-slate-800/70" />
              <div className="h-2.5 w-12 rounded bg-slate-800/70" />
            </div>
          </div>
        ) : (
          <div className={isLoading ? "opacity-60 transition-opacity" : "transition-opacity"}>
            <AnalyticsChart
              chartType={chartMode === "revenue" ? "line" : "bar"}
              series={series}
              accentColor={chartMode === "revenue" ? "sky" : "rose"}
              valueFormatter={(val) => (chartMode === "revenue" ? formatUsdFromCents(val * 100) : `${val} отк.`)}
              height={210}
            />
          </div>
        )}
      </div>

      <div className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/75 p-5 lg:col-span-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertOctagon className="h-4 w-4 text-rose-400" />
            <h2 className="text-base font-semibold text-slate-100">Обнаруженные аномалии (z-score)</h2>
          </div>
          {isAnomaliesSkeletonVisible ? (
            <StatusBadge tone="slate">Загрузка...</StatusBadge>
          ) : (
            <StatusBadge tone={anomalies.length > 0 ? "rose" : "emerald"}>
              {anomalies.length > 0 ? `${anomalies.length} аномалий` : "Норма"}
            </StatusBadge>
          )}
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto pr-2" style={{ maxHeight: "235px" }}>
          {isAnomaliesSkeletonVisible ? (
            <div data-testid="anomalies-skeleton" aria-label="Загрузка аномалий" className="space-y-2.5">
              {[0, 1].map((idx) => (
                <div key={idx} className="animate-pulse rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="h-4 w-12 rounded bg-slate-800" />
                      <div className="h-3 w-20 rounded bg-slate-800/80" />
                    </div>
                    <div className="h-3 w-10 rounded bg-slate-800/80" />
                  </div>
                  <div className="mt-2.5 h-3 w-4/5 rounded bg-slate-800" />
                  <div className="mt-2 flex justify-end gap-2">
                    <div className="h-6 w-28 rounded bg-slate-800/80" />
                    <div className="h-6 w-28 rounded bg-slate-800/80" />
                  </div>
                </div>
              ))}
            </div>
          ) : anomalies.length === 0 ? (
            <div className="flex h-36 items-center justify-center rounded-xl border border-slate-800 bg-slate-950/60 text-xs text-slate-500">
              Статистических отклонений за 14 дней не найдено
            </div>
          ) : (
            anomalies.slice(0, 6).map((item) => (
              <div
                key={`${item.date}-${item.segment ?? "all"}-${item.metric}-${item.failureCode ?? "none"}`}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <StatusBadge tone={SEVERITY_TONES[item.severity]}>{item.severity.toUpperCase()}</StatusBadge>
                    <span className="font-mono text-[11px] text-slate-400">{item.date}</span>
                    {item.failureCode ? (
                      <code className="rounded bg-rose-950/70 px-1.5 py-0.5 font-mono text-[11px] text-rose-300">
                        {item.failureCode}
                      </code>
                    ) : null}
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">z={item.zScore}</span>
                </div>

                <p className="mt-1.5 text-xs text-slate-200">{item.description}</p>

                <div className="mt-2 flex flex-wrap justify-end gap-1.5">
                  {onInspectAnomalyTransactions ? (
                    <button
                      type="button"
                      onClick={() => onInspectAnomalyTransactions(item)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-slate-600 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                    >
                      <ListFilter className="h-3 w-3" />
                      Показать транзакции
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={!canRunCopilot}
                    onClick={() =>
                      onInvestigateAnomaly(
                        `Расследуй аномалию ${item.metric} за ${item.date} в сегменте ${item.segment ?? "ALL"}${item.failureCode ? ` (код ${item.failureCode})` : ""} и найди регламент.`,
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-300 transition hover:bg-sky-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Sparkles className="h-3 w-3" />
                    Расследовать с AI
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
