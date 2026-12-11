import { describe, expect, it } from "vitest";

import { LlmService, resolveLlmConfig } from "./llm.service.js";
import { type LlmChatMessage } from "./llm.types.js";

describe("LlmService", () => {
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
});
