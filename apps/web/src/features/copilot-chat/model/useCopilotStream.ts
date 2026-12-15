"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  cancelAgentRun,
  createAgentRun,
  deleteAgentRun,
  fetchAgentRun,
  fetchAgentRuns,
  subscribeAgentStream,
} from "@entities/agent/api/agent-api";
import { type AgentRunDto, type AgentSseEvent, type AgentWidget, emitWidgetInputSchema } from "@finops/shared";
import { ApiError } from "@shared/api/http-client";

const RUNS_PAGE_SIZE = 6;

export const COPILOT_SAMPLE_PROMPTS = [
  "Почему выросли отказы в Enterprise за последние дни?",
  "Проверь аномалии возвратов по тарифу Pro Monthly",
  "Покажи динамику выручки по дням за 30 дней",
];

export interface CopilotTraceStep {
  id: string;
  label: string;
  toolName?: string;
  argsPreview?: string;
  argsFull?: string;
  durationMs?: number;
  status: "running" | "done";
}

export type CopilotStreamStatus = "idle" | "running" | "completed" | "cancelled" | "failed";

function formatArgsPreview(raw: unknown): { preview?: string; full?: string } {
  if (raw === null || raw === undefined) {
    return {};
  }
  const compact = JSON.stringify(raw);
  const full = JSON.stringify(raw, null, 2);
  if (!compact || compact === "{}") {
    return { full };
  }
  return {
    preview: compact.length > 90 ? `${compact.slice(0, 90)}…` : compact,
    full,
  };
}

function mergeUniqueRuns(existing: AgentRunDto[], incoming: AgentRunDto[]): AgentRunDto[] {
  const seen = new Set(existing.map((run) => run.id));
  const merged = [...existing];
  for (const run of incoming) {
    if (!seen.has(run.id)) {
      seen.add(run.id);
      merged.push(run);
    }
  }
  return merged;
}

export function useCopilotStream(
  workspaceId: string | undefined,
  dailyAiQuota: number,
  userId?: string,
  onRunCompleted?: () => void,
) {
  const scopeKey = `${workspaceId ?? ""}:${userId ?? ""}`;
  const [prevScopeKey, setPrevScopeKey] = useState(scopeKey);

  const [prompt, setPrompt] = useState(COPILOT_SAMPLE_PROMPTS[0] ?? "");
  const [status, setStatus] = useState<CopilotStreamStatus>("idle");
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [steps, setSteps] = useState<CopilotTraceStep[]>([]);
  const [widgets, setWidgets] = useState<AgentWidget[]>([]);
  const [streamedText, setStreamedText] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [remainingQuota, setRemainingQuota] = useState<number | null>(null);
  const [recentRuns, setRecentRuns] = useState<AgentRunDto[]>([]);
  const [totalRuns, setTotalRuns] = useState(0);
  const [runsPage, setRunsPage] = useState(1);
  const [hasMoreRuns, setHasMoreRuns] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isLoadingMoreRuns, setIsLoadingMoreRuns] = useState(false);
  const [isFallbackUsed, setIsFallbackUsed] = useState(false);
  const [lastRunDurationMs, setLastRunDurationMs] = useState<number | null>(null);
  const [lastRunTokens, setLastRunTokens] = useState<number | null>(null);

  if (prevScopeKey !== scopeKey) {
    setPrevScopeKey(scopeKey);
    setPrompt(COPILOT_SAMPLE_PROMPTS[0] ?? "");
    setStatus("idle");
    setActiveRunId(null);
    setSteps([]);
    setWidgets([]);
    setStreamedText("");
    setErrorMessage(null);
    setRemainingQuota(null);
    setRecentRuns([]);
    setTotalRuns(0);
    setRunsPage(1);
    setHasMoreRuns(false);
    setIsLoadingHistory(false);
    setIsLoadingMoreRuns(false);
    setIsFallbackUsed(false);
    setLastRunDurationMs(null);
    setLastRunTokens(null);
  }

  const abortControllerRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const statusRef = useRef<CopilotStreamStatus>("idle");
  const onRunCompletedRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    onRunCompletedRef.current = onRunCompleted;
  }, [onRunCompleted]);

  useEffect(() => {
    activeRunIdRef.current = activeRunId;
  }, [activeRunId]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const loadRecentRuns = useCallback(async () => {
    if (!workspaceId) {
      return;
    }
    try {
      const res = await fetchAgentRuns(workspaceId, 1, RUNS_PAGE_SIZE);
      setRecentRuns(res.items);
      setTotalRuns(res.total);
      setRunsPage(1);
      setHasMoreRuns(res.page < res.totalPages);
    } catch {
      // Non-blocking history fetch
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId) {
      return;
    }
    const controller = new AbortController();
    const fetchInitialRuns = async () => {
      try {
        const res = await fetchAgentRuns(workspaceId, 1, RUNS_PAGE_SIZE, controller.signal);
        if (!controller.signal.aborted) {
          setRecentRuns(res.items);
          setTotalRuns(res.total);
          setRunsPage(1);
          setHasMoreRuns(res.page < res.totalPages);
        }
      } catch {
        // Non-blocking history fetch
      }
    };
    void fetchInitialRuns();
    return () => {
      controller.abort();
      abortControllerRef.current?.abort();
    };
  }, [workspaceId, userId]);

  const handleSseEvent = useCallback((event: AgentSseEvent) => {
    switch (event.type) {
      case "step.started": {
        setSteps((prev) => [
          ...prev,
          {
            id: `step-${event.stepIndex}-${prev.length}`,
            label: event.title,
            status: "running",
          },
        ]);
        break;
      }
      case "tool.called": {
        const { preview, full } = formatArgsPreview(event.args);
        setSteps((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last) {
            next[next.length - 1] = {
              ...last,
              toolName: event.tool,
              argsPreview: preview,
              argsFull: full,
            };
          }
          return next;
        });
        break;
      }
      case "tool.finished": {
        setSteps((prev) =>
          prev.map((step) =>
            step.toolName === event.tool && step.status === "running"
              ? { ...step, durationMs: event.durationMs, status: "done" }
              : step,
          ),
        );
        break;
      }
      case "artifact.created": {
        setWidgets((prev) => [...prev, event.widget]);
        break;
      }
      case "message.delta": {
        setStreamedText((prev) => prev + event.delta);
        break;
      }
      case "run.completed": {
        setStatus("completed");
        setSteps((prev) => prev.map((s) => ({ ...s, status: "done" })));
        setIsFallbackUsed(Boolean(event.fallbackUsed));
        setLastRunDurationMs(event.durationMs);
        setLastRunTokens(event.totalTokens);
        onRunCompletedRef.current?.();
        break;
      }
      case "run.cancelled": {
        setStatus("cancelled");
        break;
      }
      case "run.failed": {
        setStatus("failed");
        setErrorMessage(event.message);
        break;
      }
    }
  }, []);

  const startRun = useCallback(
    async (targetPrompt: string) => {
      if (!workspaceId) return;

      const previousRunId = statusRef.current === "running" ? activeRunIdRef.current : null;
      abortControllerRef.current?.abort();
      if (previousRunId) {
        void cancelAgentRun(previousRunId).catch(() => undefined);
      }

      setPrompt(targetPrompt);
      setStatus("running");
      setSteps([]);
      setWidgets([]);
      setStreamedText("");
      setErrorMessage(null);
      setIsFallbackUsed(false);
      setLastRunDurationMs(null);
      setLastRunTokens(null);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const created = await createAgentRun(workspaceId, targetPrompt);
        if (controller.signal.aborted) {
          return;
        }
        setActiveRunId(created.run.id);
        setRemainingQuota(created.remainingDailyQuota);

        await subscribeAgentStream(created.run.id, controller.signal, handleSseEvent);
        if (!controller.signal.aborted) {
          await loadRecentRuns();
        }
      } catch (error) {
        if (controller.signal.aborted) {
          if (abortControllerRef.current === controller) {
            setStatus("cancelled");
          }
          return;
        }
        setStatus("failed");
        setErrorMessage(error instanceof ApiError ? error.message : "Не удалось выполнить расследование AI-агента");
      }
    },
    [handleSseEvent, loadRecentRuns, workspaceId],
  );

  const stopRun = useCallback(async () => {
    abortControllerRef.current?.abort();
    const targetRunId = activeRunIdRef.current;
    setStatus("cancelled");
    if (targetRunId) {
      try {
        await cancelAgentRun(targetRunId);
        await loadRecentRuns();
      } catch {
        // Already completed or aborted
      }
    }
  }, [loadRecentRuns]);

  const loadHistoricalRun = useCallback(
    async (runId: string) => {
      if (!workspaceId) return;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setErrorMessage(null);
      setIsLoadingHistory(true);

      try {
        const run = await fetchAgentRun(workspaceId, runId);
        setActiveRunId(run.id);
        setPrompt(run.prompt);
        setStreamedText(run.summary ?? "");
        setIsFallbackUsed(false);
        setLastRunDurationMs(run.durationMs);
        setLastRunTokens(run.totalTokens);
        setSteps(
          (run.steps ?? []).map((step) => {
            const { preview, full } = formatArgsPreview(step.inputJson);
            return {
              id: step.id,
              label: step.toolName ? `Инструмент: ${step.toolName}` : `Шаг #${step.stepIndex + 1}`,
              toolName: step.toolName ?? undefined,
              argsPreview: preview,
              argsFull: full,
              durationMs: step.durationMs,
              status: "done",
            };
          }),
        );

        const restoredWidgets: AgentWidget[] = [];
        for (const step of run.steps ?? []) {
          if (step.toolName === "emit_widget" && step.inputJson !== null && step.inputJson !== undefined) {
            const parsedWidget = emitWidgetInputSchema.safeParse(step.inputJson);
            if (parsedWidget.success) {
              restoredWidgets.push(parsedWidget.data);
            }
          }
        }
        setWidgets(restoredWidgets);

        if (run.status === "CANCELLED") setStatus("cancelled");
        else if (run.status === "FAILED") setStatus("failed");
        else if (run.status === "COMPLETED") setStatus("completed");
        else setStatus("running");
      } catch (error) {
        setErrorMessage(error instanceof ApiError ? error.message : "Не удалось загрузить запуск агента");
      } finally {
        setIsLoadingHistory(false);
      }
    },
    [workspaceId],
  );

  const loadMoreRuns = useCallback(async () => {
    if (!workspaceId || !hasMoreRuns || isLoadingMoreRuns) {
      return;
    }
    const nextPage = runsPage + 1;
    setIsLoadingMoreRuns(true);
    try {
      const res = await fetchAgentRuns(workspaceId, nextPage, RUNS_PAGE_SIZE);
      setRecentRuns((prev) => mergeUniqueRuns(prev, res.items));
      setTotalRuns(res.total);
      setRunsPage(res.page);
      setHasMoreRuns(res.page < res.totalPages);
    } catch {
      // Keep current list on transient failure
    } finally {
      setIsLoadingMoreRuns(false);
    }
  }, [hasMoreRuns, isLoadingMoreRuns, runsPage, workspaceId]);

  const deleteRun = useCallback(
    async (runId: string) => {
      if (!workspaceId) {
        return;
      }
      const isDeletingActive = activeRunIdRef.current === runId;
      if (isDeletingActive) {
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
      }
      try {
        await deleteAgentRun(workspaceId, runId);
        const remainingCount = recentRuns.filter((item) => item.id !== runId).length;
        const nextTotal = Math.max(0, totalRuns - 1);
        setRecentRuns((prev) => prev.filter((item) => item.id !== runId));
        setTotalRuns(nextTotal);
        setHasMoreRuns(remainingCount < nextTotal);

        if (isDeletingActive || activeRunIdRef.current === runId) {
          setActiveRunId(null);
          setStatus("idle");
          setSteps([]);
          setWidgets([]);
          setStreamedText("");
          setIsFallbackUsed(false);
          setLastRunDurationMs(null);
          setLastRunTokens(null);
        }
      } catch (error) {
        setErrorMessage(error instanceof ApiError ? error.message : "Не удалось удалить запуск");
      }
    },
    [recentRuns, totalRuns, workspaceId],
  );

  return {
    prompt,
    setPrompt,
    status,
    activeRunId,
    steps,
    widgets,
    streamedText,
    errorMessage,
    remainingQuota: remainingQuota ?? dailyAiQuota,
    dailyAiQuota,
    recentRuns: workspaceId ? recentRuns : [],
    totalRuns: workspaceId ? totalRuns : 0,
    hasMoreRuns: workspaceId ? hasMoreRuns : false,
    isLoadingHistory,
    isLoadingMoreRuns,
    isFallbackUsed,
    lastRunDurationMs,
    lastRunTokens,
    startRun,
    stopRun,
    loadHistoricalRun,
    loadMoreRuns,
    deleteRun,
  };
}
