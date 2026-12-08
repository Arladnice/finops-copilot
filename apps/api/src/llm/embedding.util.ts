export const EMBEDDING_DIMENSION = 1536;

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
