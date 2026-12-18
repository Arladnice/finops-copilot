"use client";

import { Download, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  downloadExportCsv,
  enqueueTransactionsExport,
  fetchExportJobStatus,
} from "@entities/transaction/api/transactions-api";
import { type CreateExportRequest } from "@finops/shared";
import { ApiError } from "@shared/api/http-client";

const MAX_POLL_ATTEMPTS = 60;
const POLL_INTERVAL_MS = 350;

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };

    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

interface ExportCsvButtonProps {
  workspaceId: string;
  filters: CreateExportRequest;
  canExport: boolean;
  onExportCompleted?: () => void;
}

export function ExportCsvButton({ workspaceId, filters, canExport, onExportCompleted }: ExportCsvButtonProps) {
  const filtersKey = `${workspaceId}:${filters.periodDays ?? ""}:${filters.segment ?? ""}:${filters.status ?? ""}:${filters.search ?? ""}`;

  const [isExporting, setIsExporting] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [prevFiltersKey, setPrevFiltersKey] = useState(filtersKey);
  const abortRef = useRef<AbortController | null>(null);

  if (prevFiltersKey !== filtersKey) {
    setPrevFiltersKey(filtersKey);
    if (!isExporting) {
      setStatusLabel(null);
      setErrorMessage(null);
    }
  }

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleExport = async () => {
    if (!canExport || isExporting) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsExporting(true);
    setErrorMessage(null);
    setStatusLabel("В очереди BullMQ...");

    try {
      const initialJob = await enqueueTransactionsExport(workspaceId, filters, controller.signal);
      let current = initialJob;

      for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
        if (controller.signal.aborted) {
          return;
        }
        if (current.status === "completed" || current.status === "failed") {
          break;
        }

        setStatusLabel(`BullMQ: ${current.progress}%`);
        await abortableSleep(POLL_INTERVAL_MS, controller.signal);
        current = await fetchExportJobStatus(workspaceId, initialJob.jobId, controller.signal);
      }

      if (controller.signal.aborted) {
        return;
      }

      if (current.status === "completed" && current.filename) {
        setStatusLabel(`Готово (${current.rowCount ?? 0} строк)`);
        await downloadExportCsv(workspaceId, current.jobId, current.filename, controller.signal);
        if (!controller.signal.aborted) {
          onExportCompleted?.();
        }
      } else if (current.status === "failed") {
        setStatusLabel(null);
        setErrorMessage(current.error ?? "Ошибка экспорта");
      } else {
        setStatusLabel(null);
        setErrorMessage("Таймаут ожидания экспорта. Попробуйте сузить фильтры.");
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatusLabel(null);
        setErrorMessage(error instanceof ApiError ? error.message : "Ошибка экспорта");
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsExporting(false);
      }
    }
  };

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        disabled={!canExport || isExporting}
        title={canExport ? "Асинхронный CSV-экспорт через BullMQ" : "Доступно только для OWNER / ANALYST"}
        onClick={() => void handleExport()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-45"
      >
        {isExporting ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
        ) : (
          <Download className="h-3.5 w-3.5" />
        )}
        Экспорт CSV
      </button>
      {errorMessage ? (
        <span role="alert" className="font-mono text-[11px] text-rose-400">
          {errorMessage}
        </span>
      ) : (
        <span aria-live="polite" className="font-mono text-[11px] text-slate-400">
          {statusLabel ?? ""}
        </span>
      )}
    </div>
  );
}
