"use client";

import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Loader2,
  Lock,
  Play,
  Square,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";

import { useSession } from "@entities/session/model/useSession";
import { type AgentRunDto, type AgentRunStatus, type AgentWidget } from "@finops/shared";
import { formatDateTime, formatNumber } from "@shared/lib/formatters";
import { AnalyticsChart } from "@shared/ui/analytics-chart";
import { MarkdownContent } from "@shared/ui/markdown-content";
import { StatusBadge } from "@shared/ui/status-badge";

import { COPILOT_SAMPLE_PROMPTS, type CopilotStreamStatus, type CopilotTraceStep } from "../model/useCopilotStream";

const STATUS_META: Record<
  CopilotStreamStatus,
  { tone: "sky" | "emerald" | "amber" | "rose" | "slate"; label: string }
> = {
  idle: { tone: "slate", label: "" },
  running: { tone: "sky", label: "Выполняется..." },
  completed: { tone: "emerald", label: "Завершено" },
  cancelled: { tone: "amber", label: "Остановлено" },
  failed: { tone: "rose", label: "Ошибка" },
};

function formatDurationMs(durationMs: number): string {
  if (durationMs < 1000) {
    return `${durationMs} ms`;
  }
  return `${(durationMs / 1000).toFixed(1)} с`;
}

function RunStatusIcon({ status }: { status: AgentRunStatus }) {
  switch (status) {
    case "COMPLETED":
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-label="Завершено" />;
    case "FAILED":
      return <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" aria-label="Ошибка" />;
    case "CANCELLED":
      return <XCircle className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-label="Остановлено" />;
    case "RUNNING":
    case "QUEUED":
      return <Clock className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-label="Выполняется" />;
  }
}

function WidgetRenderer({ widget }: { widget: AgentWidget }) {
  if (widget.kind === "chart") {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
        <AnalyticsChart
          title={widget.title}
          chartType={widget.chartType}
          series={widget.series}
          accentColor={widget.chartType === "bar" ? "rose" : "sky"}
          height={175}
        />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
      <div className="mb-2 text-xs font-semibold text-slate-200">{widget.title}</div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-slate-400">
              {widget.columns.map((col) => (
                <th key={col} className="py-1.5 pr-3 font-medium">
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {widget.rows.map((row, rowIdx) => (
              <tr key={`${row.join("|")}-${rowIdx}`} className="border-b border-slate-900 text-slate-200">
                {row.map((cell, cellIdx) => (
                  <td key={`${widget.columns[cellIdx] ?? cellIdx}`} className="py-1.5 pr-3">
                    {cell === null ? "—" : String(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CopilotStepsList({ steps }: { steps: CopilotTraceStep[] }) {
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});

  if (steps.length === 0) {
    return null;
  }

  const toggleStep = (stepId: string) => {
    setExpandedStepIds((prev) => ({ ...prev, [stepId]: !prev[stepId] }));
  };

  return (
    <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Трассировка шагов</div>
      <ul className="space-y-1.5">
        {steps.map((step) => {
          const isExpanded = Boolean(expandedStepIds[step.id]);
          const hasDetails = Boolean(step.argsFull || step.argsPreview || step.durationMs !== undefined);
          return (
            <li key={step.id} className="rounded-lg border border-slate-800/80 bg-slate-900/60 text-xs">
              <button
                type="button"
                aria-expanded={isExpanded}
                onClick={() => toggleStep(step.id)}
                className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-slate-800/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {hasDetails ? (
                    isExpanded ? (
                      <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />
                    )
                  ) : null}
                  {step.status === "running" ? (
                    <Clock className="h-3.5 w-3.5 shrink-0 animate-pulse text-sky-400" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  )}
                  <span className="truncate font-medium text-slate-200">
                    {step.toolName ? (
                      <span className="inline-flex items-center gap-1 font-mono text-sky-300">
                        <Wrench className="h-3 w-3" />
                        {step.toolName}
                      </span>
                    ) : (
                      step.label
                    )}
                  </span>
                  {step.argsPreview && !isExpanded ? (
                    <span className="hidden truncate font-mono text-[11px] text-slate-500 sm:inline">
                      {step.argsPreview}
                    </span>
                  ) : null}
                </div>
                {step.durationMs !== undefined ? (
                  <span className="font-mono text-[11px] text-slate-400">{step.durationMs} ms</span>
                ) : null}
              </button>

              {isExpanded ? (
                <div className="border-t border-slate-800/80 px-3 py-2 text-[11px] text-slate-300">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                    <span>Шаг: {step.label}</span>
                    {step.durationMs !== undefined ? (
                      <span className="font-mono">Длительность: {step.durationMs} ms</span>
                    ) : null}
                  </div>
                  {step.argsFull || step.argsPreview ? (
                    <pre className="mt-1.5 max-h-40 overflow-auto rounded-md border border-slate-800 bg-slate-950 p-2 font-mono text-[11px] text-sky-200">
                      {step.argsFull ?? step.argsPreview}
                    </pre>
                  ) : (
                    <div className="mt-1 text-slate-500">Аргументы не передавались</div>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface CopilotRunHistoryProps {
  recentRuns: AgentRunDto[];
  totalRuns: number;
  activeRunId: string | null;
  hasMoreRuns: boolean;
  isLoadingMoreRuns: boolean;
  canRunCopilot: boolean;
  currentRole: string | null;
  currentUserId: string | null;
  onSelectRun: (runId: string) => Promise<void>;
  onLoadMoreRuns?: () => Promise<void>;
  onDeleteRun?: (runId: string) => Promise<void>;
}

function CopilotRunHistory({
  recentRuns,
  totalRuns,
  activeRunId,
  hasMoreRuns,
  isLoadingMoreRuns,
  canRunCopilot,
  currentRole,
  currentUserId,
  onSelectRun,
  onLoadMoreRuns,
  onDeleteRun,
}: CopilotRunHistoryProps) {
  const [deletingId, setDeletingId] = useState<string | null>(null);

  if (recentRuns.length === 0) {
    return null;
  }

  const displayTotal = Math.max(totalRuns, recentRuns.length);

  const handleDelete = async (runId: string) => {
    if (!onDeleteRun || deletingId) {
      return;
    }
    setDeletingId(runId);
    try {
      await onDeleteRun(runId);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="border-t border-slate-800 pt-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">История запусков</span>
        <span className="font-mono text-[11px] text-slate-500">
          Показано {recentRuns.length} из {displayTotal}
        </span>
      </div>

      <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
        {recentRuns.map((run) => {
          const isActive = activeRunId === run.id;
          const isDeleting = deletingId === run.id;
          return (
            <li
              key={run.id}
              className={`flex items-center gap-1.5 rounded-lg border transition ${
                isActive
                  ? "border-sky-500/60 bg-sky-500/10 text-slate-100"
                  : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700"
              }`}
            >
              <button
                type="button"
                aria-current={isActive ? "true" : undefined}
                title={run.prompt}
                onClick={() => void onSelectRun(run.id)}
                className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <RunStatusIcon status={run.status} />
                  <span className="truncate">{run.prompt}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-slate-400">
                  <span>{formatDateTime(run.createdAt)}</span>
                  {run.durationMs > 0 ? (
                    <span className="text-slate-500">{formatDurationMs(run.durationMs)}</span>
                  ) : null}
                </div>
              </button>

              {canRunCopilot &&
              onDeleteRun &&
              (currentRole === "OWNER" || (Boolean(currentUserId) && run.userId === currentUserId)) ? (
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => void handleDelete(run.id)}
                  aria-label="Удалить запуск"
                  title="Удалить запуск из истории"
                  className="mr-1.5 inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-40"
                >
                  {isDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>

      {hasMoreRuns && onLoadMoreRuns ? (
        <div className="mt-2 flex justify-center">
          <button
            type="button"
            disabled={isLoadingMoreRuns}
            onClick={() => void onLoadMoreRuns()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-50"
          >
            {isLoadingMoreRuns ? <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" /> : null}
            {isLoadingMoreRuns ? "Загрузка..." : "Показать ещё"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface CopilotWorkspaceProps {
  prompt: string;
  status: CopilotStreamStatus;
  activeRunId?: string | null;
  steps: CopilotTraceStep[];
  widgets: AgentWidget[];
  streamedText: string;
  errorMessage: string | null;
  remainingQuota: number;
  dailyAiQuota: number;
  llmMode?: "demo" | "openai_compatible";
  llmModel?: string;
  recentRuns: AgentRunDto[];
  totalRuns?: number;
  hasMoreRuns?: boolean;
  isLoadingHistory?: boolean;
  isLoadingMoreRuns?: boolean;
  isFallbackUsed?: boolean;
  lastRunDurationMs?: number | null;
  lastRunTokens?: number | null;
  onChangePrompt: (prompt: string) => void;
  onStartRun: (prompt: string) => Promise<void>;
  onStopRun: () => Promise<void>;
  onSelectRun: (runId: string) => Promise<void>;
  onLoadMoreRuns?: () => Promise<void>;
  onDeleteRun?: (runId: string) => Promise<void>;
}

export function CopilotWorkspace({
  prompt,
  status,
  activeRunId = null,
  steps,
  widgets,
  streamedText,
  errorMessage,
  remainingQuota,
  dailyAiQuota,
  llmMode,
  llmModel,
  recentRuns,
  totalRuns = recentRuns.length,
  hasMoreRuns = false,
  isLoadingHistory = false,
  isLoadingMoreRuns = false,
  isFallbackUsed = false,
  lastRunDurationMs = null,
  lastRunTokens = null,
  onChangePrompt,
  onStartRun,
  onStopRun,
  onSelectRun,
  onLoadMoreRuns,
  onDeleteRun,
}: CopilotWorkspaceProps) {
  const { canRunCopilot, role, activeMembership, user } = useSession();
  const effectiveRole = activeMembership?.role ?? role ?? null;
  const currentUserId = user?.id ?? null;
  const [isCopied, setIsCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const isRunning = status === "running";
  const statusMeta = STATUS_META[status];

  const triggerRun = () => {
    if (!prompt.trim() || prompt.trim().length < 3 || !canRunCopilot || isRunning) {
      return;
    }
    void onStartRun(prompt.trim());
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    triggerRun();
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      triggerRun();
    }
  };

  const handleCopyMarkdown = async () => {
    if (!streamedText || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(streamedText);
      setIsCopied(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setIsCopied(false);
      }, 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleDownloadMarkdown = () => {
    if (!streamedText) {
      return;
    }
    const timestamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const markdownBody = `# FinOps Copilot Postmortem\n\n**Запрос:** ${prompt}\n\n---\n\n${streamedText}\n`;
    const blob = new Blob([markdownBody], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `finops-postmortem-${timestamp}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-sky-400" />
            <h2 className="text-base font-semibold text-slate-100">AI Copilot (SSE-пайплайн)</h2>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Цикл Planner → Zod Tools → pgvector RAG → Verifier в реальном времени
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {llmMode ? (
            <StatusBadge tone={llmMode === "openai_compatible" ? "violet" : "sky"}>
              {llmMode === "openai_compatible" ? `LLM: ${llmModel ?? "custom"}` : "Demo Simulator"}
            </StatusBadge>
          ) : null}
          <StatusBadge tone="emerald">
            Квота: {remainingQuota} / {dailyAiQuota} в день
          </StatusBadge>
        </div>
      </div>

      {!canRunCopilot ? (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            Роль <strong>{role}</strong> имеет доступ только на чтение. Для запуска AI-расследований переключитесь на{" "}
            <strong>OWNER</strong> или <strong>ANALYST</strong>.
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        {COPILOT_SAMPLE_PROMPTS.map((sample) => (
          <button
            key={sample}
            type="button"
            disabled={isRunning}
            onClick={() => onChangePrompt(sample)}
            className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-left text-[11px] text-slate-300 transition hover:border-sky-500/40 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-50"
          >
            {sample}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="space-y-2.5">
        <textarea
          rows={3}
          value={prompt}
          onChange={(e) => onChangePrompt(e.target.value)}
          onKeyDown={handleTextareaKeyDown}
          disabled={!canRunCopilot || isRunning}
          placeholder="Опишите финансовую аномалию или задайте вопрос по базе транзакций... (Ctrl+Enter — отправить)"
          aria-label="Запрос к AI Copilot"
          className="w-full resize-none rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-60"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isRunning ? (
              <button
                type="button"
                onClick={() => void onStopRun()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Остановить
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canRunCopilot || prompt.trim().length < 3}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Запустить расследование
              </button>
            )}
            <span className="hidden text-[11px] text-slate-500 sm:inline">Ctrl+Enter</span>
          </div>

          <div aria-live="polite" className="flex flex-wrap items-center gap-1.5">
            {isLoadingHistory ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
                Загрузка запуска...
              </span>
            ) : null}
            {status !== "idle" ? <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge> : null}
            {isFallbackUsed ? <StatusBadge tone="amber">Fallback → Demo</StatusBadge> : null}
            {lastRunDurationMs !== null && lastRunDurationMs > 0 ? (
              <span className="font-mono text-[11px] text-slate-400">{formatDurationMs(lastRunDurationMs)}</span>
            ) : null}
            {lastRunTokens !== null && lastRunTokens > 0 ? (
              <span className="font-mono text-[11px] text-slate-500">{formatNumber(lastRunTokens)} tok</span>
            ) : null}
          </div>
        </div>
      </form>

      {errorMessage ? (
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          {errorMessage}
        </div>
      ) : null}

      <CopilotStepsList steps={steps} />

      {widgets.length > 0 ? (
        <div className="space-y-3">
          {widgets.map((widget) => (
            <WidgetRenderer key={`${widget.kind}-${widget.title}`} widget={widget} />
          ))}
        </div>
      ) : null}

      {streamedText ? (
        <div className="rounded-xl border border-slate-800 bg-slate-950/80">
          <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-3.5 py-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Отчёт расследования
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyMarkdown()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                {isCopied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {isCopied ? "Скопировано" : "Копировать"}
              </button>
              <button
                type="button"
                onClick={handleDownloadMarkdown}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <Download className="h-3 w-3" />
                Скачать .md
              </button>
            </div>
          </div>
          <div className="max-h-[440px] overflow-y-auto p-4">
            <MarkdownContent content={streamedText} />
          </div>
        </div>
      ) : null}

      <CopilotRunHistory
        recentRuns={recentRuns}
        totalRuns={totalRuns}
        activeRunId={activeRunId}
        hasMoreRuns={hasMoreRuns}
        isLoadingMoreRuns={isLoadingMoreRuns}
        canRunCopilot={canRunCopilot}
        currentRole={effectiveRole}
        currentUserId={currentUserId}
        onSelectRun={onSelectRun}
        onLoadMoreRuns={onLoadMoreRuns}
        onDeleteRun={onDeleteRun}
      />
    </section>
  );
}
