"use client";

import { Bot, CheckCircle2, Clock, Lock, Play, Square, Wrench, XCircle } from "lucide-react";
import { type FormEvent } from "react";

import { useSession } from "@entities/session/model/useSession";
import { type AgentRunDto, type AgentWidget } from "@finops/shared";
import { AnalyticsChart } from "@shared/ui/analytics-chart";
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
  if (steps.length === 0) {
    return null;
  }

  return (
    <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Трассировка шагов</div>
      <ul className="space-y-1.5">
        {steps.map((step) => (
          <li
            key={step.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/60 px-2.5 py-1.5 text-xs"
          >
            <div className="flex min-w-0 items-center gap-2">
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
              {step.argsPreview ? (
                <span className="hidden truncate font-mono text-[11px] text-slate-500 sm:inline">
                  {step.argsPreview}
                </span>
              ) : null}
            </div>
            {step.durationMs !== undefined ? (
              <span className="font-mono text-[11px] text-slate-400">{step.durationMs} ms</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CopilotRunHistory({
  recentRuns,
  onSelectRun,
}: {
  recentRuns: AgentRunDto[];
  onSelectRun: (runId: string) => Promise<void>;
}) {
  if (recentRuns.length === 0) {
    return null;
  }

  return (
    <div className="border-t border-slate-800 pt-3">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">История запусков</div>
      <div className="flex flex-wrap gap-1.5">
        {recentRuns.map((run) => (
          <button
            key={run.id}
            type="button"
            onClick={() => void onSelectRun(run.id)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-slate-700 hover:text-slate-100"
          >
            {run.status === "FAILED" || run.status === "CANCELLED" ? (
              <XCircle className="h-3 w-3 text-amber-400" />
            ) : (
              <CheckCircle2 className="h-3 w-3 text-emerald-400" />
            )}
            <span className="max-w-[180px] truncate">{run.prompt}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export interface CopilotWorkspaceProps {
  prompt: string;
  status: CopilotStreamStatus;
  steps: CopilotTraceStep[];
  widgets: AgentWidget[];
  streamedText: string;
  errorMessage: string | null;
  remainingQuota: number;
  dailyAiQuota: number;
  llmMode?: "demo" | "openai_compatible";
  llmModel?: string;
  recentRuns: AgentRunDto[];
  onChangePrompt: (prompt: string) => void;
  onStartRun: (prompt: string) => Promise<void>;
  onStopRun: () => Promise<void>;
  onSelectRun: (runId: string) => Promise<void>;
}

export function CopilotWorkspace({
  prompt,
  status,
  steps,
  widgets,
  streamedText,
  errorMessage,
  remainingQuota,
  dailyAiQuota,
  llmMode,
  llmModel,
  recentRuns,
  onChangePrompt,
  onStartRun,
  onStopRun,
  onSelectRun,
}: CopilotWorkspaceProps) {
  const { canRunCopilot, role } = useSession();

  const isRunning = status === "running";
  const statusMeta = STATUS_META[status];

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!prompt.trim() || !canRunCopilot || isRunning) {
      return;
    }
    void onStartRun(prompt.trim());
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
            className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-left text-[11px] text-slate-300 transition hover:border-sky-500/40 hover:text-sky-200 disabled:opacity-50"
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
          disabled={!canRunCopilot || isRunning}
          placeholder="Опишите финансовую аномалию или задайте вопрос по базе транзакций..."
          aria-label="Запрос к AI Copilot"
          className="w-full resize-none rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none disabled:opacity-60"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isRunning ? (
              <button
                type="button"
                onClick={() => void onStopRun()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-400"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Остановить
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canRunCopilot || prompt.trim().length < 3}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Запустить расследование
              </button>
            )}
          </div>

          {status !== "idle" ? <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge> : null}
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
        <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 text-xs leading-relaxed whitespace-pre-wrap text-slate-200">
          {streamedText}
        </div>
      ) : null}

      <CopilotRunHistory recentRuns={recentRuns} onSelectRun={onSelectRun} />
    </section>
  );
}
