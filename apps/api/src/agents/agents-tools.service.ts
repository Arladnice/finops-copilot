import {
  type AgentWidget,
  detectAnomaliesInputSchema,
  emitWidgetInputSchema,
  queryRevenueMetricsInputSchema,
  searchRunbooksInputSchema,
  type ToolName,
  toolNameSchema,
} from "@finops/shared";
import { BadRequestException, Injectable } from "@nestjs/common";

import { AnalyticsService } from "../analytics/analytics.service.js";
import { toPgVectorLiteral } from "../llm/embedding.util.js";
import { LlmService } from "../llm/llm.service.js";
import { PrismaService } from "../prisma/prisma.service.js";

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly analyticsService: AnalyticsService,
    private readonly llmService: LlmService,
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
    const sinceDate = new Date(referenceNow.getTime() - input.periodDays * 86_400_000);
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

  private async searchRunbooks(workspaceId: string, query: string, limit: number): Promise<Record<string, unknown>> {
    const embedding = await this.llmService.generateEmbedding(query);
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
