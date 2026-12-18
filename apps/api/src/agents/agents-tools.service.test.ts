import { emitWidgetInputSchema } from "@finops/shared";
import { describe, expect, it, vi } from "vitest";

import { AgentsToolsService, normalizeEmitWidgetArgs, runbookEmbeddingSignatureKey } from "./agents-tools.service.js";
import { type AnalyticsService } from "../analytics/analytics.service.js";
import { utcStartOfDaysAgo } from "../analytics/date-window.util.js";
import {
  buildDeterministicEmbedding,
  DETERMINISTIC_EMBEDDING_SIGNATURE,
  EMBEDDING_DIMENSION,
  toPgVectorLiteral,
} from "../llm/embedding.util.js";
import { type LlmService } from "../llm/llm.service.js";
import { type PrismaService } from "../prisma/prisma.service.js";
import { type RedisService } from "../redis/redis.service.js";

describe("normalizeEmitWidgetArgs", () => {
  it("converts chart rows into series when LLM sends data in rows instead of series", () => {
    const normalized = normalizeEmitWidgetArgs({
      kind: "chart",
      title: "Динамика отказов (11-14 дек)",
      chartType: "line",
      series: [{ label: "3ds_challenge_timeout", value: 41.18 }],
      rows: [
        ["2026-12-11", "14.44%"],
        ["2026-12-12", "28.00"],
        ["2026-12-13", "34.91"],
        ["2026-12-14", "41.18"],
      ],
    });

    const parsed = emitWidgetInputSchema.parse(normalized);
    expect(parsed.kind).toBe("chart");
    if (parsed.kind === "chart") {
      expect(parsed.chartType).toBe("line");
      expect(parsed.series).toEqual([
        { label: "2026-12-11", value: 14.44 },
        { label: "2026-12-12", value: 28 },
        { label: "2026-12-13", value: 34.91 },
        { label: "2026-12-14", value: 41.18 },
      ]);
    }
  });

  it("keeps valid chart series and table widgets untouched", () => {
    const chart = emitWidgetInputSchema.parse(
      normalizeEmitWidgetArgs({
        kind: "chart",
        title: "Выручка по сегментам",
        chartType: "bar",
        series: [
          { label: "ENTERPRISE", value: 8500000 },
          { label: "SMB", value: 3200000 },
        ],
      }),
    );
    expect(chart.kind).toBe("chart");
    if (chart.kind === "chart") {
      expect(chart.series).toHaveLength(2);
    }

    const table = emitWidgetInputSchema.parse(
      normalizeEmitWidgetArgs({
        kind: "table",
        title: "Топ ошибок",
        columns: ["Код", "Кол-во"],
        rows: [["3ds_challenge_timeout", "124"]],
      }),
    );
    expect(table.kind).toBe("table");
  });
});

interface SearchHarnessOptions {
  externalEnabled?: boolean;
  signature?: string;
  cachedSignature?: string | null;
}

function createSearchHarness(options: SearchHarnessOptions = {}) {
  const externalEnabled = options.externalEnabled ?? false;
  const signature =
    options.signature ??
    (externalEnabled
      ? `openai_compatible:https://generativelanguage.googleapis.com/v1beta/openai:text-embedding-004:${EMBEDDING_DIMENSION}`
      : DETERMINISTIC_EMBEDDING_SIGNATURE);

  const prisma = {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn().mockResolvedValue(1),
  };

  const analyticsService = {
    detectAnomalies: vi.fn(),
    getReferenceNow: vi.fn(),
  };

  const llmService = {
    getEmbeddingSignature: vi.fn().mockReturnValue(signature),
    isExternalEmbeddingEnabled: vi.fn().mockReturnValue(externalEnabled),
    generateEmbeddingWithMeta: vi.fn().mockImplementation((text: string) =>
      Promise.resolve({
        vector: buildDeterministicEmbedding(text),
        usedExternal: false,
        signature: DETERMINISTIC_EMBEDDING_SIGNATURE,
      }),
    ),
    generateEmbeddings: vi.fn().mockImplementation((texts: string[]) =>
      Promise.resolve({
        vectors: texts.map((text) => buildDeterministicEmbedding(text)),
        usedExternal: false,
        signature: DETERMINISTIC_EMBEDDING_SIGNATURE,
      }),
    ),
  };

  const redis = {
    getString: vi.fn().mockResolvedValue(options.cachedSignature ?? null),
    setString: vi.fn().mockResolvedValue(undefined),
  };

  const service = new AgentsToolsService(
    prisma as unknown as PrismaService,
    analyticsService as unknown as AnalyticsService,
    llmService as unknown as LlmService,
    redis as unknown as RedisService,
  );

  return { service, prisma, analyticsService, llmService, redis, signature };
}

const SAMPLE_CHUNKS = [
  { id: "rb-1", title: "3DS Timeout", content: "Switch PSP route for EU enterprise", missing_embedding: false },
  { id: "rb-2", title: "Gateway 504", content: "Throttle billing batch retries", missing_embedding: false },
];

const SAMPLE_SEARCH_ROWS = [
  {
    id: "rb-1",
    title: "3DS Timeout",
    content: "Switch PSP route for EU enterprise",
    vector_score: 0.91234,
    fts_score: 0.55,
    rrf_score: 0.032787,
  },
];

describe("AgentsToolsService search_runbooks embedding alignment", () => {
  it("keeps zero external API calls and avoids rewrites in demo mode when chunks are already deterministic", async () => {
    const { service, prisma, llmService, redis } = createSearchHarness({ externalEnabled: false });

    prisma.$queryRaw
      .mockResolvedValueOnce(SAMPLE_CHUNKS)
      .mockResolvedValueOnce([{ distance: 0.00001 }])
      .mockResolvedValueOnce(SAMPLE_SEARCH_ROWS)
      .mockResolvedValueOnce(SAMPLE_SEARCH_ROWS);

    const first = await service.executeTool("ws-1", "search_runbooks", { query: "3ds timeout", limit: 3 });
    expect(first.output.matches).toHaveLength(1);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(llmService.generateEmbeddings).not.toHaveBeenCalled();
    expect(redis.setString).toHaveBeenCalledWith(
      runbookEmbeddingSignatureKey("ws-1"),
      DETERMINISTIC_EMBEDDING_SIGNATURE,
      expect.any(Number),
    );

    const second = await service.executeTool("ws-1", "search_runbooks", { query: "gateway 504", limit: 3 });
    expect(second.output.matches).toHaveLength(1);
    // Second search hits in-memory alignment cache and runs only the search query itself.
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(4);
    expect(redis.getString).toHaveBeenCalledTimes(1);
  });

  it("re-embeds deterministically without API calls when switching back to demo mode after external embeddings", async () => {
    const oldExternalSig = `openai_compatible:https://api.openai.com/v1:text-embedding-3-small:${EMBEDDING_DIMENSION}`;
    const { service, prisma, llmService, redis } = createSearchHarness({
      externalEnabled: false,
      cachedSignature: oldExternalSig,
    });

    prisma.$queryRaw.mockResolvedValueOnce(SAMPLE_CHUNKS).mockResolvedValueOnce(SAMPLE_SEARCH_ROWS);

    const result = await service.executeTool("ws-2", "search_runbooks", { query: "3ds timeout", limit: 3 });
    expect(result.output.matches).toHaveLength(1);
    expect(llmService.generateEmbeddings).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(SAMPLE_CHUNKS.length);
    expect(redis.setString).toHaveBeenCalledWith(
      runbookEmbeddingSignatureKey("ws-2"),
      DETERMINISTIC_EMBEDDING_SIGNATURE,
      expect.any(Number),
    );
  });

  it("detects mismatched external vectors via distance probe in demo mode even when Redis is cold", async () => {
    const { service, prisma, llmService, redis } = createSearchHarness({
      externalEnabled: false,
      cachedSignature: null,
    });

    prisma.$queryRaw
      .mockResolvedValueOnce(SAMPLE_CHUNKS)
      .mockResolvedValueOnce([{ distance: 0.94 }])
      .mockResolvedValueOnce(SAMPLE_SEARCH_ROWS);

    await service.executeTool("ws-3", "search_runbooks", { query: "3ds timeout", limit: 3 });

    expect(llmService.generateEmbeddings).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(SAMPLE_CHUNKS.length);
    expect(redis.setString).toHaveBeenCalledWith(
      runbookEmbeddingSignatureKey("ws-3"),
      DETERMINISTIC_EMBEDDING_SIGNATURE,
      expect.any(Number),
    );
  });

  it("lazily re-embeds RunbookChunk rows once in openai_compatible mode and caches alignment", async () => {
    const { service, prisma, llmService, redis, signature } = createSearchHarness({
      externalEnabled: true,
      cachedSignature: DETERMINISTIC_EMBEDDING_SIGNATURE,
    });

    const chunkVec0 = new Array<number>(EMBEDDING_DIMENSION).fill(0.12);
    const chunkVec1 = new Array<number>(EMBEDDING_DIMENSION).fill(0.24);
    const queryVec = new Array<number>(EMBEDDING_DIMENSION).fill(0.36);

    llmService.generateEmbeddings.mockResolvedValueOnce({
      vectors: [chunkVec0, chunkVec1],
      usedExternal: true,
      signature,
    });
    llmService.generateEmbeddingWithMeta.mockResolvedValue({
      vector: queryVec,
      usedExternal: true,
      signature,
    });

    prisma.$queryRaw
      .mockResolvedValueOnce(SAMPLE_CHUNKS)
      .mockResolvedValueOnce(SAMPLE_SEARCH_ROWS)
      .mockResolvedValueOnce(SAMPLE_SEARCH_ROWS);

    const first = await service.executeTool("ws-ext", "search_runbooks", { query: "3ds timeout", limit: 3 });
    expect(first.output.matches).toHaveLength(1);
    expect(llmService.generateEmbeddings).toHaveBeenCalledTimes(1);
    expect(llmService.generateEmbeddings).toHaveBeenCalledWith([
      "3DS Timeout Switch PSP route for EU enterprise",
      "Gateway 504 Throttle billing batch retries",
    ]);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
    expect(redis.setString).toHaveBeenCalledWith(runbookEmbeddingSignatureKey("ws-ext"), signature, expect.any(Number));

    // Verify search query used the external query vector
    const searchQueryArgs = prisma.$queryRaw.mock.calls[1] as unknown[];
    expect(searchQueryArgs).toContain(toPgVectorLiteral(queryVec));

    // Second search reuses cached alignment and never re-embeds chunks
    await service.executeTool("ws-ext", "search_runbooks", { query: "gateway 504", limit: 3 });
    expect(llmService.generateEmbeddings).toHaveBeenCalledTimes(1);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
    expect(llmService.generateEmbeddingWithMeta).toHaveBeenCalledTimes(2);
  });

  it("skips chunk re-embedding when Redis already records matching external signature", async () => {
    const extSig = `openai_compatible:https://generativelanguage.googleapis.com/v1beta/openai:text-embedding-004:${EMBEDDING_DIMENSION}`;
    const { service, prisma, llmService } = createSearchHarness({
      externalEnabled: true,
      signature: extSig,
      cachedSignature: extSig,
    });

    const queryVec = new Array<number>(EMBEDDING_DIMENSION).fill(0.5);
    llmService.generateEmbeddingWithMeta.mockResolvedValueOnce({
      vector: queryVec,
      usedExternal: true,
      signature: extSig,
    });
    prisma.$queryRaw.mockResolvedValueOnce(SAMPLE_SEARCH_ROWS);

    const result = await service.executeTool("ws-cached", "search_runbooks", { query: "3ds timeout", limit: 3 });
    expect(result.output.matches).toHaveLength(1);
    expect(llmService.generateEmbeddings).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(llmService.generateEmbeddingWithMeta).toHaveBeenCalledTimes(1);
  });

  it("falls back safely without breaking search or overwriting DB when external embedding API fails", async () => {
    const { service, prisma, llmService, redis } = createSearchHarness({
      externalEnabled: true,
      cachedSignature: null,
    });

    llmService.generateEmbeddings.mockResolvedValueOnce({
      vectors: SAMPLE_CHUNKS.map((c) => buildDeterministicEmbedding(`${c.title} ${c.content}`)),
      usedExternal: false,
      signature: DETERMINISTIC_EMBEDDING_SIGNATURE,
    });

    prisma.$queryRaw.mockResolvedValueOnce(SAMPLE_CHUNKS).mockResolvedValueOnce(SAMPLE_SEARCH_ROWS);

    const result = await service.executeTool("ws-fallback", "search_runbooks", { query: "3ds timeout", limit: 3 });
    expect(result.output.matches).toHaveLength(1);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(redis.setString).not.toHaveBeenCalled();
    // Skips redundant external query embedding call and falls back directly to deterministic query vector
    expect(llmService.generateEmbeddingWithMeta).not.toHaveBeenCalled();
    const searchQueryArgs = prisma.$queryRaw.mock.calls[1] as unknown[];
    expect(searchQueryArgs).toContain(toPgVectorLiteral(buildDeterministicEmbedding("3ds timeout")));
  });

  it("deduplicates concurrent alignments and survives Redis outages gracefully", async () => {
    const { service, prisma, llmService, redis, signature } = createSearchHarness({
      externalEnabled: true,
    });

    redis.getString.mockRejectedValue(new Error("Redis connection refused"));
    redis.setString.mockRejectedValue(new Error("Redis connection refused"));

    const chunkVec0 = new Array<number>(EMBEDDING_DIMENSION).fill(0.15);
    const chunkVec1 = new Array<number>(EMBEDDING_DIMENSION).fill(0.25);
    const queryVec = new Array<number>(EMBEDDING_DIMENSION).fill(0.35);

    let resolveBatch!: (value: { vectors: number[][]; usedExternal: boolean; signature: string }) => void;
    llmService.generateEmbeddings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBatch = resolve;
        }),
    );
    llmService.generateEmbeddingWithMeta.mockResolvedValue({
      vector: queryVec,
      usedExternal: true,
      signature,
    });

    prisma.$queryRaw
      .mockResolvedValueOnce(SAMPLE_CHUNKS)
      .mockResolvedValueOnce(SAMPLE_SEARCH_ROWS)
      .mockResolvedValueOnce(SAMPLE_SEARCH_ROWS);

    const p1 = service.executeTool("ws-concurrent", "search_runbooks", { query: "3ds timeout", limit: 3 });
    const p2 = service.executeTool("ws-concurrent", "search_runbooks", { query: "gateway 504", limit: 3 });

    await vi.waitFor(() => {
      expect(llmService.generateEmbeddings).toHaveBeenCalledTimes(1);
    });

    resolveBatch({
      vectors: [chunkVec0, chunkVec1],
      usedExternal: true,
      signature,
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.output.matches).toHaveLength(1);
    expect(r2.output.matches).toHaveLength(1);
    expect(llmService.generateEmbeddings).toHaveBeenCalledTimes(1);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
  });
});

describe("AgentsToolsService query_revenue_metrics date window", () => {
  it("uses utcStartOfDaysAgo(periodDays, referenceNow) in parity with AnalyticsService KPI and transactions", async () => {
    const { service, prisma, analyticsService } = createSearchHarness();
    const referenceNow = new Date("2026-12-15T19:45:12.000Z");
    analyticsService.getReferenceNow.mockResolvedValueOnce(referenceNow);
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        group_key: "ENTERPRISE",
        paid_cents: 250_000n,
        failed_count: 4n,
        refunded_count: 1n,
        total_count: 20n,
      },
    ]);

    const result = await service.executeTool("ws-1", "query_revenue_metrics", {
      periodDays: 14,
      groupBy: "segment",
    });

    expect(analyticsService.getReferenceNow).toHaveBeenCalledWith("ws-1");
    const queryArgs = prisma.$queryRaw.mock.calls[0] as unknown[];
    const expectedSinceDate = utcStartOfDaysAgo(14, referenceNow);
    expect(expectedSinceDate.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(queryArgs).toContainEqual(expectedSinceDate);
    expect(result.output.rows).toEqual([
      {
        key: "ENTERPRISE",
        paidCents: 250_000,
        failedCount: 4,
        refundedCount: 1,
        totalCount: 20,
      },
    ]);
  });
});
