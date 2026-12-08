"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  cancelAgentRun,
  createAgentRun,
  fetchAgentRun,
  fetchAgentRuns,
  subscribeAgentStream,
} from "@entities/agent/api/agent-api";
import type { AgentRunDto, AgentSseEvent, AgentWidget } from "@finops/shared";
import { ApiError } from "@shared/api/http-client";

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
  durationMs?: number;
  status: "running" | "done";
}

export type CopilotStreamStatus = "idle" | "running" | "completed" | "cancelled" | "failed";

export function useCopilotStream(workspaceId: string | undefined, dailyAiQuota: number) {
  const [prompt, setPrompt] = useState(COPILOT_SAMPLE_PROMPTS[0] ?? "");
  const [status, setStatus] = useState<CopilotStreamStatus>("idle");
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [steps, setSteps] = useState<CopilotTraceStep[]>([]);
  const [widgets, setWidgets] = useState<AgentWidget[]>([]);
  const [streamedText, setStreamedText] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [remainingQuota, setRemainingQuota] = useState<number | null>(null);
  const [recentRuns, setRecentRuns] = useState<AgentRunDto[]>([]);

  const abortControllerRef = useRef<AbortController | null>(null);

  const loadRecentRuns = useCallback(async () => {
    if (!workspaceId) {
      return;
    }
    try {
      const res = await fetchAgentRuns(workspaceId, 1, 6);
      setRecentRuns(res.items);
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
        const res = await fetchAgentRuns(workspaceId, 1, 6, controller.signal);
        if (!controller.signal.aborted) {
          setRecentRuns(res.items);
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
  }, [workspaceId]);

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
        const argsStr = JSON.stringify(event.args);
        setSteps((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last) {
            next[next.length - 1] = {
              ...last,
              toolName: event.tool,
              argsPreview: argsStr.length > 90 ? `${argsStr.slice(0, 90)}…` : argsStr,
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
      abortControllerRef.current?.abort();

      setPrompt(targetPrompt);
      setStatus("running");
      setSteps([]);
      setWidgets([]);
      setStreamedText("");
      setErrorMessage(null);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const created = await createAgentRun(workspaceId, targetPrompt);
        setActiveRunId(created.run.id);
        setRemainingQuota(created.remainingDailyQuota);

        await subscribeAgentStream(created.run.id, controller.signal, handleSseEvent);
        await loadRecentRuns();
      } catch (error) {
        if (controller.signal.aborted) {
          setStatus("cancelled");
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
    const targetRunId = activeRunId;
    setStatus("cancelled");
    if (targetRunId) {
      try {
        await cancelAgentRun(targetRunId);
        await loadRecentRuns();
      } catch {
        // Already completed or aborted
      }
    }
  }, [activeRunId, loadRecentRuns]);

  const loadHistoricalRun = useCallback(
    async (runId: string) => {
      if (!workspaceId) return;
      abortControllerRef.current?.abort();
      setErrorMessage(null);

      try {
        const run = await fetchAgentRun(workspaceId, runId);
        setActiveRunId(run.id);
        setPrompt(run.prompt);
        setStreamedText(run.summary ?? "");
        setSteps(
          (run.steps ?? []).map((step) => ({
            id: step.id,
            label: step.toolName ? `Инструмент: ${step.toolName}` : `Шаг #${step.stepIndex + 1}`,
            toolName: step.toolName ?? undefined,
            argsPreview: step.inputJson ? JSON.stringify(step.inputJson).slice(0, 90) : undefined,
            durationMs: step.durationMs,
            status: "done",
          })),
        );

        const restoredWidgets: AgentWidget[] = [];
        for (const step of run.steps ?? []) {
          if (step.toolName === "emit_widget" && step.inputJson && typeof step.inputJson === "object") {
            restoredWidgets.push(step.inputJson as AgentWidget);
          }
        }
        setWidgets(restoredWidgets);

        if (run.status === "CANCELLED") setStatus("cancelled");
        else if (run.status === "FAILED") setStatus("failed");
        else if (run.status === "COMPLETED") setStatus("completed");
        else setStatus("running");
      } catch (error) {
        setErrorMessage(error instanceof ApiError ? error.message : "Не удалось загрузить запуск агента");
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
    recentRuns: workspaceId ? recentRuns : [],
    startRun,
    stopRun,
    loadHistoricalRun,
  };
}
