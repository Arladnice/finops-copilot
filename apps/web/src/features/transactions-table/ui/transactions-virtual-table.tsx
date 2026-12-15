"use client";

import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import type { SortDirection, TransactionModel, TransactionSortBy, TransactionStatus } from "@finops/shared";
import { formatDateTime, formatExactUsd, formatNumber } from "@shared/lib/formatters";
import { StatusBadge } from "@shared/ui/status-badge";

const columnHelper = createColumnHelper<TransactionModel>();

const STATUS_BADGE_MAP: Record<TransactionStatus, { tone: "emerald" | "rose" | "amber"; label: string }> = {
  PAID: { tone: "emerald", label: "PAID" },
  FAILED: { tone: "rose", label: "FAILED" },
  REFUNDED: { tone: "amber", label: "REFUNDED" },
};

const SEGMENT_TONE_MAP = {
  ENTERPRISE: "violet",
  SMB: "sky",
  SELF_SERVE: "slate",
} as const;

const STATUS_FILTERS: Array<{ value: TransactionStatus | undefined; label: string }> = [
  { value: undefined, label: "Все" },
  { value: "PAID", label: "PAID" },
  { value: "FAILED", label: "FAILED" },
  { value: "REFUNDED", label: "REFUNDED" },
];

interface TransactionsVirtualTableProps {
  items: TransactionModel[];
  total: number;
  page: number;
  pageSize: 25 | 50 | 100;
  totalPages: number;
  statusFilter: TransactionStatus | undefined;
  searchQuery: string;
  sortBy: TransactionSortBy;
  sortDir: SortDirection;
  isLoading: boolean;
  headerAction?: ReactNode;
  onChangeStatus: (status: TransactionStatus | undefined) => void;
  onChangeSearch: (search: string) => void;
  onChangeSort: (sortBy: TransactionSortBy) => void;
  onChangePage: (page: number) => void;
  onChangePageSize: (pageSize: 25 | 50 | 100) => void;
}

export function TransactionsVirtualTable({
  items,
  total,
  page,
  pageSize,
  totalPages,
  statusFilter,
  searchQuery,
  sortBy,
  sortDir,
  isLoading,
  headerAction,
  onChangeStatus,
  onChangeSearch,
  onChangeSort,
  onChangePage,
  onChangePageSize,
}: TransactionsVirtualTableProps) {
  const [prevSearchQuery, setPrevSearchQuery] = useState(searchQuery);
  const [draftSearch, setDraftSearch] = useState(searchQuery);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  if (prevSearchQuery !== searchQuery) {
    setPrevSearchQuery(searchQuery);
    setDraftSearch(searchQuery);
  }

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [page, pageSize, statusFilter, searchQuery, sortBy, sortDir]);

  const handleSearchInput = (nextValue: string) => {
    setDraftSearch(nextValue);
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
    }
    searchTimerRef.current = setTimeout(() => {
      onChangeSearch(nextValue.trim());
    }, 300);
  };

  const columns = useMemo(
    () => [
      columnHelper.accessor("occurredAt", {
        header: "Дата",
        cell: (info) => <span className="font-mono text-xs text-slate-400">{formatDateTime(info.getValue())}</span>,
      }),
      columnHelper.accessor("customerName", {
        header: "Клиент",
        cell: (info) => {
          const name = info.getValue();
          return (
            <span title={name} className="block truncate font-medium text-slate-200">
              {name}
            </span>
          );
        },
      }),
      columnHelper.accessor("segment", {
        header: "Сегмент",
        cell: (info) => {
          const seg = info.getValue();
          return <StatusBadge tone={SEGMENT_TONE_MAP[seg]}>{seg}</StatusBadge>;
        },
      }),
      columnHelper.accessor("amount", {
        id: "amountCents",
        header: "Сумма",
        cell: (info) => <span className="font-mono text-xs text-slate-100">{formatExactUsd(info.getValue())}</span>,
      }),
      columnHelper.accessor("status", {
        header: "Статус",
        cell: (info) => {
          const meta = STATUS_BADGE_MAP[info.getValue()];
          return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
        },
      }),
      columnHelper.accessor("failureCode", {
        header: "Код ошибки",
        cell: (info) => {
          const code = info.getValue();
          return code ? (
            <code
              title={code}
              className="block max-w-full truncate rounded bg-rose-950/60 px-1.5 py-0.5 font-mono text-[11px] text-rose-300"
            >
              {code}
            </code>
          ) : (
            <span className="text-xs text-slate-600">—</span>
          );
        },
      }),
    ],
    [],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: items,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualPagination: true,
  });

  const rows = table.getRowModel().rows;
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 44,
    overscan: 10,
  });

  const renderSortIcon = (colId: string) => {
    if (colId !== "occurredAt" && colId !== "amountCents" && colId !== "status") {
      return null;
    }
    if (sortBy !== colId) {
      return <ArrowUpDown className="h-3 w-3 text-slate-500" />;
    }
    return sortDir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-sky-400" />
    ) : (
      <ArrowDown className="h-3 w-3 text-sky-400" />
    );
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Реестр транзакций (виртуализированный)</h2>
          <p className="text-xs text-slate-400">
            Найдено записей: <span className="font-mono text-slate-200">{formatNumber(total)}</span> · TanStack Table +
            Virtual
          </p>
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {headerAction ?? null}
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              type="search"
              value={draftSearch}
              onChange={(e) => handleSearchInput(e.target.value)}
              placeholder="Клиент или код ошибки..."
              aria-label="Поиск транзакций"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:w-56"
            />
          </div>

          <div
            role="group"
            aria-label="Фильтр по статусу транзакций"
            className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/80 p-1"
          >
            {STATUS_FILTERS.map((opt) => {
              const isSelected = opt.value === statusFilter;
              return (
                <button
                  key={opt.label}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onChangeStatus(opt.value)}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                    isSelected ? "bg-sky-500 text-slate-950" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        className="mt-4 h-[430px] overflow-x-auto overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60"
      >
        <table aria-label="Таблица транзакций" className="block w-full min-w-[590px] text-left">
          <thead className="sticky top-0 z-10 block border-b border-slate-800 bg-slate-900/95 backdrop-blur">
            <tr className="grid grid-cols-[92px_minmax(115px,1.2fr)_92px_82px_72px_minmax(125px,1fr)] gap-2 px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {table.getHeaderGroups()[0]?.headers.map((header) => {
                const colId = header.column.id;
                const isSortable = colId === "occurredAt" || colId === "amountCents" || colId === "status";
                const ariaSort = isSortable
                  ? sortBy === colId
                    ? sortDir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                  : undefined;

                return (
                  <th
                    key={header.id}
                    aria-sort={ariaSort}
                    className="flex items-center gap-1 whitespace-nowrap font-semibold"
                  >
                    {isSortable ? (
                      <button
                        type="button"
                        onClick={() => onChangeSort(colId)}
                        className="inline-flex items-center gap-1 rounded text-left transition hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {renderSortIcon(colId)}
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody
            className="relative block w-full"
            style={{ height: `${rows.length === 0 ? 370 : rowVirtualizer.getTotalSize()}px` }}
          >
            {rows.length === 0 ? (
              <tr className="flex h-full items-center justify-center text-xs text-slate-500">
                <td colSpan={columns.length}>
                  {isLoading ? "Загрузка транзакций..." : "Нет транзакций по заданным фильтрам"}
                </td>
              </tr>
            ) : (
              rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const row = rows[virtualRow.index];
                if (!row) return null;
                return (
                  <tr
                    key={row.id}
                    style={{
                      height: `${virtualRow.size}px`,
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                    className="absolute top-0 left-0 grid w-full grid-cols-[92px_minmax(115px,1.2fr)_92px_82px_72px_minmax(125px,1fr)] items-center gap-2 border-b border-slate-900/80 px-3 text-xs transition hover:bg-slate-900/50"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="min-w-0">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <span>Строк на странице:</span>
          <select
            aria-label="Размер страницы"
            value={pageSize}
            onChange={(e) => onChangePageSize(Number(e.target.value) as 25 | 50 | 100)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <span>
            Страница <strong className="text-slate-200">{page}</strong> из{" "}
            <strong className="text-slate-200">{Math.max(1, totalPages)}</strong>
          </span>
          <button
            type="button"
            disabled={page <= 1 || isLoading}
            onClick={() => onChangePage(page - 1)}
            aria-label="Предыдущая страница"
            className="rounded border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={page >= totalPages || isLoading}
            onClick={() => onChangePage(page + 1)}
            aria-label="Следующая страница"
            className="rounded border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
}
