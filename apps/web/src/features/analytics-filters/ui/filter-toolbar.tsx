"use client";

import type { CustomerSegment } from "@finops/shared";

import type { PeriodDaysOption } from "../model/url-filters";

const PERIOD_OPTIONS: Array<{ value: PeriodDaysOption; label: string }> = [
  { value: 7, label: "7 дней" },
  { value: 14, label: "14 дней" },
  { value: 30, label: "30 дней" },
  { value: 90, label: "90 дней" },
];

const SEGMENT_OPTIONS: Array<{ value: CustomerSegment | undefined; label: string }> = [
  { value: undefined, label: "Все сегменты" },
  { value: "ENTERPRISE", label: "Enterprise" },
  { value: "SMB", label: "SMB" },
  { value: "SELF_SERVE", label: "Self-Serve" },
];

interface FilterToolbarProps {
  periodDays: PeriodDaysOption;
  segment: CustomerSegment | undefined;
  onChangePeriod: (periodDays: PeriodDaysOption) => void;
  onChangeSegment: (segment: CustomerSegment | undefined) => void;
}

export function FilterToolbar({ periodDays, segment, onChangePeriod, onChangeSegment }: FilterToolbarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">
      <div role="group" aria-label="Фильтр по периоду" className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-medium text-slate-400">Период:</span>
        {PERIOD_OPTIONS.map((option) => {
          const isActive = option.value === periodDays;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={isActive}
              onClick={() => onChangePeriod(option.value)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                isActive
                  ? "bg-sky-500 text-slate-950"
                  : "border border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <div role="group" aria-label="Фильтр по сегменту" className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-medium text-slate-400">Сегмент:</span>
        {SEGMENT_OPTIONS.map((option) => {
          const isActive = option.value === segment;
          return (
            <button
              key={option.label}
              type="button"
              aria-pressed={isActive}
              onClick={() => onChangeSegment(option.value)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                isActive
                  ? "border border-sky-400/60 bg-sky-500/20 text-sky-200"
                  : "border border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
