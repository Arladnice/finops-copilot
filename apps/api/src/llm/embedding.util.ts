import OpenAI from "openai";

export const EMBEDDING_DIMENSION = 1536;
export const DETERMINISTIC_EMBEDDING_SIGNATURE = `deterministic:fnv1a:${EMBEDDING_DIMENSION}`;

const MAX_EMBEDDING_BATCH_SIZE = 64;

export interface EmbeddingConfig {
  mode: "demo" | "openai_compatible";
  baseUrl: string;
  apiKey: string;
  embeddingModel?: string;
}

export interface EmbeddingGenerationResult {
  vector: number[];
  usedExternal: boolean;
  signature: string;
}

export interface BatchEmbeddingGenerationResult {
  vectors: number[][];
  usedExternal: boolean;
  signature: string;
}

export interface EmbeddingGenerationOptions {
  config: EmbeddingConfig;
  client?: OpenAI | null;
  onWarn?: (message: string) => void;
}

function fnv1aHash(input: string, seedOffset: number): number {
  let hash = (0x811c9dc5 ^ seedOffset) >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * Generates a deterministic L2-normalized 1536-d embedding vector from text tokens
 * and character trigrams so pgvector cosine similarity works identically in
 * local/demo mode without requiring an external embedding API call.
 */
export function buildDeterministicEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIMENSION).fill(0);
  const normalized = text
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_]+/gi, " ")
    .trim();

  if (!normalized) {
    vec[0] = 1;
    return vec;
  }

  const tokens = normalized.split(/\s+/).filter((t) => t.length >= 2);
  for (const token of tokens) {
    for (let probe = 0; probe < 3; probe += 1) {
      const idx = fnv1aHash(token, probe * 97) % EMBEDDING_DIMENSION;
      const sign = (fnv1aHash(token, probe * 193 + 1) & 1) === 0 ? 1 : -1;
      vec[idx] = (vec[idx] ?? 0) + sign * 1.5;
    }

    if (token.length >= 4) {
      for (let i = 0; i <= token.length - 3; i += 1) {
        const trigram = token.slice(i, i + 3);
        const idx = fnv1aHash(`tri:${trigram}`, 313) % EMBEDDING_DIMENSION;
        vec[idx] = (vec[idx] ?? 0) + 0.4;
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < EMBEDDING_DIMENSION; i += 1) {
    const val = vec[i] ?? 0;
    normSq += val * val;
  }

  const norm = Math.sqrt(normSq);
  if (norm === 0) {
    vec[0] = 1;
    return vec;
  }

  for (let i = 0; i < EMBEDDING_DIMENSION; i += 1) {
    vec[i] = Number(((vec[i] ?? 0) / norm).toFixed(6));
  }

  return vec;
}

export function toPgVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

export function formatRunbookChunkForEmbedding(title: string, content: string): string {
  return `${title} ${content}`.trim();
}

export function resolveEmbeddingConfig(env: NodeJS.ProcessEnv = process.env): EmbeddingConfig {
  const rawMode = env.LLM_MODE === "openai_compatible" ? "openai_compatible" : "demo";
  const baseUrl = env.LLM_BASE_URL?.trim() || "";
  const model = env.LLM_MODEL?.trim() || "";
  const hasProviderCredentials = Boolean(baseUrl && model);
  const mode = rawMode === "openai_compatible" && hasProviderCredentials ? "openai_compatible" : "demo";
  const embeddingModel = env.LLM_EMBEDDING_MODEL?.trim() || undefined;

  return {
    mode,
    baseUrl: baseUrl || "http://localhost:11434/v1",
    apiKey: env.LLM_API_KEY ?? "",
    ...(mode === "openai_compatible" && embeddingModel ? { embeddingModel } : {}),
  };
}

export function isExternalEmbeddingEnabled(config: EmbeddingConfig): boolean {
  return config.mode === "openai_compatible" && Boolean(config.embeddingModel?.trim());
}

export function getEmbeddingSignature(config: EmbeddingConfig): string {
  const embeddingModel = config.embeddingModel?.trim();
  if (config.mode !== "openai_compatible" || !embeddingModel) {
    return DETERMINISTIC_EMBEDDING_SIGNATURE;
  }
  const normalizedBaseUrl = config.baseUrl.trim().replace(/\/+$/, "").toLowerCase();
  return `openai_compatible:${normalizedBaseUrl}:${embeddingModel}:${EMBEDDING_DIMENSION}`;
}

export function createEmbeddingOpenAiClient(config: EmbeddingConfig): OpenAI | null {
  if (!isExternalEmbeddingEnabled(config)) {
    return null;
  }
  return new OpenAI({
    baseURL: config.baseUrl,
    apiKey: config.apiKey || "ollama",
    timeout: 30_000,
    maxRetries: 1,
  });
}

function isValidEmbeddingVector(vector: unknown): vector is number[] {
  return (
    Array.isArray(vector) &&
    vector.length === EMBEDDING_DIMENSION &&
    vector.every((value) => typeof value === "number" && Number.isFinite(value))
  );
}

function extractOrderedBatchVectors(
  data: Array<{ index?: number; embedding?: unknown }>,
  expectedLength: number,
): number[][] | null {
  if (!Array.isArray(data) || data.length !== expectedLength) {
    return null;
  }

  const ordered = new Array<number[] | undefined>(expectedLength);
  for (let i = 0; i < data.length; i += 1) {
    const item = data[i];
    if (!item || !isValidEmbeddingVector(item.embedding)) {
      return null;
    }
    const targetIdx = typeof item.index === "number" && Number.isInteger(item.index) ? item.index : i;
    if (targetIdx < 0 || targetIdx >= expectedLength || ordered[targetIdx] !== undefined) {
      return null;
    }
    ordered[targetIdx] = item.embedding;
  }

  if (ordered.some((vec) => vec === undefined)) {
    return null;
  }

  return ordered as number[][];
}

export async function generateConfiguredEmbedding(
  text: string,
  options: EmbeddingGenerationOptions,
): Promise<EmbeddingGenerationResult> {
  const embeddingModel = options.config.embeddingModel?.trim();
  if (options.config.mode === "openai_compatible" && embeddingModel) {
    const client = options.client !== undefined ? options.client : createEmbeddingOpenAiClient(options.config);
    if (client) {
      try {
        const response = await client.embeddings.create({
          model: embeddingModel,
          input: text,
          dimensions: EMBEDDING_DIMENSION,
        });
        const vector = response.data[0]?.embedding;
        const receivedLength = Array.isArray(vector) ? vector.length : 0;
        if (isValidEmbeddingVector(vector)) {
          return {
            vector,
            usedExternal: true,
            signature: getEmbeddingSignature(options.config),
          };
        }
        options.onWarn?.(
          `Embedding model ${embeddingModel} returned invalid vector (dimension ${receivedLength}, expected ${EMBEDDING_DIMENSION}); falling back to deterministic embedding.`,
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        options.onWarn?.(
          `Embedding API (${embeddingModel}) failed (${reason}); falling back to deterministic embedding.`,
        );
      }
    }
  }

  return {
    vector: buildDeterministicEmbedding(text),
    usedExternal: false,
    signature: DETERMINISTIC_EMBEDDING_SIGNATURE,
  };
}

export async function generateConfiguredEmbeddings(
  texts: string[],
  options: EmbeddingGenerationOptions,
): Promise<BatchEmbeddingGenerationResult> {
  if (texts.length === 0) {
    return {
      vectors: [],
      usedExternal: isExternalEmbeddingEnabled(options.config),
      signature: getEmbeddingSignature(options.config),
    };
  }

  const embeddingModel = options.config.embeddingModel?.trim();
  if (options.config.mode === "openai_compatible" && embeddingModel) {
    const client = options.client !== undefined ? options.client : createEmbeddingOpenAiClient(options.config);
    if (client) {
      if (texts.length === 1) {
        const single = await generateConfiguredEmbedding(texts[0] ?? "", {
          ...options,
          client,
        });
        return {
          vectors: [single.vector],
          usedExternal: single.usedExternal,
          signature: single.signature,
        };
      }

      try {
        const allVectors: number[][] = [];
        for (let offset = 0; offset < texts.length; offset += MAX_EMBEDDING_BATCH_SIZE) {
          const slice = texts.slice(offset, offset + MAX_EMBEDDING_BATCH_SIZE);
          const response = await client.embeddings.create({
            model: embeddingModel,
            input: slice,
            dimensions: EMBEDDING_DIMENSION,
          });
          const batchVectors = extractOrderedBatchVectors(response.data, slice.length);
          if (!batchVectors) {
            options.onWarn?.(
              `Embedding model ${embeddingModel} returned invalid batch response (expected ${slice.length} vectors of dimension ${EMBEDDING_DIMENSION}); falling back to deterministic embeddings.`,
            );
            return {
              vectors: texts.map((text) => buildDeterministicEmbedding(text)),
              usedExternal: false,
              signature: DETERMINISTIC_EMBEDDING_SIGNATURE,
            };
          }
          allVectors.push(...batchVectors);
        }

        return {
          vectors: allVectors,
          usedExternal: true,
          signature: getEmbeddingSignature(options.config),
        };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        options.onWarn?.(
          `Batch embedding API (${embeddingModel}) failed (${reason}); falling back to deterministic embeddings.`,
        );
      }
    }
  }

  return {
    vectors: texts.map((text) => buildDeterministicEmbedding(text)),
    usedExternal: false,
    signature: DETERMINISTIC_EMBEDDING_SIGNATURE,
  };
}
