import { AlertTriangle, DollarSign, RotateCcw, TrendingUp } from "lucide-react";

import type { KpiSummary } from "@finops/shared";
import { formatNumber, formatUsdFromCents } from "@shared/lib/formatters";

interface KpiOverviewProps {
  kpi?: KpiSummary | null;
  isLoading?: boolean;
}

export function KpiOverview({ kpi, isLoading = false }: KpiOverviewProps) {
  if (isLoading && !kpi) {
    return (
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true" aria-label="Загрузка KPI">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            data-testid="kpi-skeleton-card"
            className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900/75 p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="h-3 w-28 rounded bg-slate-800" />
              <div className="h-4 w-4 rounded bg-slate-800" />
            </div>
            <div className="mt-3 h-7 w-32 rounded bg-slate-800" />
            <div className="mt-2 h-3 w-40 rounded bg-slate-800/70" />
          </div>
        ))}
      </section>
    );
  }

  if (!kpi) {
    const cards = [
      { label: "Объём транзакций (база seed)", value: "52 000+", hint: "PostgreSQL + составные индексы" },
      { label: "Слой контрактов", value: "Zod ACL", hint: "Единые схемы в @finops/shared" },
      { label: "Инструменты агента", value: "4 tools", hint: "SQL, аномалии, pgvector, виджеты" },
      { label: "RBAC-роли", value: "3 роли", hint: "OWNER · ANALYST · VIEWER" },
    ];

    return (
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="text-xs font-medium uppercase tracking-wider text-slate-400">{card.label}</div>
            <div className="mt-2 text-2xl font-bold text-slate-100">{card.value}</div>
            <div className="mt-1 text-xs text-slate-500">{card.hint}</div>
          </div>
        ))}
      </section>
    );
  }

  const metricCards = [
    {
      label: `Gross Volume (${kpi.periodDays} дн.)`,
      value: formatUsdFromCents(kpi.grossVolumeCents),
      hint: "Общий объём операций",
      icon: DollarSign,
      accent: "text-slate-100",
    },
    {
      label: `Net Revenue (${kpi.periodDays} дн.)`,
      value: formatUsdFromCents(kpi.netRevenueCents),
      hint: "Оплаченные транзакции (PAID)",
      icon: TrendingUp,
      accent: "text-emerald-300",
    },
    {
      label: `Отказы оплаты (${kpi.periodDays} дн.)`,
      value: formatNumber(kpi.failedCount),
      hint: "Транзакции со статусом FAILED",
      icon: AlertTriangle,
      accent: "text-rose-300",
    },
    {
      label: `Доля возвратов (${kpi.periodDays} дн.)`,
      value: `${kpi.refundRatePercent}%`,
      hint: "Процент REFUNDED от общего потока",
      icon: RotateCcw,
      accent: "text-amber-300",
    },
  ];

  return (
    <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy={isLoading}>
      {metricCards.map((card) => {
        const Icon = card.icon;
        return (
          <div key={card.label} className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium uppercase tracking-wider text-slate-400">{card.label}</span>
              <Icon className="h-4 w-4 text-slate-500" />
            </div>
            <div className={`mt-2 font-mono text-2xl font-bold ${card.accent} ${isLoading ? "opacity-60" : ""}`}>
              {card.value}
            </div>
            <div className="mt-1 text-xs text-slate-500">{card.hint}</div>
          </div>
        );
      })}
    </section>
  );
}
