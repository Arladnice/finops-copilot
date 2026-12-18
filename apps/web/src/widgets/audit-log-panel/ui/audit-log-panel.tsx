import { ClipboardList, Lock } from "lucide-react";

import type { AuditLogDto } from "@finops/shared";
import { formatDateTime } from "@shared/lib/formatters";
import { StatusBadge } from "@shared/ui/status-badge";

interface AuditLogPanelProps {
  logs: AuditLogDto[];
  canViewAudit: boolean;
  isLoading?: boolean;
}

export function AuditLogPanel({ logs, canViewAudit, isLoading = false }: AuditLogPanelProps) {
  const isSkeletonVisible = canViewAudit && isLoading && logs.length === 0;

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5" aria-busy={isLoading}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-slate-400" />
          <h2 className="text-base font-semibold text-slate-100">Журнал аудита (AuditLog)</h2>
        </div>
        <StatusBadge tone="slate">{isSkeletonVisible ? "Загрузка..." : `${logs.length} записей`}</StatusBadge>
      </div>

      {!canViewAudit ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
          <Lock className="h-4 w-4 shrink-0 text-slate-500" />
          Журнал аудита доступен только для ролей OWNER и ANALYST.
        </div>
      ) : isSkeletonVisible ? (
        <div
          data-testid="audit-log-skeleton"
          aria-label="Загрузка журнала аудита"
          className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
        >
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="animate-pulse rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="h-3.5 w-28 rounded bg-slate-800" />
                <div className="h-3 w-20 rounded bg-slate-800/70" />
              </div>
              <div className="mt-2 h-3 w-36 rounded bg-slate-800/70" />
            </div>
          ))}
        </div>
      ) : logs.length === 0 ? (
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-center text-xs text-slate-500">
          События аудита пока не зафиксированы. Запустите AI Copilot или CSV-экспорт, чтобы увидеть запись в журнале.
        </div>
      ) : (
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {logs.map((entry) => (
            <div key={entry.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <code className="font-mono font-semibold text-sky-300">{entry.action}</code>
                <span className="font-mono text-[11px] text-slate-500">{formatDateTime(entry.createdAt)}</span>
              </div>
              <div className="mt-1 truncate text-[11px] text-slate-400">{entry.userEmail ?? "system"}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
