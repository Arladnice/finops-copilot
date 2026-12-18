import { type AgentSseEvent } from "@finops/shared";
import { ForbiddenException, HttpException, HttpStatus, type MessageEvent, NotFoundException } from "@nestjs/common";
import { AgentRunStatus } from "@prisma/client";
import { ReplaySubject, firstValueFrom, toArray } from "rxjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ZodError, z } from "zod";

import { type AgentsToolsService } from "./agents-tools.service.js";
import {
  AgentsService,
  SSE_DELTA_CHUNK_SIZE,
  SSE_HEARTBEAT_INTERVAL_MS,
  SSE_REPLAY_BUFFER_SIZE,
} from "./agents.service.js";
import { type AuditService } from "../audit/audit.service.js";
import { type LlmService } from "../llm/llm.service.js";
import { type LlmChatMessage } from "../llm/llm.types.js";
import { type PrismaService } from "../prisma/prisma.service.js";
import { type RedisService } from "../redis/redis.service.js";

function createAgentsServiceHarness() {
  const prisma = {
    agentRun: {
      findUnique: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      delete: vi.fn().mockResolvedValue({}),
    },
    agentStep: {
      create: vi.fn().mockResolvedValue({}),
    },
  };

  const redis = {
    incrementWithTtl: vi.fn(),
  };

  const auditService = {
    record: vi.fn().mockResolvedValue(undefined),
  };

  const llmService = {
    getConfig: vi.fn().mockReturnValue({
      mode: "openai_compatible",
      baseUrl: "https://example.test/v1",
      apiKey: "test",
      model: "gemini-2.5-flash",
    }),
    runCompletionStep: vi.fn(),
  };

  const toolsService = {
    executeTool: vi.fn(),
  };

  const service = new AgentsService(
    prisma as unknown as PrismaService,
    redis as unknown as RedisService,
    auditService as unknown as AuditService,
    llmService as unknown as LlmService,
    toolsService as unknown as AgentsToolsService,
  );

  return { service, prisma, redis, auditService, llmService, toolsService };
}

describe("AgentsService", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("feeds tool validation errors back to LLM as role:tool so the run self-corrects and emits fallbackUsed", async () => {
    const { service, prisma, llmService, toolsService } = createAgentsServiceHarness();

    const capturedMessages: LlmChatMessage[][] = [];
    llmService.runCompletionStep
      .mockImplementationOnce((messages: LlmChatMessage[]) => {
        capturedMessages.push([...messages]);
        return Promise.resolve({
          text: "",
          toolCalls: [{ id: "tc-1", name: "detect_anomalies", argumentsJson: '{"lookbackDays":999}' }],
          totalTokens: 50,
          isFallback: false,
        });
      })
      .mockImplementationOnce((messages: LlmChatMessage[]) => {
        capturedMessages.push([...messages]);
        return Promise.resolve({
          text: "",
          toolCalls: [{ id: "tc-2", name: "detect_anomalies", argumentsJson: '{"lookbackDays":14}' }],
          totalTokens: 40,
          isFallback: true,
        });
      })
      .mockImplementationOnce((messages: LlmChatMessage[]) => {
        capturedMessages.push([...messages]);
        return Promise.resolve({
          text: "Самоисправление успешно выполнено.",
          toolCalls: [],
          totalTokens: 30,
          isFallback: false,
        });
      });

    const schema = z.object({ lookbackDays: z.number().max(90) });
    let zodErr: ZodError | null = null;
    try {
      schema.parse({ lookbackDays: 999 });
    } catch (err) {
      zodErr = err as ZodError;
    }

    toolsService.executeTool.mockRejectedValueOnce(zodErr).mockResolvedValueOnce({
      tool: "detect_anomalies",
      validatedInput: { lookbackDays: 14 },
      output: { anomalies: [] },
    });

    const events: AgentSseEvent[] = [];
    const subject = new ReplaySubject<AgentSseEvent>(50);
    subject.subscribe((e) => events.push(e));
    const abortController = new AbortController();

    const internal = service as unknown as {
      executeRunPipeline: (
        runId: string,
        workspaceId: string,
        userId: string,
        prompt: string,
        subj: ReplaySubject<AgentSseEvent>,
        ac: AbortController,
      ) => Promise<void>;
    };

    await internal.executeRunPipeline("run-1", "ws-1", "user-1", "Найди аномалии", subject, abortController);

    // Second LLM turn received tool error payload in role: "tool"
    const toolErrorMsg = capturedMessages[1]?.find((m) => m.role === "tool");
    expect(toolErrorMsg).toBeDefined();
    if (toolErrorMsg?.role === "tool") {
      expect(toolErrorMsg.content).toContain("error");
      expect(toolErrorMsg.content).toContain("lookbackDays");
    }

    const completedEvent = events.find((e) => e.type === "run.completed");
    expect(completedEvent).toBeDefined();
    if (completedEvent?.type === "run.completed") {
      expect(completedEvent.fallbackUsed).toBe(true);
      expect(completedEvent.providerModel).toBe("demo-simulator");
      expect(completedEvent.totalTokens).toBe(120);
    }

    const updateArg = prisma.agentRun.update.mock.calls[0]?.[0] as
      { where: { id: string }; data: { status: AgentRunStatus } } | undefined;
    expect(updateArg?.where.id).toBe("run-1");
    expect(updateArg?.data.status).toBe(AgentRunStatus.COMPLETED);
  });

  it("checks IP rate limit before consuming workspace daily quota", async () => {
    const { service, redis } = createAgentsServiceHarness();
    redis.incrementWithTtl.mockResolvedValueOnce(100);

    const internal = service as unknown as {
      consumeQuota: (workspaceId: string, dailyAiQuota: number, clientIp: string) => Promise<number>;
    };

    await expect(internal.consumeQuota("ws-1", 20, "203.0.113.10")).rejects.toThrow(HttpException);
    expect(redis.incrementWithTtl).toHaveBeenCalledTimes(1);
    expect(redis.incrementWithTtl.mock.calls[0]?.[0]).toContain("quota:ip:203.0.113.10:");
  });

  it("allows OWNER or author to delete a run, aborts active stream, and blocks non-owner non-author", async () => {
    const { service, prisma, auditService } = createAgentsServiceHarness();

    // Non-owner, non-author -> 403
    prisma.agentRun.findUnique.mockResolvedValueOnce({
      id: "run-1",
      workspaceId: "ws-1",
      userId: "author-1",
    });
    await expect(service.deleteRun("run-1", "ws-1", "other-user", "ANALYST")).rejects.toThrow(ForbiddenException);

    // Wrong workspace -> 404
    prisma.agentRun.findUnique.mockResolvedValueOnce({
      id: "run-1",
      workspaceId: "ws-other",
      userId: "author-1",
    });
    await expect(service.deleteRun("run-1", "ws-1", "author-1", "OWNER")).rejects.toThrow(NotFoundException);

    // OWNER deleting active run -> aborts controller and deletes
    const activeAbort = new AbortController();
    const activeSubject = new ReplaySubject<AgentSseEvent>(10);
    const internal = service as unknown as {
      activeRuns: Map<string, { subject: ReplaySubject<AgentSseEvent>; abortController: AbortController }>;
    };
    internal.activeRuns.set("run-1", { subject: activeSubject, abortController: activeAbort });

    prisma.agentRun.findUnique.mockResolvedValueOnce({
      id: "run-1",
      workspaceId: "ws-1",
      userId: "author-1",
    });

    const result = await service.deleteRun("run-1", "ws-1", "owner-user", "OWNER");
    expect(result).toEqual({ ok: true });
    expect(activeAbort.signal.aborted).toBe(true);
    expect(internal.activeRuns.has("run-1")).toBe(false);
    expect(prisma.agentRun.delete).toHaveBeenCalledWith({ where: { id: "run-1" } });
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "agent.run.deleted", workspaceId: "ws-1", userId: "owner-user" }),
    );
  });

  it("recovers stale RUNNING runs older than 10 minutes on module init", async () => {
    const { service, prisma } = createAgentsServiceHarness();
    prisma.agentRun.updateMany.mockResolvedValueOnce({ count: 2 });

    await service.onModuleInit();

    const updateManyArg = prisma.agentRun.updateMany.mock.calls[0]?.[0] as
      { where: { status: AgentRunStatus }; data: { status: AgentRunStatus } } | undefined;
    expect(updateManyArg?.where.status).toBe(AgentRunStatus.RUNNING);
    expect(updateManyArg?.data.status).toBe(AgentRunStatus.FAILED);
  });

  it("returns 429 status code when quota is exceeded", async () => {
    const { service, redis, llmService } = createAgentsServiceHarness();
    llmService.getConfig.mockReturnValue({ mode: "demo", baseUrl: "", apiKey: "", model: "demo-simulator" });
    redis.incrementWithTtl.mockResolvedValueOnce(21);

    const internal = service as unknown as {
      consumeQuota: (workspaceId: string, dailyAiQuota: number, clientIp: string) => Promise<number>;
    };

    try {
      await internal.consumeQuota("ws-1", 20, "127.0.0.1");
      expect.fail("Expected HttpException");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    }
  });

  it("preserves early trace events for late subscribers on long summaries via expanded ReplaySubject and 160-char chunks", async () => {
    vi.useFakeTimers();
    const { service, llmService, toolsService } = createAgentsServiceHarness();

    const longSummary = "А".repeat(12_000);
    llmService.runCompletionStep
      .mockResolvedValueOnce({
        text: "",
        toolCalls: [
          {
            id: "tc-w",
            name: "emit_widget",
            argumentsJson: JSON.stringify({
              kind: "chart",
              title: "Отказы",
              chartType: "bar",
              series: [{ label: "ENTERPRISE", value: 42 }],
            }),
          },
        ],
        totalTokens: 50,
      })
      .mockResolvedValueOnce({
        text: longSummary,
        toolCalls: [],
        totalTokens: 120,
      });

    toolsService.executeTool.mockResolvedValueOnce({
      tool: "emit_widget",
      validatedInput: {},
      output: { ok: true },
      widget: {
        kind: "chart",
        title: "Отказы",
        chartType: "bar",
        series: [{ label: "ENTERPRISE", value: 42 }],
      },
    });

    const subject = new ReplaySubject<AgentSseEvent>(SSE_REPLAY_BUFFER_SIZE);
    const abortController = new AbortController();
    const internal = service as unknown as {
      executeRunPipeline: (
        runId: string,
        workspaceId: string,
        userId: string,
        prompt: string,
        subj: ReplaySubject<AgentSseEvent>,
        ac: AbortController,
      ) => Promise<void>;
    };

    const pipelinePromise = internal.executeRunPipeline(
      "run-long",
      "ws-1",
      "user-1",
      "Длинный отчёт",
      subject,
      abortController,
    );
    await vi.runAllTimersAsync();
    await pipelinePromise;

    // Late subscriber connects after completion and must still see initial trace events + full summary
    const replayed = await firstValueFrom(subject.asObservable().pipe(toArray()));
    const deltaEvents = replayed.filter(
      (e): e is Extract<AgentSseEvent, { type: "message.delta" }> => e.type === "message.delta",
    );

    expect(replayed.some((e) => e.type === "step.started")).toBe(true);
    expect(replayed.some((e) => e.type === "tool.called")).toBe(true);
    expect(replayed.some((e) => e.type === "artifact.created")).toBe(true);
    expect(replayed.some((e) => e.type === "run.completed")).toBe(true);
    expect(deltaEvents.length).toBe(Math.ceil(longSummary.length / SSE_DELTA_CHUNK_SIZE));
    expect(deltaEvents.map((e) => e.delta).join("")).toBe(longSummary);
  });

  it("emits periodic SSE heartbeat events on active streams and stops cleanly when the run completes", async () => {
    vi.useFakeTimers();
    const { service, prisma } = createAgentsServiceHarness();

    const activeSubject = new ReplaySubject<AgentSseEvent>(SSE_REPLAY_BUFFER_SIZE);
    const activeAbort = new AbortController();
    const internal = service as unknown as {
      activeRuns: Map<string, { subject: ReplaySubject<AgentSseEvent>; abortController: AbortController }>;
    };
    internal.activeRuns.set("run-hb", { subject: activeSubject, abortController: activeAbort });

    prisma.agentRun.findUnique.mockResolvedValueOnce({
      id: "run-hb",
      workspaceId: "ws-1",
      userId: "user-1",
      prompt: "test",
      status: AgentRunStatus.RUNNING,
      totalTokens: 0,
      durationMs: 0,
      summary: null,
      createdAt: new Date(),
      finishedAt: null,
      steps: [],
    });

    const stream$ = await service.streamRun("run-hb", "ws-1");
    const received: MessageEvent[] = [];
    let completed = false;
    const sub = stream$.subscribe({
      next: (event) => received.push(event),
      complete: () => {
        completed = true;
      },
    });

    activeSubject.next({ type: "step.started", runId: "run-hb", stepIndex: 0, title: "Step 1" });
    await vi.advanceTimersByTimeAsync(SSE_HEARTBEAT_INTERVAL_MS * 2);

    const heartbeats = received.filter((e) => e.type === "heartbeat");
    expect(heartbeats).toHaveLength(2);
    expect(heartbeats[0]).toEqual({ type: "heartbeat", data: "" });
    expect(completed).toBe(false);

    activeSubject.next({ type: "run.completed", runId: "run-hb", totalTokens: 10, durationMs: 100 });
    activeSubject.complete();

    expect(completed).toBe(true);

    // No further heartbeats after completion
    await vi.advanceTimersByTimeAsync(SSE_HEARTBEAT_INTERVAL_MS * 2);
    expect(received.filter((e) => e.type === "heartbeat")).toHaveLength(2);
    sub.unsubscribe();
  });

  it("marks orphaned RUNNING/QUEUED runs as FAILED and emits a terminal run.failed event on streamRun", async () => {
    const { service, prisma } = createAgentsServiceHarness();
    const createdAt = new Date("2026-12-18T10:00:00.000Z");

    prisma.agentRun.findUnique.mockResolvedValueOnce({
      id: "run-orphan",
      workspaceId: "ws-1",
      userId: "user-1",
      prompt: "Найди причины отказов",
      status: AgentRunStatus.RUNNING,
      totalTokens: 0,
      durationMs: 0,
      summary: null,
      createdAt,
      finishedAt: null,
      steps: [
        {
          id: "step-1",
          runId: "run-orphan",
          stepIndex: 0,
          toolName: "detect_anomalies",
          inputJson: { lookbackDays: 14 },
          outputJson: { anomalies: [] },
          durationMs: 120,
          createdAt,
        },
      ],
    });

    const stream$ = await service.streamRun("run-orphan", "ws-1");
    const events = await firstValueFrom(stream$.pipe(toArray()));

    const updateManyCall = prisma.agentRun.updateMany.mock.calls[0]?.[0] as
      | {
          where: { id: string; status: { in: AgentRunStatus[] } };
          data: { status: AgentRunStatus; finishedAt: Date; summary: string };
        }
      | undefined;
    expect(updateManyCall?.where).toEqual({
      id: "run-orphan",
      status: { in: [AgentRunStatus.RUNNING, AgentRunStatus.QUEUED] },
    });
    expect(updateManyCall?.data.status).toBe(AgentRunStatus.FAILED);
    expect(updateManyCall?.data.finishedAt).toBeInstanceOf(Date);
    expect(updateManyCall?.data.summary.length).toBeGreaterThan(0);

    expect(events.some((e) => e.type === "step.started")).toBe(true);
    expect(events.some((e) => e.type === "tool.finished")).toBe(true);
    const terminal = events[events.length - 1];
    expect(terminal?.type).toBe("run.failed");
    expect(terminal?.data).toMatchObject({
      type: "run.failed",
      runId: "run-orphan",
    });
  });
});
