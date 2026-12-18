import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentRunDto, AgentSseEvent, CreateAgentRunResponse } from "@finops/shared";
import { ApiError } from "@shared/api/http-client";

import { useCopilotStream } from "./useCopilotStream";

const {
  mockCreateAgentRun,
  mockFetchAgentRuns,
  mockFetchAgentRun,
  mockCancelAgentRun,
  mockDeleteAgentRun,
  mockSubscribeAgentStream,
} = vi.hoisted(() => ({
  mockCreateAgentRun: vi.fn(),
  mockFetchAgentRuns: vi.fn(),
  mockFetchAgentRun: vi.fn(),
  mockCancelAgentRun: vi.fn(),
  mockDeleteAgentRun: vi.fn(),
  mockSubscribeAgentStream: vi.fn(),
}));

vi.mock("@entities/agent/api/agent-api", () => ({
  createAgentRun: mockCreateAgentRun,
  fetchAgentRuns: mockFetchAgentRuns,
  fetchAgentRun: mockFetchAgentRun,
  cancelAgentRun: mockCancelAgentRun,
  deleteAgentRun: mockDeleteAgentRun,
  subscribeAgentStream: mockSubscribeAgentStream,
}));

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function makeRun(overrides: Partial<AgentRunDto> = {}): AgentRunDto {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    workspaceId: WORKSPACE_ID,
    userId: USER_ID,
    prompt: "Почему выросли отказы в Enterprise?",
    status: "COMPLETED",
    totalTokens: 500,
    durationMs: 1200,
    summary: "Итоговый отчёт",
    createdAt: "2026-12-15T10:00:00.000Z",
    finishedAt: "2026-12-15T10:00:02.000Z",
    steps: [],
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useCopilotStream", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchAgentRuns.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      pageSize: 6,
      totalPages: 0,
    });
    mockCancelAgentRun.mockResolvedValue(makeRun({ status: "CANCELLED" }));
    mockDeleteAgentRun.mockResolvedValue(undefined);
  });

  it("appends separate trace steps for multi-tool LLM turns without overwriting earlier tools", async () => {
    const run = makeRun({ id: "aaaa1111-1111-4111-8111-111111111111", status: "RUNNING" });
    mockCreateAgentRun.mockResolvedValue({ run, remainingDailyQuota: 49 } satisfies CreateAgentRunResponse);
    mockSubscribeAgentStream.mockImplementation(
      (_runId: string, _signal: AbortSignal, onEvent: (event: AgentSseEvent) => void) => {
        onEvent({ type: "step.started", runId: run.id, stepIndex: 0, title: "Анализ метрик" });
        onEvent({ type: "tool.called", runId: run.id, tool: "detect_anomalies", args: { lookbackDays: 14 } });
        onEvent({ type: "tool.called", runId: run.id, tool: "query_revenue_metrics", args: { periodDays: 30 } });
        onEvent({ type: "tool.finished", runId: run.id, tool: "detect_anomalies", durationMs: 120 });
        onEvent({ type: "tool.finished", runId: run.id, tool: "query_revenue_metrics", durationMs: 240 });
        onEvent({ type: "run.completed", runId: run.id, totalTokens: 640, durationMs: 900 });
        return Promise.resolve();
      },
    );

    const { result } = renderHook(() => useCopilotStream(WORKSPACE_ID, 50, USER_ID));
    await waitFor(() => expect(mockFetchAgentRuns).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.startRun("Проверь аномалии");
    });

    expect(result.current.status).toBe("completed");
    expect(result.current.steps).toHaveLength(2);
    expect(result.current.steps[0]?.toolName).toBe("detect_anomalies");
    expect(result.current.steps[0]?.durationMs).toBe(120);
    expect(result.current.steps[1]?.toolName).toBe("query_revenue_metrics");
    expect(result.current.steps[1]?.durationMs).toBe(240);
  });

  it("clears activeRunId before createAgentRun, forwards signal, and cancels orphaned run if aborted mid-create", async () => {
    const existingRun = makeRun({ id: "bbbb1111-1111-4111-8111-111111111111", status: "COMPLETED" });
    const createdRun = makeRun({ id: "cccc1111-1111-4111-8111-111111111111", status: "QUEUED" });
    mockFetchAgentRun.mockResolvedValue(existingRun);

    const createGate = deferred<CreateAgentRunResponse>();
    mockCreateAgentRun.mockReturnValue(createGate.promise);

    const { result } = renderHook(() => useCopilotStream(WORKSPACE_ID, 50, USER_ID));
    await waitFor(() => expect(mockFetchAgentRuns).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.loadHistoricalRun(existingRun.id);
    });
    expect(result.current.activeRunId).toBe(existingRun.id);

    let startPromise!: Promise<void>;
    act(() => {
      startPromise = result.current.startRun("Новый запрос");
    });

    // activeRunId must be cleared immediately and AbortSignal forwarded
    expect(result.current.activeRunId).toBeNull();
    expect(mockCreateAgentRun).toHaveBeenCalledWith(WORKSPACE_ID, "Новый запрос", expect.any(AbortSignal));

    // User stops run while createAgentRun is still pending — must NOT cancel existingRun
    await act(async () => {
      await result.current.stopRun();
    });
    expect(mockCancelAgentRun).not.toHaveBeenCalledWith(existingRun.id);

    // Server returns createdRun after abort — hook must cancel it best-effort so it is not orphaned
    await act(async () => {
      createGate.resolve({ run: createdRun, remainingDailyQuota: 48 });
      await startPromise;
    });

    expect(mockCancelAgentRun).toHaveBeenCalledWith(createdRun.id);
    expect(mockSubscribeAgentStream).not.toHaveBeenCalled();
  });

  it("reconciles final status via fetchAgentRun when SSE stream closes cleanly without a terminal event", async () => {
    const createdRun = makeRun({ id: "dddd1111-1111-4111-8111-111111111111", status: "RUNNING", summary: null });
    const completedRun = makeRun({
      id: createdRun.id,
      status: "COMPLETED",
      summary: "Согласованный итог после EOF",
      totalTokens: 777,
      durationMs: 1500,
    });
    const onRunCompleted = vi.fn();

    mockCreateAgentRun.mockResolvedValue({ run: createdRun, remainingDailyQuota: 49 } satisfies CreateAgentRunResponse);
    mockSubscribeAgentStream.mockImplementation(
      (_runId: string, _signal: AbortSignal, onEvent: (event: AgentSseEvent) => void) => {
        onEvent({ type: "message.delta", runId: createdRun.id, delta: "Частичный текст" });
        // Stream resolves cleanly without run.completed / run.failed / run.cancelled
        return Promise.resolve();
      },
    );
    mockFetchAgentRun.mockResolvedValue(completedRun);

    const { result } = renderHook(() => useCopilotStream(WORKSPACE_ID, 50, USER_ID, onRunCompleted));
    await waitFor(() => expect(mockFetchAgentRuns).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.startRun("Проверь возвраты");
    });

    expect(mockFetchAgentRun).toHaveBeenCalledWith(WORKSPACE_ID, createdRun.id, expect.any(AbortSignal));
    expect(result.current.status).toBe("completed");
    expect(result.current.streamedText).toBe("Согласованный итог после EOF");
    expect(result.current.lastRunTokens).toBe(777);
    expect(onRunCompleted).toHaveBeenCalledTimes(1);
  });

  it("guards loadHistoricalRun against out-of-order clicks and resumes SSE for RUNNING runs", async () => {
    const runA = makeRun({ id: "eeee1111-1111-4111-8111-111111111111", prompt: "Запуск A", summary: "Ответ A" });
    const runB = makeRun({
      id: "ffff1111-1111-4111-8111-111111111111",
      prompt: "Запуск B (активный)",
      status: "RUNNING",
      summary: null,
    });

    const gateA = deferred<AgentRunDto>();
    const gateB = deferred<AgentRunDto>();
    mockFetchAgentRun.mockImplementation((_ws: string, runId: string) =>
      runId === runA.id ? gateA.promise : gateB.promise,
    );
    mockSubscribeAgentStream.mockImplementation(
      (_runId: string, _signal: AbortSignal, onEvent: (event: AgentSseEvent) => void) => {
        onEvent({ type: "message.delta", runId: runB.id, delta: "Живой поток B" });
        onEvent({ type: "run.completed", runId: runB.id, totalTokens: 320, durationMs: 650 });
        return Promise.resolve();
      },
    );

    const { result } = renderHook(() => useCopilotStream(WORKSPACE_ID, 50, USER_ID));
    await waitFor(() => expect(mockFetchAgentRuns).toHaveBeenCalledTimes(1));

    let loadAPromise!: Promise<void>;
    let loadBPromise!: Promise<void>;
    act(() => {
      loadAPromise = result.current.loadHistoricalRun(runA.id);
      loadBPromise = result.current.loadHistoricalRun(runB.id);
    });

    // Resolve B first, then stale A arrives afterwards
    await act(async () => {
      gateB.resolve(runB);
      await loadBPromise;
    });
    await act(async () => {
      gateA.resolve(runA);
      await loadAPromise;
    });

    expect(mockSubscribeAgentStream).toHaveBeenCalledWith(runB.id, expect.any(AbortSignal), expect.any(Function));
    expect(result.current.activeRunId).toBe(runB.id);
    expect(result.current.prompt).toBe("Запуск B (активный)");
    expect(result.current.streamedText).toBe("Живой поток B");
    expect(result.current.status).toBe("completed");
  });

  it("waits for deleteAgentRun before aborting active stream, updates history functionally, and refreshes audit", async () => {
    const run1 = makeRun({ id: "1111aaaa-1111-4111-8111-111111111111", status: "RUNNING", summary: null });
    const run2 = makeRun({ id: "2222bbbb-2222-4222-8222-222222222222", status: "COMPLETED" });
    mockFetchAgentRuns.mockResolvedValue({
      items: [run1, run2],
      total: 3,
      page: 1,
      pageSize: 6,
      totalPages: 2,
    });
    mockCreateAgentRun.mockResolvedValue({ run: run1, remainingDailyQuota: 49 } satisfies CreateAgentRunResponse);

    let capturedSignal: AbortSignal | undefined;
    const streamGate = deferred<void>();
    mockSubscribeAgentStream.mockImplementation((_runId: string, signal: AbortSignal) => {
      capturedSignal = signal;
      signal.addEventListener("abort", () => {
        streamGate.reject(new DOMException("Aborted", "AbortError"));
      });
      return streamGate.promise;
    });

    const onAuditRefresh = vi.fn();
    const { result } = renderHook(() => useCopilotStream(WORKSPACE_ID, 50, USER_ID, onAuditRefresh));
    await waitFor(() => expect(result.current.recentRuns).toHaveLength(2));

    let startPromise!: Promise<void>;
    act(() => {
      startPromise = result.current.startRun("Активный запуск");
    });
    await waitFor(() => expect(result.current.activeRunId).toBe(run1.id));

    // 1. Failed delete (403) must NOT abort active stream or modify history
    mockDeleteAgentRun.mockRejectedValueOnce(new ApiError(403, "Forbidden"));
    await act(async () => {
      await result.current.deleteRun(run1.id);
    });

    expect(capturedSignal?.aborted).toBe(false);
    expect(result.current.status).toBe("running");
    expect(result.current.recentRuns).toHaveLength(2);
    expect(result.current.totalRuns).toBe(3);
    expect(result.current.errorMessage).toBe("Forbidden");
    expect(onAuditRefresh).not.toHaveBeenCalled();

    // 2. Successful delete aborts active stream AFTER API resolves, updates history, and triggers audit refresh
    let isAbortedBeforeDeleteResolved = true;
    mockDeleteAgentRun.mockImplementationOnce(() => {
      isAbortedBeforeDeleteResolved = Boolean(capturedSignal?.aborted);
      return Promise.resolve();
    });

    await act(async () => {
      await result.current.deleteRun(run1.id);
      await startPromise;
    });

    expect(isAbortedBeforeDeleteResolved).toBe(false);
    expect(capturedSignal?.aborted).toBe(true);
    expect(result.current.activeRunId).toBeNull();
    expect(result.current.status).toBe("idle");
    expect(result.current.recentRuns.map((r) => r.id)).toEqual([run2.id]);
    expect(result.current.totalRuns).toBe(2);
    expect(result.current.hasMoreRuns).toBe(true);
    expect(onAuditRefresh).toHaveBeenCalledTimes(1);
  });
});
