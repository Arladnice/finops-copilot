import { type Job } from "bullmq";
import { describe, expect, it, vi } from "vitest";

import {
  EXPORT_WORKER_CONCURRENCY,
  MAX_EXPORT_ROWS,
  type ExportJobPayload,
  type ExportJobResult,
} from "./exports.constants.js";
import { ExportsProcessor } from "./exports.processor.js";
import { type AnalyticsService } from "../analytics/analytics.service.js";
import { type AuditService } from "../audit/audit.service.js";
import { type PrismaService } from "../prisma/prisma.service.js";
import { type RedisService } from "../redis/redis.service.js";

function createProcessor(referenceNow: Date) {
  const count = vi.fn().mockResolvedValue(0);
  const findMany = vi.fn().mockResolvedValue([]);
  const prisma = { transaction: { count, findMany } } as unknown as PrismaService;
  const setJson = vi.fn().mockResolvedValue(undefined);
  const setGzippedString = vi.fn().mockResolvedValue(undefined);
  const redis = {
    getJson: vi.fn().mockResolvedValue(null),
    setJson,
    setGzippedString,
  } as unknown as RedisService;
  const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const getReferenceNow = vi.fn().mockResolvedValue(referenceNow);
  const analytics = { getReferenceNow } as unknown as AnalyticsService;

  return {
    processor: new ExportsProcessor(prisma, redis, audit, analytics),
    count,
    findMany,
    setJson,
    setGzippedString,
    getReferenceNow,
  };
}

function createJob(filters: ExportJobPayload["filters"]) {
  return {
    data: { jobId: "12345678-aaaa", workspaceId: "ws-1", userId: "user-1", filters },
    updateProgress: vi.fn().mockResolvedValue(undefined),
  } as unknown as Job<ExportJobPayload, ExportJobResult>;
}

describe("ExportsProcessor", () => {
  it("строит окно periodDays от UTC-полуночи опорного времени (в паритете с KPI и аналитикой)", async () => {
    const referenceNow = new Date("2025-01-31T12:00:00.000Z");
    const { processor, count, getReferenceNow } = createProcessor(referenceNow);

    await processor.process(createJob({ periodDays: 7 }));

    expect(getReferenceNow).toHaveBeenCalledWith("ws-1");
    expect(count).toHaveBeenCalledWith({
      where: {
        workspaceId: "ws-1",
        occurredAt: { gte: new Date("2025-01-24T00:00:00.000Z") },
      },
    });
  });

  it("не запрашивает опорное время, если periodDays не задан", async () => {
    const { processor, count, getReferenceNow } = createProcessor(new Date());

    await processor.process(createJob({}));

    expect(getReferenceNow).not.toHaveBeenCalled();
    expect(count).toHaveBeenCalledWith({ where: { workspaceId: "ws-1" } });
  });

  it("отклоняет экспорт и помечает задачу failed, если число строк превышает MAX_EXPORT_ROWS", async () => {
    const { processor, count, findMany, setJson, setGzippedString } = createProcessor(
      new Date("2025-01-31T12:00:00.000Z"),
    );
    count.mockResolvedValueOnce(MAX_EXPORT_ROWS + 1);

    await expect(processor.process(createJob({ periodDays: 90 }))).rejects.toThrow(/Export row limit exceeded/);

    expect(findMany).not.toHaveBeenCalled();
    expect(setGzippedString).not.toHaveBeenCalled();
    const lastSetJsonCall = setJson.mock.calls[setJson.mock.calls.length - 1] as
      [string, { status: string; error: string | null }, number] | undefined;
    expect(lastSetJsonCall?.[0]).toBe("export:meta:12345678-aaaa");
    expect(lastSetJsonCall?.[1].status).toBe("failed");
    expect(lastSetJsonCall?.[1].error).toContain(`${MAX_EXPORT_ROWS}`);
  });

  it("configures BullMQ processor worker concurrency to 2", () => {
    const metadataKeys = Reflect.getMetadataKeys(ExportsProcessor);
    const workerOptions = metadataKeys
      .map((key) => Reflect.getMetadata(key, ExportsProcessor) as Record<string, unknown> | undefined)
      .find((value) => value && typeof value === "object" && "concurrency" in value);

    expect(workerOptions?.concurrency).toBe(EXPORT_WORKER_CONCURRENCY);
    expect(EXPORT_WORKER_CONCURRENCY).toBe(2);
  });
});
