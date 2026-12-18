import { HttpException, HttpStatus } from "@nestjs/common";
import { type Queue } from "bullmq";
import { describe, expect, it, vi } from "vitest";

import {
  EXPORT_RATE_LIMIT_MAX,
  EXPORT_RATE_LIMIT_WINDOW_SECONDS,
  exportRateLimitKey,
  type ExportJobPayload,
  type ExportJobResult,
} from "./exports.constants.js";
import { ExportsService } from "./exports.service.js";
import { type AuditService } from "../audit/audit.service.js";
import { type RedisService } from "../redis/redis.service.js";

function createExportsServiceHarness() {
  const exportsQueue = {
    add: vi.fn().mockResolvedValue({}),
    getJob: vi.fn().mockResolvedValue(null),
  };

  const redis = {
    incrementWithTtl: vi.fn().mockResolvedValue(1),
    setJson: vi.fn().mockResolvedValue(undefined),
    getJson: vi.fn().mockResolvedValue(null),
    getGzippedString: vi.fn().mockResolvedValue(null),
  };

  const auditService = {
    record: vi.fn().mockResolvedValue(undefined),
  };

  const service = new ExportsService(
    exportsQueue as unknown as Queue<ExportJobPayload, ExportJobResult>,
    redis as unknown as RedisService,
    auditService as unknown as AuditService,
  );

  return { service, exportsQueue, redis, auditService };
}

describe("ExportsService", () => {
  it("enqueues export when within per-workspace rate limit", async () => {
    const { service, exportsQueue, redis, auditService } = createExportsServiceHarness();
    redis.incrementWithTtl.mockResolvedValueOnce(EXPORT_RATE_LIMIT_MAX);

    const job = await service.enqueueExport("ws-1", "user-1", { periodDays: 30 });

    expect(job.workspaceId).toBe("ws-1");
    expect(job.status).toBe("queued");
    expect(redis.incrementWithTtl).toHaveBeenCalledWith(exportRateLimitKey("ws-1"), EXPORT_RATE_LIMIT_WINDOW_SECONDS);
    expect(exportsQueue.add).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        userId: "user-1",
        action: "analytics.export.requested",
      }),
    );
  });

  it("rejects enqueueExport with 429 when per-workspace rate limit is exceeded", async () => {
    const { service, exportsQueue, redis, auditService } = createExportsServiceHarness();
    redis.incrementWithTtl.mockResolvedValueOnce(EXPORT_RATE_LIMIT_MAX + 1);

    try {
      await service.enqueueExport("ws-1", "user-1", { periodDays: 7 });
      expect.fail("Expected HttpException");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    }

    expect(exportsQueue.add).not.toHaveBeenCalled();
    expect(redis.setJson).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("fails open and still enqueues export when Redis rate limit check throws", async () => {
    const { service, exportsQueue, redis } = createExportsServiceHarness();
    redis.incrementWithTtl.mockRejectedValueOnce(new Error("Redis connection timeout"));

    const job = await service.enqueueExport("ws-failopen", "user-1", { periodDays: 14 });

    expect(job.workspaceId).toBe("ws-failopen");
    expect(job.status).toBe("queued");
    expect(exportsQueue.add).toHaveBeenCalledTimes(1);
  });
});
