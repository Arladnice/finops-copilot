import { afterEach, describe, expect, it, vi } from "vitest";

import { LlmService, resolveLlmConfig } from "./llm.service.js";
import { type LlmChatMessage } from "./llm.types.js";
import { AGENT_OPENAI_TOOLS } from "../agents/agent-tools.definitions.js";

describe("LlmService", () => {
  const originalEnv = {
    LLM_MODE: process.env.LLM_MODE,
    LLM_BASE_URL: process.env.LLM_BASE_URL,
    LLM_API_KEY: process.env.LLM_API_KEY,
    LLM_MODEL: process.env.LLM_MODEL,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    vi.restoreAllMocks();
  });

  it("defaults to demo mode when credentials are missing", () => {
    const cfg = resolveLlmConfig({ LLM_MODE: "openai_compatible", LLM_MODEL: "" });
    expect(cfg.mode).toBe("demo");
    expect(cfg.model).toBe("demo-simulator");
  });

  it("enables openai_compatible when base URL and model are provided", () => {
    const cfg = resolveLlmConfig({
      LLM_MODE: "openai_compatible",
      LLM_BASE_URL: "http://localhost:11434/v1",
      LLM_MODEL: "qwen2.5:14b-instruct",
    });
    expect(cfg.mode).toBe("openai_compatible");
    expect(cfg.model).toBe("qwen2.5:14b-instruct");
  });

  it("progresses cleanly through multi-step tool calling and final summary in demo mode", async () => {
    const service = new LlmService();
    const messages: LlmChatMessage[] = [{ role: "user", content: "Почему выросли отказы в Enterprise?" }];

    const step1 = await service.runCompletionStep(messages, []);
    expect(step1.toolCalls[0]?.name).toBe("query_revenue_metrics");
    messages.push({
      role: "tool",
      toolCallId: "1",
      toolName: "query_revenue_metrics",
      content: JSON.stringify({ rows: [{ key: "ENTERPRISE", paidCents: 100_000, failedCount: 15, refundedCount: 2 }] }),
    });

    const step2 = await service.runCompletionStep(messages, []);
    expect(step2.toolCalls[0]?.name).toBe("detect_anomalies");
    messages.push({
      role: "tool",
      toolCallId: "2",
      toolName: "detect_anomalies",
      content: JSON.stringify({
        anomalies: [
          {
            date: "2026-12-07",
            metric: "failed_rate",
            segment: "ENTERPRISE",
            failureCode: "3ds_challenge_timeout",
            currentValue: 42,
            baselineValue: 5,
            zScore: 3.1,
            severity: "high",
            description: "Всплеск отказов в ENTERPRISE: 42% против нормы 5% (код: 3ds_challenge_timeout)",
          },
        ],
      }),
    });

    const step3 = await service.runCompletionStep(messages, []);
    expect(step3.toolCalls[0]?.name).toBe("search_runbooks");
    messages.push({
      role: "tool",
      toolCallId: "3",
      toolName: "search_runbooks",
      content: JSON.stringify({ matches: [{ title: "3DS Timeout", content: "Switch PSP route" }] }),
    });

    const step4 = await service.runCompletionStep(messages, []);
    expect(step4.toolCalls[0]?.name).toBe("emit_widget");
    messages.push({
      role: "tool",
      toolCallId: "4",
      toolName: "emit_widget",
      content: JSON.stringify({ ok: true }),
    });

    const finalStep = await service.runCompletionStep(messages, []);
    expect(finalStep.toolCalls).toHaveLength(0);
    expect(finalStep.text).toContain("3ds_challenge_timeout");
  });

  it("falls back to demo-simulator when openai_compatible provider fails with non-abort error", async () => {
    process.env.LLM_MODE = "openai_compatible";
    process.env.LLM_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
    process.env.LLM_API_KEY = "test-key";
    process.env.LLM_MODEL = "gemini-2.5-flash";

    const service = new LlmService();
    const internal = service as unknown as {
      openaiClient: { chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } } };
    };
    vi.spyOn(internal.openaiClient.chat.completions, "create").mockRejectedValue(new Error("429 Rate limit exceeded"));

    const result = await service.runCompletionStep(
      [{ role: "user", content: "Почему выросли отказы в Enterprise?" }],
      AGENT_OPENAI_TOOLS,
    );

    expect(result.toolCalls[0]?.name).toBe("query_revenue_metrics");
    expect(result.isFallback).toBe(true);
  });

  it("rethrows abort errors without falling back to demo-simulator", async () => {
    process.env.LLM_MODE = "openai_compatible";
    process.env.LLM_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
    process.env.LLM_API_KEY = "test-key";
    process.env.LLM_MODEL = "gemini-2.5-flash";

    const service = new LlmService();
    const internal = service as unknown as {
      openaiClient: { chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } } };
    };
    const abortError = new Error("Aborted");
    abortError.name = "AbortError";
    vi.spyOn(internal.openaiClient.chat.completions, "create").mockRejectedValue(abortError);

    const controller = new AbortController();
    controller.abort();

    await expect(
      service.runCompletionStep([{ role: "user", content: "Тест отмены" }], AGENT_OPENAI_TOOLS, controller.signal),
    ).rejects.toThrow("Aborted");
  });

  it("defines Gemini-compatible tool schemas without additionalProperties", () => {
    for (const tool of AGENT_OPENAI_TOOLS) {
      expect(tool.function.parameters).not.toHaveProperty("additionalProperties");
    }
  });

  it("preserves and round-trips Gemini extra_content thought_signature across tool turns", async () => {
    process.env.LLM_MODE = "openai_compatible";
    process.env.LLM_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
    process.env.LLM_API_KEY = "test-key";
    process.env.LLM_MODEL = "gemini-3.5-flash-lite";

    const service = new LlmService();
    const internal = service as unknown as {
      openaiClient: { chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } } };
    };

    const capturedPayloads: Array<{ messages: unknown[] }> = [];
    const createSpy = vi
      .spyOn(internal.openaiClient.chat.completions, "create")
      .mockImplementationOnce((payload: unknown) => {
        capturedPayloads.push(payload as { messages: unknown[] });
        return Promise.resolve({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: { name: "detect_anomalies", arguments: '{"lookbackDays":14}' },
                    extra_content: { google: { thought_signature: "sig_abc_123" } },
                  },
                ],
              },
            },
          ],
          usage: { total_tokens: 42 },
        });
      })
      .mockImplementationOnce((payload: unknown) => {
        capturedPayloads.push(payload as { messages: unknown[] });
        return Promise.resolve({
          choices: [{ message: { role: "assistant", content: "Готовый ответ от Gemini" } }],
          usage: { total_tokens: 58 },
        });
      });

    const messages: LlmChatMessage[] = [{ role: "user", content: "Найди аномалии" }];
    const turn1 = await service.runCompletionStep(messages, AGENT_OPENAI_TOOLS);
    expect(turn1.toolCalls[0]?.extraContent).toEqual({ google: { thought_signature: "sig_abc_123" } });

    messages.push({
      role: "assistant",
      content: turn1.text || null,
      toolCalls: turn1.toolCalls,
      ...(turn1.extraContent ? { extraContent: turn1.extraContent } : {}),
    });
    messages.push({
      role: "tool",
      toolCallId: "call_1",
      toolName: "detect_anomalies",
      content: JSON.stringify({ anomalies: [] }),
    });

    const turn2 = await service.runCompletionStep(messages, AGENT_OPENAI_TOOLS);
    expect(turn2.text).toBe("Готовый ответ от Gemini");
    expect(createSpy).toHaveBeenCalledTimes(2);

    const turn2AssistantMsg = capturedPayloads[1]?.messages[1] as {
      tool_calls?: Array<{ extra_content?: unknown }>;
    };
    expect(turn2AssistantMsg.tool_calls?.[0]?.extra_content).toEqual({
      google: { thought_signature: "sig_abc_123" },
    });
  });

  it("uses embedding API when LLM_EMBEDDING_MODEL is set and falls back safely on error", async () => {
    process.env.LLM_MODE = "openai_compatible";
    process.env.LLM_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
    process.env.LLM_API_KEY = "test-key";
    process.env.LLM_MODEL = "gemini-2.5-flash";
    process.env.LLM_EMBEDDING_MODEL = "text-embedding-004";

    const service = new LlmService();
    const internal = service as unknown as {
      openaiClient: { embeddings: { create: (...args: unknown[]) => Promise<unknown> } };
    };
    const apiVector = new Array<number>(1536).fill(0.05);
    const embedSpy = vi
      .spyOn(internal.openaiClient.embeddings, "create")
      .mockResolvedValueOnce({ data: [{ embedding: apiVector }] })
      .mockRejectedValueOnce(new Error("Embedding endpoint unavailable"));

    const fromApi = await service.generateEmbedding("3ds timeout");
    expect(fromApi).toEqual(apiVector);

    const fromFallback = await service.generateEmbedding("3ds timeout");
    expect(fromFallback).toHaveLength(1536);
    expect(embedSpy).toHaveBeenCalledTimes(2);

    delete process.env.LLM_EMBEDDING_MODEL;
  });
});
