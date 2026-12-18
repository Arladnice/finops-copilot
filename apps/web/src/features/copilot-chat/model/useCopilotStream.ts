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

interface RunsHistoryState {
  items: AgentRunDto[];
  total: number;
  page: number;
  hasMore: boolean;
}

const INITIAL_RUNS_HISTORY: RunsHistoryState = {
  items: [],
  total: 0,
  page: 1,
  hasMore: false,
};

function mapPersistedSteps(steps: AgentRunDto["steps"]): CopilotTraceStep[] {
  return (steps ?? []).map((step) => {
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
  });
}

function extractPersistedWidgets(steps: AgentRunDto["steps"]): AgentWidget[] {
  const restoredWidgets: AgentWidget[] = [];
  for (const step of steps ?? []) {
    if (step.toolName === "emit_widget" && step.inputJson !== null && step.inputJson !== undefined) {
      const parsedWidget = emitWidgetInputSchema.safeParse(step.inputJson);
      if (parsedWidget.success) {
        restoredWidgets.push(parsedWidget.data);
      }
    }
  }
  return restoredWidgets;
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
  const [runsHistory, setRunsHistory] = useState<RunsHistoryState>(INITIAL_RUNS_HISTORY);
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
    setRunsHistory(INITIAL_RUNS_HISTORY);
    setIsLoadingHistory(false);
    setIsLoadingMoreRuns(false);
    setIsFallbackUsed(false);
    setLastRunDurationMs(null);
    setLastRunTokens(null);
  }

  const abortControllerRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const statusRef = useRef<CopilotStreamStatus>("idle");
  const historyRequestSeqRef = useRef(0);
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
      setRunsHistory({
        items: res.items,
        total: res.total,
        page: 1,
        hasMore: res.page < res.totalPages,
      });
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
          setRunsHistory({
            items: res.items,
            total: res.total,
            page: 1,
            hasMore: res.page < res.totalPages,
          });
        }
      } catch {
        // Non-blocking history fetch
      }
    };
    void fetchInitialRuns();
    return () => {
      historyRequestSeqRef.current += 1;
      controller.abort();
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      activeRunIdRef.current = null;
      statusRef.current = "idle";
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
          if (last && !last.toolName) {
            next[next.length - 1] = {
              ...last,
              toolName: event.tool,
              argsPreview: preview,
              argsFull: full,
            };
            return next;
          }
          next.push({
            id: `tool-${event.tool}-${next.length}`,
            label: last?.label ?? `Инструмент: ${event.tool}`,
            toolName: event.tool,
            argsPreview: preview,
            argsFull: full,
            status: "running",
          });
          return next;
        });
        break;
      }
      case "tool.finished": {
        setSteps((prev) => {
          const targetIndex = prev.findIndex((step) => step.toolName === event.tool && step.status === "running");
          if (targetIndex === -1) {
            return prev;
          }
          return prev.map((step, index) =>
            index === targetIndex ? { ...step, durationMs: event.durationMs, status: "done" } : step,
          );
        });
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
        statusRef.current = "completed";
        setStatus("completed");
        setSteps((prev) => prev.map((s) => ({ ...s, status: "done" })));
        setIsFallbackUsed(Boolean(event.fallbackUsed));
        setLastRunDurationMs(event.durationMs);
        setLastRunTokens(event.totalTokens);
        onRunCompletedRef.current?.();
        break;
      }
      case "run.cancelled": {
        statusRef.current = "cancelled";
        setStatus("cancelled");
        break;
      }
      case "run.failed": {
        statusRef.current = "failed";
        setStatus("failed");
        setErrorMessage(event.message);
        break;
      }
    }
  }, []);

  const applyPersistedRunSnapshot = useCallback((run: AgentRunDto) => {
    activeRunIdRef.current = run.id;
    setActiveRunId(run.id);
    setPrompt(run.prompt);
    setStreamedText(run.summary ?? "");
    setLastRunDurationMs(run.durationMs);
    setLastRunTokens(run.totalTokens);
    setSteps(mapPersistedSteps(run.steps));
    setWidgets(extractPersistedWidgets(run.steps));

    if (run.status === "CANCELLED") {
      statusRef.current = "cancelled";
      setStatus("cancelled");
    } else if (run.status === "FAILED") {
      statusRef.current = "failed";
      setStatus("failed");
    } else if (run.status === "COMPLETED") {
      statusRef.current = "completed";
      setStatus("completed");
    } else {
      statusRef.current = "running";
      setStatus("running");
    }
  }, []);

  const streamRunWithReconciliation = useCallback(
    async (runId: string, controller: AbortController) => {
      if (!workspaceId) {
        return;
      }

      let hasReceivedTerminalEvent = false;
      await subscribeAgentStream(runId, controller.signal, (event) => {
        if (event.type === "run.completed" || event.type === "run.cancelled" || event.type === "run.failed") {
          hasReceivedTerminalEvent = true;
        }
        handleSseEvent(event);
      });

      if (controller.signal.aborted) {
        return;
      }

      if (!hasReceivedTerminalEvent) {
        const reconciled = await fetchAgentRun(workspaceId, runId, controller.signal);
        if (controller.signal.aborted) {
          return;
        }

        if (reconciled.summary !== null) {
          setStreamedText(reconciled.summary);
        }
        setLastRunDurationMs(reconciled.durationMs);
        setLastRunTokens(reconciled.totalTokens);
        if (reconciled.steps !== undefined) {
          setSteps(mapPersistedSteps(reconciled.steps));
          setWidgets(extractPersistedWidgets(reconciled.steps));
        }

        if (reconciled.status === "COMPLETED") {
          statusRef.current = "completed";
          setStatus("completed");
          if (reconciled.steps === undefined) {
            setSteps((prev) => prev.map((step) => ({ ...step, status: "done" })));
          }
          onRunCompletedRef.current?.();
        } else if (reconciled.status === "CANCELLED") {
          statusRef.current = "cancelled";
          setStatus("cancelled");
        } else if (reconciled.status === "FAILED") {
          statusRef.current = "failed";
          setStatus("failed");
          setErrorMessage(reconciled.summary ?? "Не удалось выполнить расследование AI-агента");
        } else {
          statusRef.current = "failed";
          setStatus("failed");
          setErrorMessage("Соединение SSE закрыто до завершения запуска агента");
        }
      }

      if (!controller.signal.aborted) {
        await loadRecentRuns();
      }
    },
    [handleSseEvent, loadRecentRuns, workspaceId],
  );

  const startRun = useCallback(
    async (targetPrompt: string) => {
      if (!workspaceId) return;

      const previousRunId = statusRef.current === "running" ? activeRunIdRef.current : null;
      abortControllerRef.current?.abort();
      if (previousRunId) {
        void cancelAgentRun(previousRunId).catch(() => undefined);
      }

      historyRequestSeqRef.current += 1;
      setIsLoadingHistory(false);

      activeRunIdRef.current = null;
      setActiveRunId(null);
      setPrompt(targetPrompt);
      statusRef.current = "running";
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
        const created = await createAgentRun(workspaceId, targetPrompt, controller.signal);
        if (controller.signal.aborted) {
          void cancelAgentRun(created.run.id).catch(() => undefined);
          return;
        }
        activeRunIdRef.current = created.run.id;
        setActiveRunId(created.run.id);
        setRemainingQuota(created.remainingDailyQuota);

        await streamRunWithReconciliation(created.run.id, controller);
      } catch (error) {
        if (controller.signal.aborted) {
          if (abortControllerRef.current === controller) {
            statusRef.current = "cancelled";
            setStatus("cancelled");
          }
          return;
        }
        statusRef.current = "failed";
        setStatus("failed");
        setErrorMessage(error instanceof ApiError ? error.message : "Не удалось выполнить расследование AI-агента");
      }
    },
    [streamRunWithReconciliation, workspaceId],
  );

  const stopRun = useCallback(async () => {
    abortControllerRef.current?.abort();
    const targetRunId = activeRunIdRef.current;
    statusRef.current = "cancelled";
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
      const requestSeq = historyRequestSeqRef.current + 1;
      historyRequestSeqRef.current = requestSeq;

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setErrorMessage(null);
      setIsLoadingHistory(true);

      try {
        const run = await fetchAgentRun(workspaceId, runId, controller.signal);
        if (controller.signal.aborted || historyRequestSeqRef.current !== requestSeq) {
          return;
        }

        const isActiveRun = run.status === "RUNNING" || run.status === "QUEUED";
        if (isActiveRun) {
          activeRunIdRef.current = run.id;
          setActiveRunId(run.id);
          setPrompt(run.prompt);
          setStreamedText("");
          setSteps([]);
          setWidgets([]);
          setIsFallbackUsed(false);
          setLastRunDurationMs(run.durationMs);
          setLastRunTokens(run.totalTokens);
          statusRef.current = "running";
          setStatus("running");
          setIsLoadingHistory(false);

          await streamRunWithReconciliation(run.id, controller);
          return;
        }

        applyPersistedRunSnapshot(run);
        setIsFallbackUsed(false);
      } catch (error) {
        if (controller.signal.aborted || historyRequestSeqRef.current !== requestSeq) {
          if (abortControllerRef.current === controller && statusRef.current === "running") {
            statusRef.current = "cancelled";
            setStatus("cancelled");
          }
          return;
        }
        if (statusRef.current === "running") {
          statusRef.current = "failed";
          setStatus("failed");
        }
        setErrorMessage(error instanceof ApiError ? error.message : "Не удалось загрузить запуск агента");
      } finally {
        if (historyRequestSeqRef.current === requestSeq) {
          setIsLoadingHistory(false);
        }
      }
    },
    [applyPersistedRunSnapshot, streamRunWithReconciliation, workspaceId],
  );

  const loadMoreRuns = useCallback(async () => {
    if (!workspaceId || !runsHistory.hasMore || isLoadingMoreRuns) {
      return;
    }
    const nextPage = runsHistory.page + 1;
    setIsLoadingMoreRuns(true);
    try {
      const res = await fetchAgentRuns(workspaceId, nextPage, RUNS_PAGE_SIZE);
      setRunsHistory((prev) => ({
        items: mergeUniqueRuns(prev.items, res.items),
        total: res.total,
        page: res.page,
        hasMore: res.page < res.totalPages,
      }));
    } catch {
      // Keep current list on transient failure
    } finally {
      setIsLoadingMoreRuns(false);
    }
  }, [isLoadingMoreRuns, runsHistory.hasMore, runsHistory.page, workspaceId]);

  const deleteRun = useCallback(
    async (runId: string) => {
      if (!workspaceId) {
        return;
      }
      try {
        await deleteAgentRun(workspaceId, runId);

        setRunsHistory((prev) => {
          const nextItems = prev.items.filter((item) => item.id !== runId);
          const didRemove = nextItems.length !== prev.items.length;
          const nextTotal = didRemove ? Math.max(0, prev.total - 1) : prev.total;
          return {
            ...prev,
            items: nextItems,
            total: nextTotal,
            hasMore: nextItems.length < nextTotal,
          };
        });

        if (activeRunIdRef.current === runId) {
          const controllerToAbort = abortControllerRef.current;
          abortControllerRef.current = null;
          controllerToAbort?.abort();
          activeRunIdRef.current = null;
          setActiveRunId(null);
          statusRef.current = "idle";
          setStatus("idle");
          setSteps([]);
          setWidgets([]);
          setStreamedText("");
          setIsFallbackUsed(false);
          setLastRunDurationMs(null);
          setLastRunTokens(null);
        }

        onRunCompletedRef.current?.();
      } catch (error) {
        setErrorMessage(error instanceof ApiError ? error.message : "Не удалось удалить запуск");
      }
    },
    [workspaceId],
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
    recentRuns: workspaceId ? runsHistory.items : [],
    totalRuns: workspaceId ? runsHistory.total : 0,
    hasMoreRuns: workspaceId ? runsHistory.hasMore : false,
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
