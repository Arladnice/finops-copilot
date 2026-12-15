import {
  type AnomaliesResponse,
  type AnomalyMetric,
  type CustomerSegment,
  type KpiQuery,
  type KpiSummary,
  type TimeseriesResponse,
  type TransactionPagedResponse,
  type TransactionsQuery,
} from "@finops/shared";
import { Injectable } from "@nestjs/common";
import { type Prisma } from "@prisma/client";

import { type DailySegmentBucket, detectAnomaliesFromBuckets } from "./anomaly-detector.util.js";
import { buildTransactionsWhereInput } from "./transactions-where.util.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { RedisService } from "../redis/redis.service.js";

interface KpiRawRow {
  gross_volume_cents: bigint;
  net_revenue_cents: bigint;
  failed_count: bigint;
  refunded_count: bigint;
  total_count: bigint;
}

interface TimeseriesRawRow {
  day: string;
  paid_cents: bigint;
  failed_count: bigint;
  refunded_count: bigint;
  total_count: bigint;
}

interface AnomalyBucketRawRow {
  day: string;
  segment: CustomerSegment;
  total_count: bigint;
  failed_count: bigint;
  refunded_count: bigint;
  paid_cents: bigint;
  top_failure_code: string | null;
}

const ANALYTICS_CACHE_TTL_SEC = 60;
const REFERENCE_NOW_CACHE_TTL_SEC = 300;

interface MaxOccurredAtRawRow {
  max_occurred_at: Date | string | null;
}

export function utcStartOfDaysAgo(days: number, now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days, 0, 0, 0, 0));
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async getKpiSummary(workspaceId: string, query: KpiQuery): Promise<KpiSummary> {
    const referenceNow = await this.getReferenceNow(workspaceId);
    const cacheKey = `analytics:kpi:${workspaceId}:${query.periodDays}:${query.segment ?? "ALL"}:${referenceNow.toISOString().slice(0, 10)}`;
    const cached = await this.redis.getJson<KpiSummary>(cacheKey);
    if (cached) {
      return cached;
    }

    const sinceDate = utcStartOfDaysAgo(query.periodDays, referenceNow);
    const segmentFilter = query.segment ?? null;

    const rows = segmentFilter
      ? await this.prisma.$queryRaw<KpiRawRow[]>`
          SELECT
            COALESCE(SUM(t."amountCents"), 0)::bigint AS gross_volume_cents,
            COALESCE(SUM(CASE WHEN t.status = 'PAID' THEN t."amountCents" ELSE 0 END), 0)::bigint AS net_revenue_cents,
            COUNT(*) FILTER (WHERE t.status = 'FAILED')::bigint AS failed_count,
            COUNT(*) FILTER (WHERE t.status = 'REFUNDED')::bigint AS refunded_count,
            COUNT(*)::bigint AS total_count
          FROM "Transaction" t
          INNER JOIN "Customer" c ON c.id = t."customerId"
          WHERE t."workspaceId" = ${workspaceId}
            AND t."occurredAt" >= ${sinceDate}
            AND c.segment = ${segmentFilter}::"CustomerSegment"
        `
      : await this.prisma.$queryRaw<KpiRawRow[]>`
          SELECT
            COALESCE(SUM(t."amountCents"), 0)::bigint AS gross_volume_cents,
            COALESCE(SUM(CASE WHEN t.status = 'PAID' THEN t."amountCents" ELSE 0 END), 0)::bigint AS net_revenue_cents,
            COUNT(*) FILTER (WHERE t.status = 'FAILED')::bigint AS failed_count,
            COUNT(*) FILTER (WHERE t.status = 'REFUNDED')::bigint AS refunded_count,
            COUNT(*)::bigint AS total_count
          FROM "Transaction" t
          WHERE t."workspaceId" = ${workspaceId}
            AND t."occurredAt" >= ${sinceDate}
        `;

    const row = rows[0];
    const totalCount = Number(row?.total_count ?? 0n);
    const refundedCount = Number(row?.refunded_count ?? 0n);

    const summary: KpiSummary = {
      grossVolumeCents: Number(row?.gross_volume_cents ?? 0n),
      netRevenueCents: Number(row?.net_revenue_cents ?? 0n),
      failedCount: Number(row?.failed_count ?? 0n),
      refundRatePercent: totalCount > 0 ? Number(((refundedCount / totalCount) * 100).toFixed(2)) : 0,
      periodDays: query.periodDays,
    };

    await this.redis.setJson(cacheKey, summary, ANALYTICS_CACHE_TTL_SEC);
    return summary;
  }

  async getTimeseries(workspaceId: string, query: KpiQuery): Promise<TimeseriesResponse> {
    const referenceNow = await this.getReferenceNow(workspaceId);
    const cacheKey = `analytics:ts:${workspaceId}:${query.periodDays}:${query.segment ?? "ALL"}:${referenceNow.toISOString().slice(0, 10)}`;
    const cached = await this.redis.getJson<TimeseriesResponse>(cacheKey);
    if (cached) {
      return cached;
    }

    const sinceDate = utcStartOfDaysAgo(query.periodDays, referenceNow);
    const segmentFilter = query.segment ?? null;

    const rows = segmentFilter
      ? await this.prisma.$queryRaw<TimeseriesRawRow[]>`
          SELECT
            TO_CHAR(date_trunc('day', t."occurredAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
            COALESCE(SUM(CASE WHEN t.status = 'PAID' THEN t."amountCents" ELSE 0 END), 0)::bigint AS paid_cents,
            COUNT(*) FILTER (WHERE t.status = 'FAILED')::bigint AS failed_count,
            COUNT(*) FILTER (WHERE t.status = 'REFUNDED')::bigint AS refunded_count,
            COUNT(*)::bigint AS total_count
          FROM "Transaction" t
          INNER JOIN "Customer" c ON c.id = t."customerId"
          WHERE t."workspaceId" = ${workspaceId}
            AND t."occurredAt" >= ${sinceDate}
            AND c.segment = ${segmentFilter}::"CustomerSegment"
          GROUP BY 1
          ORDER BY 1 ASC
        `
      : await this.prisma.$queryRaw<TimeseriesRawRow[]>`
          SELECT
            TO_CHAR(date_trunc('day', t."occurredAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
            COALESCE(SUM(CASE WHEN t.status = 'PAID' THEN t."amountCents" ELSE 0 END), 0)::bigint AS paid_cents,
            COUNT(*) FILTER (WHERE t.status = 'FAILED')::bigint AS failed_count,
            COUNT(*) FILTER (WHERE t.status = 'REFUNDED')::bigint AS refunded_count,
            COUNT(*)::bigint AS total_count
          FROM "Transaction" t
          WHERE t."workspaceId" = ${workspaceId}
            AND t."occurredAt" >= ${sinceDate}
          GROUP BY 1
          ORDER BY 1 ASC
        `;

    const response: TimeseriesResponse = {
      periodDays: query.periodDays,
      segment: query.segment ?? null,
      points: rows.map((r) => ({
        date: r.day,
        paidCents: Number(r.paid_cents),
        failedCount: Number(r.failed_count),
        refundedCount: Number(r.refunded_count),
        totalCount: Number(r.total_count),
      })),
    };

    await this.redis.setJson(cacheKey, response, ANALYTICS_CACHE_TTL_SEC);
    return response;
  }

  async listTransactions(workspaceId: string, query: TransactionsQuery): Promise<TransactionPagedResponse> {
    const referenceNow = query.periodDays ? await this.getReferenceNow(workspaceId) : undefined;
    const where = buildTransactionsWhereInput(
      workspaceId,
      {
        status: query.status,
        segment: query.segment,
        periodDays: query.periodDays,
        search: query.search,
      },
      referenceNow,
    );

    const orderByMap: Record<TransactionsQuery["sortBy"], Prisma.TransactionOrderByWithRelationInput> = {
      occurredAt: { occurredAt: query.sortDir },
      amountCents: { amountCents: query.sortDir },
      status: { status: query.sortDir },
    };

    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.transaction.findMany({
        where,
        include: {
          customer: {
            select: { name: true, segment: true },
          },
        },
        orderBy: [orderByMap[query.sortBy], { id: "asc" }],
        skip,
        take: query.pageSize,
      }),
      this.prisma.transaction.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        customer_id: row.customerId,
        customer_name: row.customer.name,
        segment: row.customer.segment,
        amount_cents: row.amountCents,
        currency: row.currency,
        status: row.status,
        failure_code: row.failureCode,
        occurred_at: row.occurredAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  async detectAnomalies(workspaceId: string, lookbackDays: number, metric?: AnomalyMetric): Promise<AnomaliesResponse> {
    const referenceNow = await this.getReferenceNow(workspaceId);
    const cacheKey = `analytics:anomalies:${workspaceId}:${lookbackDays}:${metric ?? "ALL"}:${referenceNow.toISOString().slice(0, 10)}`;
    const cached = await this.redis.getJson<AnomaliesResponse>(cacheKey);
    if (cached) {
      return cached;
    }

    const sinceDate = utcStartOfDaysAgo(lookbackDays, referenceNow);

    const rows = await this.prisma.$queryRaw<AnomalyBucketRawRow[]>`
      SELECT
        TO_CHAR(date_trunc('day', t."occurredAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
        c.segment,
        COUNT(*)::bigint AS total_count,
        COUNT(*) FILTER (WHERE t.status = 'FAILED')::bigint AS failed_count,
        COUNT(*) FILTER (WHERE t.status = 'REFUNDED')::bigint AS refunded_count,
        COALESCE(SUM(CASE WHEN t.status = 'PAID' THEN t."amountCents" ELSE 0 END), 0)::bigint AS paid_cents,
        MODE() WITHIN GROUP (ORDER BY t."failureCode") FILTER (WHERE t."failureCode" IS NOT NULL) AS top_failure_code
      FROM "Transaction" t
      INNER JOIN "Customer" c ON c.id = t."customerId"
      WHERE t."workspaceId" = ${workspaceId}
        AND t."occurredAt" >= ${sinceDate}
      GROUP BY 1, 2
      ORDER BY 1 ASC, 2 ASC
    `;

    const buckets: DailySegmentBucket[] = rows.map((r) => ({
      date: r.day,
      segment: r.segment,
      totalCount: Number(r.total_count),
      failedCount: Number(r.failed_count),
      refundedCount: Number(r.refunded_count),
      paidCents: Number(r.paid_cents),
      topFailureCode: r.top_failure_code,
    }));

    const anomalies = detectAnomaliesFromBuckets(buckets, metric);
    const response: AnomaliesResponse = {
      lookbackDays,
      anomalies,
    };

    await this.redis.setJson(cacheKey, response, ANALYTICS_CACHE_TTL_SEC);
    return response;
  }

  /**
   * Опорное время для окон аналитики: MAX(occurredAt) транзакций воркспейса (не позже текущего времени).
   * Seed фиксирует даты относительно момента первого запуска, поэтому окна считаются от последней транзакции.
   * Кэшируется в Redis; при отсутствии данных или ошибке возвращает текущее время.
   */
  async getReferenceNow(workspaceId: string): Promise<Date> {
    const now = new Date();
    const cacheKey = `analytics:ref-now:${workspaceId}`;

    const cached = await this.redis.getJson<string>(cacheKey);
    const cachedDate = cached ? new Date(cached) : null;
    if (cachedDate && !Number.isNaN(cachedDate.getTime())) {
      return cachedDate.getTime() > now.getTime() ? now : cachedDate;
    }

    try {
      const rows = await this.prisma.$queryRaw<MaxOccurredAtRawRow[]>`
        SELECT MAX(t."occurredAt") AS max_occurred_at
        FROM "Transaction" t
        WHERE t."workspaceId" = ${workspaceId}
      `;
      const raw = rows[0]?.max_occurred_at;
      const maxDate = raw ? new Date(raw) : null;
      if (!maxDate || Number.isNaN(maxDate.getTime())) {
        return now;
      }
      await this.redis.setJson(cacheKey, maxDate.toISOString(), REFERENCE_NOW_CACHE_TTL_SEC);
      return maxDate.getTime() > now.getTime() ? now : maxDate;
    } catch {
      return now;
    }
  }
}
