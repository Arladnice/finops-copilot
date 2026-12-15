import { type Job } from "bullmq";
import { describe, expect, it, vi } from "vitest";

import { type ExportJobPayload, type ExportJobResult } from "./exports.constants.js";
import { ExportsProcessor } from "./exports.processor.js";
import { type AnalyticsService } from "../analytics/analytics.service.js";
import { type AuditService } from "../audit/audit.service.js";
import { type PrismaService } from "../prisma/prisma.service.js";
import { type RedisService } from "../redis/redis.service.js";

function createProcessor(referenceNow: Date) {
  const count = vi.fn().mockResolvedValue(0);
  const findMany = vi.fn().mockResolvedValue([]);
  const prisma = { transaction: { count, findMany } } as unknown as PrismaService;
  const redis = {
    getJson: vi.fn().mockResolvedValue(null),
    setJson: vi.fn().mockResolvedValue(undefined),
    setGzippedString: vi.fn().mockResolvedValue(undefined),
  } as unknown as RedisService;
  const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const getReferenceNow = vi.fn().mockResolvedValue(referenceNow);
  const analytics = { getReferenceNow } as unknown as AnalyticsService;

  return { processor: new ExportsProcessor(prisma, redis, audit, analytics), count, getReferenceNow };
}

function createJob(filters: ExportJobPayload["filters"]) {
  return {
    data: { jobId: "12345678-aaaa", workspaceId: "ws-1", userId: "user-1", filters },
    updateProgress: vi.fn().mockResolvedValue(undefined),
  } as unknown as Job<ExportJobPayload, ExportJobResult>;
}

describe("ExportsProcessor", () => {
  it("строит окно periodDays от опорного времени данных, а не от Date.now()", async () => {
    const referenceNow = new Date("2025-01-31T12:00:00.000Z");
    const { processor, count, getReferenceNow } = createProcessor(referenceNow);

    await processor.process(createJob({ periodDays: 7 }));

    expect(getReferenceNow).toHaveBeenCalledWith("ws-1");
    expect(count).toHaveBeenCalledWith({
      where: {
        workspaceId: "ws-1",
        occurredAt: { gte: new Date("2025-01-24T12:00:00.000Z") },
      },
    });
  });

  it("не запрашивает опорное время, если periodDays не задан", async () => {
    const { processor, count, getReferenceNow } = createProcessor(new Date());

    await processor.process(createJob({}));

    expect(getReferenceNow).not.toHaveBeenCalled();
    expect(count).toHaveBeenCalledWith({ where: { workspaceId: "ws-1" } });
  });
});
