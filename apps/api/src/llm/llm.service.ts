import { Injectable } from "@nestjs/common";

import { type LlmConfig, type LlmMode, type LlmTurnResult } from "./llm.types.js";

export function resolveLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig {
  const rawMode = env.LLM_MODE === "openai_compatible" ? "openai_compatible" : "demo";
  const hasProviderCredentials = Boolean(env.LLM_BASE_URL && env.LLM_MODEL);
  const mode: LlmMode = rawMode === "openai_compatible" && hasProviderCredentials ? "openai_compatible" : "demo";

  return {
    mode,
    baseUrl: env.LLM_BASE_URL ?? "http://localhost:11434/v1",
    apiKey: env.LLM_API_KEY ?? "",
    model: env.LLM_MODEL ?? "demo-simulator",
  };
}

@Injectable()
export class LlmService {
  private readonly config: LlmConfig;

  constructor() {
    this.config = resolveLlmConfig();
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
}
