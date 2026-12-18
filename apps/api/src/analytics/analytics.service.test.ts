import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AnalyticsService, utcStartOfDaysAgo } from "./analytics.service.js";
import { buildTransactionsWhereInput } from "./transactions-where.util.js";
import { type PrismaService } from "../prisma/prisma.service.js";
import { type RedisService } from "../redis/redis.service.js";

describe("utcStartOfDaysAgo", () => {
  it("normalizes date to 00:00:00.000Z UTC regardless of current time of day", () => {
    const now = new Date("2026-12-15T18:45:33.789Z");
    const result = utcStartOfDaysAgo(7, now);
    expect(result.toISOString()).toBe("2026-12-08T00:00:00.000Z");
  });

  it("handles month boundaries accurately in UTC", () => {
    const now = new Date("2026-03-03T01:10:00.000Z");
    const result = utcStartOfDaysAgo(5, now);
    expect(result.toISOString()).toBe("2026-02-26T00:00:00.000Z");
  });
});

describe("AnalyticsService SQL query optimization", () => {
  it("omits INNER JOIN Customer in getKpiSummary when segment is not provided", async () => {
    const queryRaw = vi.fn().mockResolvedValue([
      {
        gross_volume_cents: 100000n,
        net_revenue_cents: 80000n,
        failed_count: 2n,
        refunded_count: 1n,
        total_count: 10n,
      },
    ]);
    const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
    const redis = {
      getJson: vi.fn().mockResolvedValue(null),
      setJson: vi.fn().mockResolvedValue(undefined),
    } as unknown as RedisService;

    const service = new AnalyticsService(prisma, redis);
    await service.getKpiSummary("ws-1", { periodDays: 30 });

    // calls[0] — MAX(occurredAt) для referenceNow, calls[1] — сам KPI-запрос
    const sqlTemplate = (queryRaw.mock.calls[1]?.[0] as TemplateStringsArray).join(" ");
    expect(sqlTemplate).not.toContain('INNER JOIN "Customer"');

    await service.getKpiSummary("ws-1", { periodDays: 30, segment: "ENTERPRISE" });
    const sqlWithSegment = (queryRaw.mock.calls[3]?.[0] as TemplateStringsArray).join(" ");
    expect(sqlWithSegment).toContain('INNER JOIN "Customer"');
  });
});

describe("AnalyticsService.getReferenceNow", () => {
  const SYSTEM_NOW = new Date("2026-12-15T12:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(SYSTEM_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function makeService(queryRaw: ReturnType<typeof vi.fn>, cachedValue: unknown = null) {
    const redis = {
      getJson: vi.fn().mockResolvedValue(cachedValue),
      setJson: vi.fn().mockResolvedValue(undefined),
    };
    const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
    const service = new AnalyticsService(prisma, redis as unknown as RedisService);
    return { service, redis };
  }

  it("берёт MAX(occurredAt) воркспейса и кэширует его на 300 секунд", async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ max_occurred_at: new Date("2026-12-01T10:30:00.000Z") }]);
    const { service, redis } = makeService(queryRaw);

    const result = await service.getReferenceNow("ws-1");

    expect(result.toISOString()).toBe("2026-12-01T10:30:00.000Z");
    expect(redis.setJson).toHaveBeenCalledWith("analytics:ref-now:ws-1", "2026-12-01T10:30:00.000Z", 300);
    const sql = (queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join(" ");
    expect(sql).toContain("MAX(");
  });

  it("использует значение из Redis без обращения к БД", async () => {
    const queryRaw = vi.fn();
    const { service } = makeService(queryRaw, "2026-12-02T00:00:00.000Z");

    const result = await service.getReferenceNow("ws-1");

    expect(result.toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("возвращает текущее время, если транзакций нет", async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ max_occurred_at: null }]);
    const { service, redis } = makeService(queryRaw);

    const result = await service.getReferenceNow("ws-1");

    expect(result.toISOString()).toBe(SYSTEM_NOW.toISOString());
    expect(redis.setJson).not.toHaveBeenCalled();
  });

  it("возвращает текущее время при ошибке БД", async () => {
    const queryRaw = vi.fn().mockRejectedValue(new Error("db down"));
    const { service } = makeService(queryRaw);

    const result = await service.getReferenceNow("ws-1");

    expect(result.toISOString()).toBe(SYSTEM_NOW.toISOString());
  });

  it("не возвращает время из будущего", async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ max_occurred_at: new Date("2027-06-01T00:00:00.000Z") }]);
    const { service } = makeService(queryRaw);

    const result = await service.getReferenceNow("ws-1");

    expect(result.toISOString()).toBe(SYSTEM_NOW.toISOString());
  });

  it("окно KPI отсчитывается от referenceNow, а ключ кэша содержит его день", async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ max_occurred_at: new Date("2026-11-20T15:00:00.000Z") }])
      .mockResolvedValueOnce([
        { gross_volume_cents: 0n, net_revenue_cents: 0n, failed_count: 0n, refunded_count: 0n, total_count: 0n },
      ]);
    const { service, redis } = makeService(queryRaw);

    await service.getKpiSummary("ws-1", { periodDays: 14 });

    // шаблонные значения: [workspaceId, sinceDate]
    const kpiValues = queryRaw.mock.calls[1]?.slice(1) as unknown[];
    expect(kpiValues[0]).toBe("ws-1");
    expect((kpiValues[1] as Date).toISOString()).toBe("2026-11-06T00:00:00.000Z");
    expect(redis.getJson).toHaveBeenCalledWith("analytics:kpi:ws-1:14:ALL:2026-11-20");
  });

  it("окно аномалий и таймсерий отсчитывается от referenceNow", async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ max_occurred_at: new Date("2026-11-20T15:00:00.000Z") }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ max_occurred_at: new Date("2026-11-20T15:00:00.000Z") }])
      .mockResolvedValueOnce([]);
    const { service } = makeService(queryRaw);

    await service.detectAnomalies("ws-1", 14);
    await service.getTimeseries("ws-1", { periodDays: 7 });

    expect((queryRaw.mock.calls[1]?.[2] as Date).toISOString()).toBe("2026-11-06T00:00:00.000Z");
    expect((queryRaw.mock.calls[3]?.[2] as Date).toISOString()).toBe("2026-11-13T00:00:00.000Z");
  });

  it("buildTransactionsWhereInput aligns periodDays to the exact same UTC midnight boundary as KPI", () => {
    const referenceNow = new Date("2026-11-20T18:45:33.789Z");
    const where = buildTransactionsWhereInput("ws-1", { periodDays: 14 }, referenceNow);

    expect(where.occurredAt).toEqual({ gte: utcStartOfDaysAgo(14, referenceNow) });
    expect((where.occurredAt as { gte: Date }).gte.toISOString()).toBe("2026-11-06T00:00:00.000Z");
  });
});
