import {
  type AgentRunDto,
  type AgentRunPagedResponse,
  type AgentSseEvent,
  type CreateAgentRunResponse,
  emitWidgetInputSchema,
  type PaginationQuery,
  toolNameSchema,
  type WorkspaceRole,
} from "@finops/shared";
import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type MessageEvent,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { AgentRunStatus, type Prisma } from "@prisma/client";
import { Observable, ReplaySubject, from, interval, map, merge, takeUntil } from "rxjs";
import { ZodError } from "zod";

import { AGENT_OPENAI_TOOLS, AGENT_SYSTEM_PROMPT } from "./agent-tools.definitions.js";
import { AgentsToolsService } from "./agents-tools.service.js";
import { AuditService } from "../audit/audit.service.js";
import { getApiEnv } from "../common/env.js";
import { LlmService } from "../llm/llm.service.js";
import { type LlmChatMessage } from "../llm/llm.types.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { RedisService } from "../redis/redis.service.js";

interface ActiveRunEntry {
  subject: ReplaySubject<AgentSseEvent>;
  abortController: AbortController;
  cleanupTimer?: ReturnType<typeof setTimeout>;
}

const MAX_AGENT_STEPS = 6;
const STREAM_RETAIN_MS = 5 * 60 * 1000;
const STALE_RUNNING_THRESHOLD_MS = 10 * 60 * 1000;
export const SSE_REPLAY_BUFFER_SIZE = 1_000;
export const SSE_DELTA_CHUNK_SIZE = 160;
export const SSE_HEARTBEAT_INTERVAL_MS = 15_000;
const ORPHANED_RUN_SUMMARY = "Запуск прерван из-за перезапуска сервера или превышения времени ожидания.";

@Injectable()
export class AgentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentsService.name);
  private readonly activeRuns = new Map<string, ActiveRunEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly auditService: AuditService,
    private readonly llmService: LlmService,
    private readonly toolsService: AgentsToolsService,
  ) {}

  async onModuleInit(): Promise<void> {
    const staleCutoff = new Date(Date.now() - STALE_RUNNING_THRESHOLD_MS);
    try {
      const result = await this.prisma.agentRun.updateMany({
        where: {
          status: AgentRunStatus.RUNNING,
          createdAt: { lt: staleCutoff },
        },
        data: {
          status: AgentRunStatus.FAILED,
          summary: ORPHANED_RUN_SUMMARY,
          finishedAt: new Date(),
        },
      });
      if (result.count > 0) {
        this.logger.warn(`Recovered ${result.count} stale RUNNING agent run(s) older than 10 minutes to FAILED.`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to recover stale RUNNING agent runs on startup: ${message}`);
    }
  }

  onModuleDestroy(): void {
    for (const entry of this.activeRuns.values()) {
      entry.abortController.abort();
      if (entry.cleanupTimer) {
        clearTimeout(entry.cleanupTimer);
      }
      entry.subject.complete();
    }
    this.activeRuns.clear();
  }

  async createRun(
    workspaceId: string,
    userId: string,
    prompt: string,
    dailyAiQuota: number,
    clientIp: string,
  ): Promise<CreateAgentRunResponse> {
    const remainingDailyQuota = await this.consumeQuota(workspaceId, dailyAiQuota, clientIp);

    const run = await this.prisma.agentRun.create({
      data: {
        workspaceId,
        userId,
        prompt,
        status: AgentRunStatus.RUNNING,
      },
      include: {
        steps: { orderBy: { stepIndex: "asc" } },
      },
    });

    await this.auditService.record({
      workspaceId,
      userId,
      action: "agent.run.started",
      metaJson: { runId: run.id, promptPreview: prompt.slice(0, 120) },
    });

    const subject = new ReplaySubject<AgentSseEvent>(SSE_REPLAY_BUFFER_SIZE);
    const abortController = new AbortController();
    this.activeRuns.set(run.id, { subject, abortController });

    void this.executeRunPipeline(run.id, workspaceId, userId, prompt, subject, abortController).catch((err) => {
      this.logger.error(`Unexpected pipeline error for run ${run.id}: ${(err as Error).message}`);
    });

    return {
      run: this.mapRunToDto(run),
      remainingDailyQuota,
    };
  }

  async listRuns(workspaceId: string, query: PaginationQuery): Promise<AgentRunPagedResponse> {
    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.agentRun.findMany({
        where: { workspaceId },
        orderBy: { createdAt: query.sortDir },
        skip,
        take: query.pageSize,
      }),
      this.prisma.agentRun.count({ where: { workspaceId } }),
    ]);

    return {
      items: rows.map((row) => this.mapRunToDto(row)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  async getRun(runId: string, workspaceId?: string): Promise<AgentRunDto> {
    const run = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      include: {
        steps: { orderBy: { stepIndex: "asc" } },
      },
    });

    if (!run || (workspaceId && run.workspaceId !== workspaceId)) {
      throw new NotFoundException(`Agent run ${runId} not found`);
    }

    return this.mapRunToDto(run);
  }

  async cancelRun(runId: string, userId: string, workspaceId?: string): Promise<AgentRunDto> {
    const run = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      include: { steps: { orderBy: { stepIndex: "asc" } } },
    });

    if (!run || (workspaceId && run.workspaceId !== workspaceId)) {
      throw new NotFoundException(`Agent run ${runId} not found`);
    }

    const active = this.activeRuns.get(runId);
    if (active) {
      active.abortController.abort();
    }

    if (run.status === AgentRunStatus.RUNNING || run.status === AgentRunStatus.QUEUED) {
      const updated = await this.prisma.agentRun.update({
        where: { id: runId },
        data: {
          status: AgentRunStatus.CANCELLED,
          finishedAt: new Date(),
        },
        include: { steps: { orderBy: { stepIndex: "asc" } } },
      });

      await this.auditService.record({
        workspaceId: run.workspaceId,
        userId,
        action: "agent.run.cancelled",
        metaJson: { runId },
      });

      return this.mapRunToDto(updated);
    }

    return this.mapRunToDto(run);
  }

  async deleteRun(runId: string, workspaceId: string, userId: string, role: WorkspaceRole): Promise<{ ok: true }> {
    const run = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      select: { id: true, workspaceId: true, userId: true },
    });

    if (!run || run.workspaceId !== workspaceId) {
      throw new NotFoundException(`Agent run ${runId} not found`);
    }

    if (role !== "OWNER" && run.userId !== userId) {
      throw new ForbiddenException("Only workspace OWNER or the run author can delete this run");
    }

    const active = this.activeRuns.get(runId);
    if (active) {
      active.abortController.abort();
      if (active.cleanupTimer) {
        clearTimeout(active.cleanupTimer);
      }
      active.subject.complete();
      this.activeRuns.delete(runId);
    }

    await this.prisma.agentRun.delete({
      where: { id: runId },
    });

    await this.auditService.record({
      workspaceId,
      userId,
      action: "agent.run.deleted",
      metaJson: { runId },
    });

    return { ok: true };
  }

  async streamRun(runId: string, workspaceId?: string): Promise<Observable<MessageEvent>> {
    const run = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      include: { steps: { orderBy: { stepIndex: "asc" } } },
    });

    if (!run || (workspaceId && run.workspaceId !== workspaceId)) {
      throw new NotFoundException(`Agent run ${runId} not found`);
    }

    const active = this.activeRuns.get(runId);
    if (active) {
      return this.createActiveRunStream(active.subject);
    }

    let effectiveRun = run;
    if (run.status === AgentRunStatus.RUNNING || run.status === AgentRunStatus.QUEUED) {
      const finishedAt = new Date();
      const failureSummary = run.summary ?? ORPHANED_RUN_SUMMARY;
      try {
        await this.prisma.agentRun.updateMany({
          where: {
            id: run.id,
            status: { in: [AgentRunStatus.RUNNING, AgentRunStatus.QUEUED] },
          },
          data: {
            status: AgentRunStatus.FAILED,
            summary: failureSummary,
            finishedAt,
          },
        });
        this.logger.warn(`Marked orphaned ${run.status} agent run ${run.id} as FAILED on stream reconnect.`);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Failed to mark orphaned agent run ${run.id} as FAILED: ${reason}`);
      }
      effectiveRun = {
        ...run,
        status: AgentRunStatus.FAILED,
        summary: failureSummary,
        finishedAt,
      };
    }

    const replayEvents = this.buildHistoricalSseEvents(effectiveRun);
    return from(replayEvents).pipe(
      map((event): MessageEvent => ({
        type: event.type,
        data: event,
      })),
    );
  }

  private createActiveRunStream(subject: ReplaySubject<AgentSseEvent>): Observable<MessageEvent> {
    const events$ = subject.asObservable().pipe(
      map((event): MessageEvent => ({
        type: event.type,
        data: event,
      })),
    );

    const completion$ = new Observable<void>((subscriber) => {
      const subscription = subject.subscribe({
        error: () => {
          subscriber.next();
          subscriber.complete();
        },
        complete: () => {
          subscriber.next();
          subscriber.complete();
        },
      });
      return () => subscription.unsubscribe();
    });

    const heartbeat$ = interval(SSE_HEARTBEAT_INTERVAL_MS).pipe(
      takeUntil(completion$),
      map((): MessageEvent => ({
        type: "heartbeat",
        data: "",
      })),
    );

    return merge(events$, heartbeat$);
  }

  private async executeRunPipeline(
    runId: string,
    workspaceId: string,
    userId: string,
    prompt: string,
    subject: ReplaySubject<AgentSseEvent>,
    abortController: AbortController,
  ): Promise<void> {
    const startedAt = Date.now();
    const { signal } = abortController;
    const messages: LlmChatMessage[] = [
      { role: "system", content: AGENT_SYSTEM_PROMPT },
      { role: "user", content: prompt },
    ];

    let totalTokens = 0;
    let stepIndex = 0;
    let finalSummary = "";
    let isFallbackUsed = false;

    try {
      for (let turn = 0; turn < MAX_AGENT_STEPS; turn += 1) {
        this.throwIfAborted(signal);

        const currentStep = stepIndex;
        stepIndex += 1;
        subject.next({
          type: "step.started",
          runId,
          stepIndex: currentStep,
          title: currentStep === 0 ? "Планирование расследования" : `Шаг анализа #${currentStep + 1}`,
        });

        const llmTurn = await this.llmService.runCompletionStep(messages, AGENT_OPENAI_TOOLS, signal);
        if (llmTurn.isFallback) {
          isFallbackUsed = true;
        }
        totalTokens += llmTurn.totalTokens;

        if (llmTurn.toolCalls.length > 0) {
          messages.push({
            role: "assistant",
            content: llmTurn.text || null,
            toolCalls: llmTurn.toolCalls,
            ...(llmTurn.extraContent ? { extraContent: llmTurn.extraContent } : {}),
          });

          for (const call of llmTurn.toolCalls) {
            this.throwIfAborted(signal);

            const parsedArgs = this.parseToolArgs(call.argumentsJson);
            const parsedToolName = toolNameSchema.safeParse(call.name);
            if (parsedToolName.success) {
              subject.next({
                type: "tool.called",
                runId,
                tool: parsedToolName.data,
                args: parsedArgs,
              });
            }

            const toolStart = Date.now();
            try {
              const result = await this.toolsService.executeTool(workspaceId, call.name, parsedArgs);
              const toolDurationMs = Date.now() - toolStart;

              await this.prisma.agentStep.create({
                data: {
                  runId,
                  stepIndex: currentStep,
                  toolName: result.tool,
                  inputJson: result.validatedInput as Prisma.InputJsonValue,
                  outputJson: result.output as Prisma.InputJsonValue,
                  durationMs: toolDurationMs,
                },
              });

              subject.next({
                type: "tool.finished",
                runId,
                tool: result.tool,
                durationMs: toolDurationMs,
              });

              if (result.widget) {
                subject.next({
                  type: "artifact.created",
                  runId,
                  widget: result.widget,
                });
              }

              messages.push({
                role: "tool",
                toolCallId: call.id,
                toolName: result.tool,
                content: JSON.stringify(result.output),
              });
            } catch (toolError) {
              if (signal.aborted || (toolError instanceof Error && toolError.name === "AbortError")) {
                throw toolError;
              }
              const toolDurationMs = Date.now() - toolStart;
              const errorMessage = this.formatToolError(toolError);
              const errorPayload = { error: errorMessage };

              this.logger.warn(`Tool "${call.name}" failed in run ${runId}: ${errorMessage}`);

              await this.prisma.agentStep.create({
                data: {
                  runId,
                  stepIndex: currentStep,
                  toolName: parsedToolName.success ? parsedToolName.data : call.name,
                  inputJson: parsedArgs as Prisma.InputJsonValue,
                  outputJson: errorPayload,
                  durationMs: toolDurationMs,
                },
              });

              if (parsedToolName.success) {
                subject.next({
                  type: "tool.finished",
                  runId,
                  tool: parsedToolName.data,
                  durationMs: toolDurationMs,
                });
              }

              messages.push({
                role: "tool",
                toolCallId: call.id,
                toolName: parsedToolName.success ? parsedToolName.data : call.name,
                content: JSON.stringify(errorPayload),
              });
            }
          }

          continue;
        }

        finalSummary = llmTurn.text.trim() || "Расследование завершено без дополнительных комментариев.";
        break;
      }

      this.throwIfAborted(signal);

      if (!finalSummary) {
        finalSummary = "Достигнут лимит шагов оркестратора (maxSteps = 6). Все собранные шаги сохранены в трассировке.";
      }

      await this.streamTextInChunks(runId, finalSummary, subject, signal);
      this.throwIfAborted(signal);

      const durationMs = Date.now() - startedAt;
      const providerModel = isFallbackUsed ? "demo-simulator" : this.llmService.getConfig().model;

      await this.prisma.agentRun.update({
        where: { id: runId },
        data: {
          status: AgentRunStatus.COMPLETED,
          totalTokens,
          durationMs,
          summary: finalSummary,
          finishedAt: new Date(),
        },
      });

      await this.auditService.record({
        workspaceId,
        userId,
        action: "agent.run.completed",
        metaJson: { runId, totalTokens, durationMs, fallbackUsed: isFallbackUsed, providerModel },
      });

      subject.next({
        type: "run.completed",
        runId,
        totalTokens,
        durationMs,
        fallbackUsed: isFallbackUsed,
        providerModel,
      });
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        const durationMs = Date.now() - startedAt;
        try {
          await this.prisma.agentRun.update({
            where: { id: runId },
            data: {
              status: AgentRunStatus.CANCELLED,
              durationMs,
              finishedAt: new Date(),
            },
          });
        } catch {
          // Run may have been deleted concurrently while aborting
        }
        subject.next({
          type: "run.cancelled",
          runId,
          reason: "Операция остановлена пользователем",
        });
      } else {
        const message = error instanceof Error ? error.message : "Unknown agent error";
        const durationMs = Date.now() - startedAt;
        try {
          await this.prisma.agentRun.update({
            where: { id: runId },
            data: {
              status: AgentRunStatus.FAILED,
              durationMs,
              summary: message,
              finishedAt: new Date(),
            },
          });
        } catch {
          // Run may have been deleted concurrently
        }
        subject.next({
          type: "run.failed",
          runId,
          message,
        });
      }
    } finally {
      subject.complete();
      this.scheduleActiveRunCleanup(runId);
    }
  }

  private async streamTextInChunks(
    runId: string,
    text: string,
    subject: ReplaySubject<AgentSseEvent>,
    signal: AbortSignal,
  ): Promise<void> {
    const chunkSize = SSE_DELTA_CHUNK_SIZE;
    for (let i = 0; i < text.length; i += chunkSize) {
      this.throwIfAborted(signal);
      subject.next({
        type: "message.delta",
        runId,
        delta: text.slice(i, i + chunkSize),
      });
      await this.sleepAbortable(15, signal);
    }
  }

  private buildHistoricalSseEvents(run: Prisma.AgentRunGetPayload<{ include: { steps: true } }>): AgentSseEvent[] {
    const events: AgentSseEvent[] = [];

    for (const step of run.steps) {
      events.push({
        type: "step.started",
        runId: run.id,
        stepIndex: step.stepIndex,
        title: step.toolName ? `Инструмент: ${step.toolName}` : `Шаг #${step.stepIndex + 1}`,
      });

      const parsedTool = toolNameSchema.safeParse(step.toolName);
      if (parsedTool.success) {
        const args =
          step.inputJson && typeof step.inputJson === "object" && !Array.isArray(step.inputJson)
            ? (step.inputJson as Record<string, unknown>)
            : {};
        events.push({
          type: "tool.called",
          runId: run.id,
          tool: parsedTool.data,
          args,
        });
        events.push({
          type: "tool.finished",
          runId: run.id,
          tool: parsedTool.data,
          durationMs: step.durationMs,
        });

        if (parsedTool.data === "emit_widget") {
          const widgetParsed = emitWidgetInputSchema.safeParse(step.inputJson);
          if (widgetParsed.success) {
            events.push({
              type: "artifact.created",
              runId: run.id,
              widget: widgetParsed.data,
            });
          }
        }
      }
    }

    if (run.summary && run.status === AgentRunStatus.COMPLETED) {
      events.push({
        type: "message.delta",
        runId: run.id,
        delta: run.summary,
      });
    }

    if (run.status === AgentRunStatus.COMPLETED) {
      events.push({
        type: "run.completed",
        runId: run.id,
        totalTokens: run.totalTokens,
        durationMs: run.durationMs,
      });
    } else if (run.status === AgentRunStatus.CANCELLED) {
      events.push({
        type: "run.cancelled",
        runId: run.id,
        reason: "Операция остановлена пользователем",
      });
    } else if (run.status === AgentRunStatus.FAILED) {
      events.push({
        type: "run.failed",
        runId: run.id,
        message: run.summary ?? "Agent run failed",
      });
    }

    return events;
  }

  private async consumeQuota(workspaceId: string, dailyAiQuota: number, clientIp: string): Promise<number> {
    const today = new Date().toISOString().slice(0, 10);

    if (this.llmService.getConfig().mode === "openai_compatible") {
      const ipLimit = getApiEnv().llmDailyLimitPerIp;
      const ipKey = `quota:ip:${clientIp}:${today}`;
      const ipUsed = await this.redis.incrementWithTtl(ipKey, 86_400);
      if (ipUsed > ipLimit) {
        throw new HttpException(`Daily LLM rate limit per IP exceeded (${ipLimit}/day)`, HttpStatus.TOO_MANY_REQUESTS);
      }
    }

    const wsKey = `quota:ws:${workspaceId}:${today}`;
    const used = await this.redis.incrementWithTtl(wsKey, 86_400);
    if (used > dailyAiQuota) {
      throw new HttpException(`Daily workspace AI quota exceeded (${dailyAiQuota}/day)`, HttpStatus.TOO_MANY_REQUESTS);
    }

    return Math.max(0, dailyAiQuota - used);
  }

  private mapRunToDto(
    run: Prisma.AgentRunGetPayload<{ include?: { steps?: true } }> & {
      steps?: Array<{
        id: string;
        stepIndex: number;
        toolName: string | null;
        inputJson: Prisma.JsonValue | null;
        outputJson: Prisma.JsonValue | null;
        durationMs: number;
        createdAt: Date;
      }>;
    },
  ): AgentRunDto {
    return {
      id: run.id,
      workspaceId: run.workspaceId,
      userId: run.userId,
      prompt: run.prompt,
      status: run.status,
      totalTokens: run.totalTokens,
      durationMs: run.durationMs,
      summary: run.summary,
      createdAt: run.createdAt.toISOString(),
      finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
      ...(run.steps
        ? {
            steps: run.steps.map((s) => ({
              id: s.id,
              stepIndex: s.stepIndex,
              toolName: s.toolName,
              inputJson: s.inputJson,
              outputJson: s.outputJson,
              durationMs: s.durationMs,
              createdAt: s.createdAt.toISOString(),
            })),
          }
        : {}),
    };
  }

  private formatToolError(error: unknown): string {
    if (error instanceof ZodError) {
      const details = error.issues
        .map((issue) => `${issue.path.length > 0 ? `${issue.path.join(".")}: ` : ""}${issue.message}`)
        .join("; ");
      return `Invalid tool arguments: ${details}`;
    }
    return error instanceof Error ? error.message : String(error);
  }

  private parseToolArgs(raw: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return {};
    } catch {
      return {};
    }
  }

  private throwIfAborted(signal: AbortSignal): void {
    if (signal.aborted) {
      const abortErr = new Error("Aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }
  }

  private sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        reject(abortErr);
        return;
      }

      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);

      const onAbort = () => {
        clearTimeout(timer);
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        reject(abortErr);
      };

      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private scheduleActiveRunCleanup(runId: string): void {
    const entry = this.activeRuns.get(runId);
    if (!entry) {
      return;
    }
    entry.cleanupTimer = setTimeout(() => {
      this.activeRuns.delete(runId);
    }, STREAM_RETAIN_MS);
  }
}
