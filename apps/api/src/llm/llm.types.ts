export type LlmMode = "demo" | "openai_compatible";

export interface LlmConfig {
  mode: LlmMode;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface LlmToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface LlmTurnResult {
  text: string;
  toolCalls: LlmToolCall[];
  totalTokens: number;
}
