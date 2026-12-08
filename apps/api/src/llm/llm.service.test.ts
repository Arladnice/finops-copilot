import { describe, expect, it } from "vitest";

import { resolveLlmConfig } from "./llm.service.js";

describe("resolveLlmConfig", () => {
  it("defaults to demo mode when credentials are missing", () => {
    const cfg = resolveLlmConfig({ LLM_MODE: "openai_compatible" });
    expect(cfg.mode).toBe("demo");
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
});
