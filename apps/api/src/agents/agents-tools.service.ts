import {
  type AgentWidget,
  detectAnomaliesInputSchema,
  emitWidgetInputSchema,
  queryRevenueMetricsInputSchema,
  searchRunbooksInputSchema,
  type ToolName,
  toolNameSchema,
} from "@finops/shared";
import { BadRequestException, Injectable, Logger, Optional } from "@nestjs/common";

import { AnalyticsService } from "../analytics/analytics.service.js";
import { utcStartOfDaysAgo } from "../analytics/date-window.util.js";
import {
  buildDeterministicEmbedding,
  formatRunbookChunkForEmbedding,
  toPgVectorLiteral,
} from "../llm/embedding.util.js";
import { LlmService } from "../llm/llm.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { RedisService } from "../redis/redis.service.js";

interface RevenueGroupRawRow {
  group_key: string;
  paid_cents: bigint;
  failed_count: bigint;
  refunded_count: bigint;
  total_count: bigint;
}

interface RunbookSearchRawRow {
  id: string;
  title: string;
  content: string;
  vector_score: number;
  fts_score: number;
  rrf_score: number;
}

interface RunbookChunkAlignmentRow {
  id: string;
  title: string;
  content: string;
  missing_embedding: boolean;
}

interface RunbookDistanceProbeRow {
  distance: number | null;
}

const RUNBOOK_SIGNATURE_CACHE_TTL_SEC = 30 * 24 * 60 * 60;
const DETERMINISTIC_MATCH_MAX_DISTANCE = 0.001;

export function runbookEmbeddingSignatureKey(workspaceId: string): string {
  return `rag:runbook-embedding-signature:${workspaceId}`;
}

export interface ToolExecutionResult {
  tool: ToolName;
  validatedInput: Record<string, unknown>;
  output: Record<string, unknown>;
  widget?: AgentWidget;
}

export function normalizeEmitWidgetArgs(rawArgs: unknown): unknown {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    return rawArgs;
  }

  const record = rawArgs as Record<string, unknown>;
  if (record.kind !== "chart") {
    return rawArgs;
  }

  const currentSeries = Array.isArray(record.series) ? record.series : [];
  const rawRows = Array.isArray(record.rows) ? record.rows : [];

  let resolvedSeries = currentSeries;
  if (currentSeries.length <= 1 && rawRows.length >= 2) {
    const converted: Array<{ label: string; value: number }> = [];
    for (const row of rawRows) {
      if (!Array.isArray(row) || row.length < 2) {
        continue;
      }
      const label = String(row[0] ?? "").trim();
      const numeric = Number(String(row[1] ?? "").replace(/[%$,\s]/g, ""));
      if (label.length > 0 && Number.isFinite(numeric)) {
        converted.push({ label, value: numeric });
      }
    }
    if (converted.length > currentSeries.length) {
      resolvedSeries = converted;
    }
  }

  return {
    kind: "chart",
    title: record.title,
    chartType: record.chartType === "line" || record.chartType === "bar" ? record.chartType : "bar",
    series: resolvedSeries,
  };
}

@Injectable()
export class AgentsToolsService {
  private readonly logger = new Logger(AgentsToolsService.name);
  private readonly alignedWorkspaceSignatures = new Map<string, string>();
  private readonly alignmentInFlight = new Map<string, Promise<boolean>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly analyticsService: AnalyticsService,
    private readonly llmService: LlmService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  async executeTool(workspaceId: string, rawToolName: string, rawArgs: unknown): Promise<ToolExecutionResult> {
    const parsedName = toolNameSchema.safeParse(rawToolName);
    if (!parsedName.success) {
      throw new BadRequestException(`Unknown agent tool: ${rawToolName}`);
    }

    const tool = parsedName.data;

    switch (tool) {
      case "query_revenue_metrics": {
        const input = queryRevenueMetricsInputSchema.parse(rawArgs);
        const output = await this.queryRevenueMetrics(workspaceId, input);
        return { tool, validatedInput: input, output };
      }
      case "detect_anomalies": {
        const input = detectAnomaliesInputSchema.parse(rawArgs);
        const anomalies = await this.analyticsService.detectAnomalies(workspaceId, input.lookbackDays, input.metric);
        return {
          tool,
          validatedInput: input,
          output: {
            lookbackDays: anomalies.lookbackDays,
            metric: input.metric,
            anomalies: anomalies.anomalies,
          },
        };
      }
      case "search_runbooks": {
        const input = searchRunbooksInputSchema.parse(rawArgs);
        const output = await this.searchRunbooks(workspaceId, input.query, input.limit);
        return { tool, validatedInput: input, output };
      }
      case "emit_widget": {
        const widget = emitWidgetInputSchema.parse(normalizeEmitWidgetArgs(rawArgs));
        return {
          tool,
          validatedInput: widget as unknown as Record<string, unknown>,
          output: { ok: true, kind: widget.kind, title: widget.title },
          widget,
        };
      }
    }
  }

  private async queryRevenueMetrics(
    workspaceId: string,
    input: { periodDays: number; segment?: string; groupBy: "day" | "segment" | "status" },
  ): Promise<Record<string, unknown>> {
    const referenceNow = await this.analyticsService.getReferenceNow(workspaceId);
    const sinceDate = utcStartOfDaysAgo(input.periodDays, referenceNow);
    const segmentFilter = input.segment ?? null;

    const rows = await this.prisma.$queryRaw<RevenueGroupRawRow[]>`
      WITH grouped AS (
        SELECT
          CASE
            WHEN ${input.groupBy} = 'segment' THEN c.segment::text
            WHEN ${input.groupBy} = 'status' THEN t.status::text
            ELSE TO_CHAR(date_trunc('day', t."occurredAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD')
          END AS group_key,
          COALESCE(SUM(CASE WHEN t.status = 'PAID' THEN t."amountCents" ELSE 0 END), 0)::bigint AS paid_cents,
          COUNT(*) FILTER (WHERE t.status = 'FAILED')::bigint AS failed_count,
          COUNT(*) FILTER (WHERE t.status = 'REFUNDED')::bigint AS refunded_count,
          COUNT(*)::bigint AS total_count
        FROM "Transaction" t
        INNER JOIN "Customer" c ON c.id = t."customerId"
        WHERE t."workspaceId" = ${workspaceId}
          AND t."occurredAt" >= ${sinceDate}
          AND (${segmentFilter}::text IS NULL OR c.segment::text = ${segmentFilter}::text)
        GROUP BY 1
      )
      SELECT group_key, paid_cents, failed_count, refunded_count, total_count
      FROM grouped
      ORDER BY (CASE WHEN ${input.groupBy} = 'day' THEN group_key ELSE '' END) ASC, paid_cents DESC
      LIMIT 60
    `;

    return {
      periodDays: input.periodDays,
      groupBy: input.groupBy,
      segment: segmentFilter,
      rows: rows.map((r) => ({
        key: r.group_key,
        paidCents: Number(r.paid_cents),
        failedCount: Number(r.failed_count),
        refundedCount: Number(r.refunded_count),
        totalCount: Number(r.total_count),
      })),
    };
  }

  async ensureRunbookEmbeddingsAligned(workspaceId: string): Promise<boolean> {
    const activeSignature = this.llmService.getEmbeddingSignature();
    if (this.alignedWorkspaceSignatures.get(workspaceId) === activeSignature) {
      return true;
    }

    const inFlight = this.alignmentInFlight.get(workspaceId);
    if (inFlight) {
      return inFlight;
    }

    const task = this.alignWorkspaceRunbooks(
      workspaceId,
      activeSignature,
      this.llmService.isExternalEmbeddingEnabled(),
    ).finally(() => {
      this.alignmentInFlight.delete(workspaceId);
    });
    this.alignmentInFlight.set(workspaceId, task);
    return task;
  }

  private async alignWorkspaceRunbooks(
    workspaceId: string,
    activeSignature: string,
    externalEnabled: boolean,
  ): Promise<boolean> {
    const cacheKey = runbookEmbeddingSignatureKey(workspaceId);
    const cachedSignature = await this.readCachedSignature(cacheKey);
    if (cachedSignature === activeSignature) {
      this.alignedWorkspaceSignatures.set(workspaceId, activeSignature);
      return true;
    }

    try {
      const chunks = await this.prisma.$queryRaw<RunbookChunkAlignmentRow[]>`
        SELECT id, title, content, (embedding IS NULL) AS missing_embedding
        FROM "RunbookChunk"
        WHERE "workspaceId" = ${workspaceId}
        ORDER BY "createdAt" ASC, id ASC
      `;

      if (chunks.length === 0) {
        return true;
      }

      if (!externalEnabled) {
        const hasMissingEmbedding = chunks.some((chunk) => chunk.missing_embedding);
        if (!hasMissingEmbedding && cachedSignature === null) {
          const sample = chunks[0];
          if (sample && (await this.isChunkDeterministicAligned(sample))) {
            this.alignedWorkspaceSignatures.set(workspaceId, activeSignature);
            await this.writeCachedSignature(cacheKey, activeSignature);
            return true;
          }
        }

        for (const chunk of chunks) {
          const vector = buildDeterministicEmbedding(formatRunbookChunkForEmbedding(chunk.title, chunk.content));
          const vectorLiteral = toPgVectorLiteral(vector);
          await this.prisma.$executeRaw`
            UPDATE "RunbookChunk"
            SET embedding = ${vectorLiteral}::vector
            WHERE id = ${chunk.id} AND "workspaceId" = ${workspaceId}
          `;
        }

        this.alignedWorkspaceSignatures.set(workspaceId, activeSignature);
        await this.writeCachedSignature(cacheKey, activeSignature);
        this.logger.log(
          `Re-embedded ${chunks.length} runbook chunk(s) for workspace ${workspaceId} using ${activeSignature}.`,
        );
        return true;
      }

      const texts = chunks.map((chunk) => formatRunbookChunkForEmbedding(chunk.title, chunk.content));
      const embeddingResult = await this.llmService.generateEmbeddings(texts);
      if (!embeddingResult.usedExternal || embeddingResult.vectors.length !== chunks.length) {
        this.logger.warn(
          `Skipping RunbookChunk re-embedding for workspace ${workspaceId}: external embedding provider (${activeSignature}) unavailable; falling back safely.`,
        );
        return false;
      }

      for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i];
        const vector = embeddingResult.vectors[i];
        if (!chunk || !vector) {
          continue;
        }
        const vectorLiteral = toPgVectorLiteral(vector);
        await this.prisma.$executeRaw`
          UPDATE "RunbookChunk"
          SET embedding = ${vectorLiteral}::vector
          WHERE id = ${chunk.id} AND "workspaceId" = ${workspaceId}
        `;
      }

      this.alignedWorkspaceSignatures.set(workspaceId, activeSignature);
      await this.writeCachedSignature(cacheKey, activeSignature);
      this.logger.log(
        `Re-embedded ${chunks.length} runbook chunk(s) for workspace ${workspaceId} using ${activeSignature}.`,
      );
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to align RunbookChunk embeddings for workspace ${workspaceId} (${reason}); continuing search safely.`,
      );
      return false;
    }
  }

  private async isChunkDeterministicAligned(sample: RunbookChunkAlignmentRow): Promise<boolean> {
    const expectedLiteral = toPgVectorLiteral(
      buildDeterministicEmbedding(formatRunbookChunkForEmbedding(sample.title, sample.content)),
    );
    const rows = await this.prisma.$queryRaw<RunbookDistanceProbeRow[]>`
      SELECT (embedding <=> ${expectedLiteral}::vector)::float8 AS distance
      FROM "RunbookChunk"
      WHERE id = ${sample.id}
        AND embedding IS NOT NULL
    `;
    const distance = rows[0]?.distance;
    return typeof distance === "number" && Number.isFinite(distance) && distance < DETERMINISTIC_MATCH_MAX_DISTANCE;
  }

  private async readCachedSignature(cacheKey: string): Promise<string | null> {
    if (!this.redis) {
      return null;
    }
    try {
      return await this.redis.getString(cacheKey);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed reading runbook embedding signature cache (${reason}).`);
      return null;
    }
  }

  private async writeCachedSignature(cacheKey: string, signature: string): Promise<void> {
    if (!this.redis) {
      return;
    }
    try {
      await this.redis.setString(cacheKey, signature, RUNBOOK_SIGNATURE_CACHE_TTL_SEC);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed writing runbook embedding signature cache (${reason}).`);
    }
  }

  private async searchRunbooks(workspaceId: string, query: string, limit: number): Promise<Record<string, unknown>> {
    const aligned = await this.ensureRunbookEmbeddingsAligned(workspaceId);
    const embedding = aligned
      ? (await this.llmService.generateEmbeddingWithMeta(query)).vector
      : buildDeterministicEmbedding(query);
    const embeddingLiteral = toPgVectorLiteral(embedding);

    const rows = await this.prisma.$queryRaw<RunbookSearchRawRow[]>`
      WITH vec_ranked AS (
        SELECT
          sub.id,
          sub.title,
          sub.content,
          sub.vector_score,
          ROW_NUMBER() OVER () AS vec_rank
        FROM (
          SELECT
            id,
            title,
            content,
            (1 - (embedding <=> ${embeddingLiteral}::vector))::float8 AS vector_score
          FROM "RunbookChunk"
          WHERE "workspaceId" = ${workspaceId}
            AND embedding IS NOT NULL
          ORDER BY embedding <=> ${embeddingLiteral}::vector ASC
          LIMIT 20
        ) sub
      ),
      fts_ranked AS (
        SELECT
          sub.id,
          sub.title,
          sub.content,
          sub.fts_score,
          ROW_NUMBER() OVER (ORDER BY sub.fts_score DESC) AS fts_rank
        FROM (
          SELECT
            id,
            title,
            content,
            ts_rank_cd(to_tsvector('simple', title || ' ' || content), plainto_tsquery('simple', ${query}))::float8 AS fts_score
          FROM "RunbookChunk"
          WHERE "workspaceId" = ${workspaceId}
            AND to_tsvector('simple', title || ' ' || content) @@ plainto_tsquery('simple', ${query})
          ORDER BY fts_score DESC
          LIMIT 20
        ) sub
      )
      SELECT
        COALESCE(v.id, f.id) AS id,
        COALESCE(v.title, f.title) AS title,
        COALESCE(v.content, f.content) AS content,
        COALESCE(v.vector_score, 0)::float8 AS vector_score,
        COALESCE(f.fts_score, 0)::float8 AS fts_score,
        (
          COALESCE(1.0 / (60.0 + v.vec_rank), 0.0) +
          COALESCE(1.0 / (60.0 + f.fts_rank), 0.0)
        )::float8 AS rrf_score
      FROM vec_ranked v
      FULL OUTER JOIN fts_ranked f ON v.id = f.id
      ORDER BY rrf_score DESC, vector_score DESC
      LIMIT ${limit}
    `;

    return {
      query,
      matches: rows.map((r) => ({
        id: r.id,
        title: r.title,
        content: r.content,
        vectorScore: Number(r.vector_score.toFixed(4)),
        ftsScore: Number(r.fts_score.toFixed(4)),
        rrfScore: Number(r.rrf_score.toFixed(6)),
      })),
    };
  }
}
