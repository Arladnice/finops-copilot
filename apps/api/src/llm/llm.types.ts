export type LlmMode = "demo" | "openai_compatible";

export interface LlmConfig {
  mode: LlmMode;
  baseUrl: string;
  apiKey: string;
  model: string;
  embeddingModel?: string;
}

export interface LlmToolCall {
  id: string;
  name: string;
  argumentsJson: string;
  extraContent?: Record<string, unknown>;
}

export interface LlmTurnResult {
  text: string;
  toolCalls: LlmToolCall[];
  totalTokens: number;
  extraContent?: Record<string, unknown>;
  isFallback?: boolean;
}

export type LlmChatMessage =
  | {
      role: "system" | "user";
      content: string;
    }
  | {
      role: "assistant";
      content: string | null;
      toolCalls?: LlmToolCall[];
      extraContent?: Record<string, unknown>;
    }
  | {
      role: "tool";
      toolCallId: string;
      toolName: string;
      content: string;
    };

export interface LlmToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}
