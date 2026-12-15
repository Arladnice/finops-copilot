import { describe, expect, it, vi } from "vitest";

import { AnalyticsService, utcStartOfDaysAgo } from "./analytics.service.js";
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

    const sqlTemplate = (queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join(" ");
    expect(sqlTemplate).not.toContain('INNER JOIN "Customer"');

    await service.getKpiSummary("ws-1", { periodDays: 30, segment: "ENTERPRISE" });
    const sqlWithSegment = (queryRaw.mock.calls[1]?.[0] as TemplateStringsArray).join(" ");
    expect(sqlWithSegment).toContain('INNER JOIN "Customer"');
  });
});
