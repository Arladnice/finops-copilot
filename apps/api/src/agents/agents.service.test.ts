import { type AgentSseEvent } from "@finops/shared";
import { ForbiddenException, HttpException, HttpStatus, NotFoundException } from "@nestjs/common";
import { AgentRunStatus } from "@prisma/client";
import { ReplaySubject } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import { type ZodError, z } from "zod";

import { type AgentsToolsService } from "./agents-tools.service.js";
import { AgentsService } from "./agents.service.js";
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
});
