import { Injectable, Logger } from "@nestjs/common";
import OpenAI from "openai";

import { buildDeterministicEmbedding, EMBEDDING_DIMENSION } from "./embedding.util.js";
import {
  type LlmChatMessage,
  type LlmConfig,
  type LlmMode,
  type LlmToolCall,
  type LlmToolDefinition,
  type LlmTurnResult,
} from "./llm.types.js";

import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";

export function resolveLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig {
  const rawMode = env.LLM_MODE === "openai_compatible" ? "openai_compatible" : "demo";
  const hasProviderCredentials = Boolean(env.LLM_BASE_URL && env.LLM_MODEL);
  const mode: LlmMode = rawMode === "openai_compatible" && hasProviderCredentials ? "openai_compatible" : "demo";
  const embeddingModel = env.LLM_EMBEDDING_MODEL?.trim() || undefined;

  return {
    mode,
    baseUrl: env.LLM_BASE_URL?.trim() || "http://localhost:11434/v1",
    apiKey: env.LLM_API_KEY ?? "",
    model: mode === "openai_compatible" ? env.LLM_MODEL?.trim() || "demo-simulator" : "demo-simulator",
    ...(mode === "openai_compatible" && embeddingModel ? { embeddingModel } : {}),
  };
}

interface ParsedAnomaly {
  date: string;
  metric: string;
  segment: string | null;
  failureCode: string | null;
  currentValue: number;
  baselineValue: number;
  zScore: number;
  severity: string;
  description: string;
}

interface ParsedMetricRow {
  key: string;
  paidCents?: number;
  failedCount?: number;
  refundedCount?: number;
  totalCount?: number;
}

interface ParsedRunbookHit {
  title: string;
  content: string;
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private readonly config: LlmConfig;
  private readonly openaiClient: OpenAI | null;

  constructor() {
    this.config = resolveLlmConfig();
    this.openaiClient =
      this.config.mode === "openai_compatible"
        ? new OpenAI({
            baseURL: this.config.baseUrl,
            apiKey: this.config.apiKey || "ollama",
            timeout: 30_000,
            maxRetries: 1,
          })
        : null;
  }

  getConfig(): LlmConfig {
    return this.config;
  }

  runDemoStep(prompt: string): Promise<LlmTurnResult> {
    return Promise.resolve({
      text: `Демо-режим активен. Запрос «${prompt}» будет выполнен через инструменты SQL-аналитики и pgvector.`,
      toolCalls: [
        {
          id: "demo-call-1",
          name: "query_revenue_metrics",
          argumentsJson: JSON.stringify({ periodDays: 30, groupBy: "segment" }),
        },
      ],
      totalTokens: 0,
    });
  }

  async runCompletionStep(
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
    signal?: AbortSignal,
  ): Promise<LlmTurnResult> {
    if (this.config.mode === "openai_compatible" && this.openaiClient) {
      try {
        return await this.runOpenAiCompletion(this.openaiClient, messages, tools, signal);
      } catch (error) {
        if (signal?.aborted || this.isAbortError(error)) {
          throw error;
        }
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(`LLM provider (${this.config.model}) failed (${reason}); falling back to demo-simulator.`);
        return {
          ...this.runDemoPlanner(messages),
          isFallback: true,
        };
      }
    }

    return Promise.resolve(this.runDemoPlanner(messages));
  }

  async generateEmbedding(text: string): Promise<number[]> {
    if (this.config.mode === "openai_compatible" && this.openaiClient && this.config.embeddingModel) {
      try {
        const response = await this.openaiClient.embeddings.create({
          model: this.config.embeddingModel,
          input: text,
          dimensions: EMBEDDING_DIMENSION,
        });
        const vector = response.data[0]?.embedding;
        if (Array.isArray(vector) && vector.length === EMBEDDING_DIMENSION) {
          return vector;
        }
        this.logger.warn(
          `Embedding model ${this.config.embeddingModel} returned dimension ${vector?.length ?? 0} (expected ${EMBEDDING_DIMENSION}); falling back to deterministic embedding.`,
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Embedding API (${this.config.embeddingModel}) failed (${reason}); falling back to deterministic embedding.`,
        );
      }
    }

    return buildDeterministicEmbedding(text);
  }

  private isAbortError(error: unknown): boolean {
    return error instanceof Error && (error.name === "AbortError" || error.name === "APIUserAbortError");
  }

  private async runOpenAiCompletion(
    client: OpenAI,
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
    signal?: AbortSignal,
  ): Promise<LlmTurnResult> {
    const mappedMessages: ChatCompletionMessageParam[] = messages.map((msg) => {
      if (msg.role === "tool") {
        return {
          role: "tool",
          tool_call_id: msg.toolCallId,
          content: msg.content,
        };
      }
      if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
        const assistantMsg = {
          role: "assistant" as const,
          content: msg.content ?? "",
          tool_calls: msg.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function" as const,
            function: {
              name: tc.name,
              arguments: tc.argumentsJson,
            },
            ...(tc.extraContent ? { extra_content: tc.extraContent } : {}),
          })),
          ...(msg.extraContent ? { extra_content: msg.extraContent } : {}),
        };
        return assistantMsg;
      }
      return {
        role: msg.role,
        content: msg.content ?? "",
      };
    });

    this.logger.debug(`Calling OpenAI-compatible model ${this.config.model} at ${this.config.baseUrl}`);

    const response = await client.chat.completions.create(
      {
        model: this.config.model,
        messages: mappedMessages,
        tools,
        tool_choice: "auto",
        temperature: 0.2,
      },
      { signal },
    );

    const choice = response.choices[0]?.message;
    const choiceExtra = this.extractExtraContent(choice);
    const rawToolCalls = choice?.tool_calls ?? [];
    const toolCalls: LlmToolCall[] = [];
    for (const tc of rawToolCalls) {
      if (tc.type === "function") {
        const tcExtra = this.extractExtraContent(tc);
        toolCalls.push({
          id: tc.id,
          name: tc.function.name,
          argumentsJson: tc.function.arguments,
          ...(tcExtra ? { extraContent: tcExtra } : {}),
        });
      }
    }

    return {
      text: choice?.content ?? "",
      toolCalls,
      totalTokens: response.usage?.total_tokens ?? 0,
      ...(choiceExtra ? { extraContent: choiceExtra } : {}),
    };
  }

  private extractExtraContent(value: unknown): Record<string, unknown> | undefined {
    if (!value || typeof value !== "object" || !("extra_content" in value)) {
      return undefined;
    }
    const candidate = (value as { extra_content?: unknown }).extra_content;
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      return undefined;
    }
    return candidate as Record<string, unknown>;
  }

  private runDemoPlanner(messages: LlmChatMessage[]): LlmTurnResult {
    const userPrompt = messages.find((m) => m.role === "user")?.content ?? "";
    const lowerPrompt = userPrompt.toLowerCase();

    const toolOutputs = new Map<string, string>();
    for (const msg of messages) {
      if (msg.role === "tool") {
        toolOutputs.set(msg.toolName, msg.content);
      }
    }

    if (!toolOutputs.has("query_revenue_metrics")) {
      const groupBy =
        lowerPrompt.includes("дням") || lowerPrompt.includes("динамик") || lowerPrompt.includes("тренд")
          ? "day"
          : "segment";
      const segment = lowerPrompt.includes("enterprise")
        ? "ENTERPRISE"
        : lowerPrompt.includes("self")
          ? "SELF_SERVE"
          : lowerPrompt.includes("smb")
            ? "SMB"
            : undefined;

      return {
        text: "",
        toolCalls: [
          {
            id: "demo-step-1",
            name: "query_revenue_metrics",
            argumentsJson: JSON.stringify({ periodDays: 30, groupBy, ...(segment ? { segment } : {}) }),
          },
        ],
        totalTokens: 120,
      };
    }

    if (!toolOutputs.has("detect_anomalies")) {
      const metric =
        lowerPrompt.includes("возврат") || lowerPrompt.includes("refund")
          ? "refund_rate"
          : lowerPrompt.includes("просад") || lowerPrompt.includes("выруч") || lowerPrompt.includes("drop")
            ? "revenue_drop"
            : "failed_rate";

      return {
        text: "",
        toolCalls: [
          {
            id: "demo-step-2",
            name: "detect_anomalies",
            argumentsJson: JSON.stringify({ lookbackDays: 14, metric }),
          },
        ],
        totalTokens: 140,
      };
    }

    const anomaliesPayload = this.safeJson<{ anomalies?: ParsedAnomaly[] }>(toolOutputs.get("detect_anomalies"));
    const anomalies = anomaliesPayload?.anomalies ?? [];
    const topAnomaly = anomalies[0];

    if (!toolOutputs.has("search_runbooks")) {
      const query = topAnomaly
        ? `${topAnomaly.failureCode ?? topAnomaly.metric} ${topAnomaly.segment ?? ""}`.trim()
        : userPrompt.slice(0, 120);

      return {
        text: "",
        toolCalls: [
          {
            id: "demo-step-3",
            name: "search_runbooks",
            argumentsJson: JSON.stringify({ query, limit: 3 }),
          },
        ],
        totalTokens: 110,
      };
    }

    const metricsPayload = this.safeJson<{ groupBy?: string; rows?: ParsedMetricRow[] }>(
      toolOutputs.get("query_revenue_metrics"),
    );
    const metricRows = metricsPayload?.rows ?? [];

    if (!toolOutputs.has("emit_widget")) {
      const chartSeries =
        anomalies.length > 0
          ? anomalies.slice(0, 8).map((a) => ({
              label: `${a.date.slice(5)} ${a.segment ?? ""}`.trim(),
              value: a.currentValue,
            }))
          : metricRows.slice(0, 8).map((r) => ({
              label: r.key,
              value: Math.round((r.paidCents ?? 0) / 100),
            }));

      const widgetTitle =
        anomalies.length > 0
          ? `Отклонения по метрике (${topAnomaly?.metric ?? "failed_rate"})`
          : "Выручка по сегментам за 30 дней ($)";

      return {
        text: "",
        toolCalls: [
          {
            id: "demo-step-4",
            name: "emit_widget",
            argumentsJson: JSON.stringify({
              kind: "chart",
              title: widgetTitle,
              chartType: "bar",
              series: chartSeries.length > 0 ? chartSeries : [{ label: "Нет данных", value: 0 }],
            }),
          },
        ],
        totalTokens: 95,
      };
    }

    const runbooksPayload = this.safeJson<{ matches?: ParsedRunbookHit[] }>(toolOutputs.get("search_runbooks"));
    const runbooks = runbooksPayload?.matches ?? [];

    const totalPaidUsd = Math.round(metricRows.reduce((sum, r) => sum + (r.paidCents ?? 0), 0) / 100);
    const totalFailed = metricRows.reduce((sum, r) => sum + (r.failedCount ?? 0), 0);
    const totalRefunded = metricRows.reduce((sum, r) => sum + (r.refundedCount ?? 0), 0);

    const lines: string[] = [
      `### Итоги расследования FinOps Copilot`,
      ``,
      `По базе транзакций за последние 30 дней: чистая оплаченная выручка составила **$${totalPaidUsd.toLocaleString("en-US")}**, зафиксировано **${totalFailed.toLocaleString("en-US")}** отказов оплаты и **${totalRefunded.toLocaleString("en-US")}** возвратов.`,
    ];

    if (anomalies.length > 0) {
      lines.push("", "#### Обнаруженные аномалии (за 14 дней)");
      for (const anomaly of anomalies.slice(0, 4)) {
        lines.push(
          `- **${anomaly.date}** — ${anomaly.description} (z-score: \`${anomaly.zScore}\`, важность: \`${anomaly.severity}\`)`,
        );
      }
    } else {
      lines.push(
        "",
        "#### Обнаруженные аномалии",
        "- За выбранный период статистически значимых отклонений не найдено.",
      );
    }

    if (runbooks.length > 0) {
      const topRunbook = runbooks[0];
      lines.push("", "#### Релевантные регламенты (pgvector RAG)");
      if (topRunbook) {
        lines.push(`- **${topRunbook.title}:** ${topRunbook.content}`);
      }
    }

    return {
      text: lines.join("\n"),
      toolCalls: [],
      totalTokens: 165,
    };
  }

  private safeJson<T>(raw: string | undefined): T | null {
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
}
