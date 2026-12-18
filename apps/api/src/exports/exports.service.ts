import { randomUUID } from "node:crypto";

import { type CreateExportRequest, type ExportJobDto } from "@finops/shared";
import { InjectQueue } from "@nestjs/bullmq";
import { HttpException, HttpStatus, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { type Queue } from "bullmq";

import {
  EXPORT_RATE_LIMIT_MAX,
  EXPORT_RATE_LIMIT_WINDOW_SECONDS,
  EXPORT_TTL_SECONDS,
  EXPORTS_QUEUE_NAME,
  exportCsvKey,
  exportMetaKey,
  exportRateLimitKey,
  type ExportJobPayload,
  type ExportJobResult,
} from "./exports.constants.js";
import { AuditService } from "../audit/audit.service.js";
import { RedisService } from "../redis/redis.service.js";

@Injectable()
export class ExportsService {
  private readonly logger = new Logger(ExportsService.name);

  constructor(
    @InjectQueue(EXPORTS_QUEUE_NAME) private readonly exportsQueue: Queue<ExportJobPayload, ExportJobResult>,
    private readonly redis: RedisService,
    private readonly auditService: AuditService,
  ) {}

  async enqueueExport(workspaceId: string, userId: string, filters: CreateExportRequest): Promise<ExportJobDto> {
    await this.enforceExportRateLimit(workspaceId);

    const jobId = randomUUID();
    const initialMeta: ExportJobDto = {
      jobId,
      workspaceId,
      status: "queued",
      progress: 0,
      rowCount: null,
      filename: null,
      error: null,
      createdAt: new Date().toISOString(),
      finishedAt: null,
    };

    await this.redis.setJson(exportMetaKey(jobId), initialMeta, EXPORT_TTL_SECONDS);

    await this.exportsQueue.add(
      "csv-export",
      { jobId, workspaceId, userId, filters },
      {
        jobId,
        removeOnComplete: { count: 10, age: 300 },
        removeOnFail: { count: 10, age: 300 },
      },
    );

    await this.auditService.record({
      workspaceId,
      userId,
      action: "analytics.export.requested",
      metaJson: {
        jobId,
        periodDays: filters.periodDays ?? null,
        segment: filters.segment ?? null,
        status: filters.status ?? null,
      },
    });

    return initialMeta;
  }

  async getExportStatus(workspaceId: string, jobId: string): Promise<ExportJobDto> {
    const meta = await this.redis.getJson<ExportJobDto>(exportMetaKey(jobId));
    if (!meta || meta.workspaceId !== workspaceId) {
      throw new NotFoundException(`Export job ${jobId} not found`);
    }

    const bullJob = await this.exportsQueue.getJob(jobId);
    if (bullJob && meta.status !== "completed" && meta.status !== "failed") {
      const state = await bullJob.getState();
      const rawProgress = typeof bullJob.progress === "number" ? bullJob.progress : meta.progress;
      const mappedStatus: ExportJobDto["status"] =
        state === "active" ? "active" : state === "completed" ? "completed" : state === "failed" ? "failed" : "queued";

      return {
        ...meta,
        status: mappedStatus,
        progress: Math.min(100, Math.max(0, Math.round(rawProgress))),
      };
    }

    return meta;
  }

  async getExportFile(workspaceId: string, jobId: string): Promise<{ filename: string; csv: string }> {
    const status = await this.getExportStatus(workspaceId, jobId);
    if (status.status !== "completed" || !status.filename) {
      throw new NotFoundException(`Export job ${jobId} is not ready for download (status: ${status.status})`);
    }

    const csv = await this.redis.getGzippedString(exportCsvKey(jobId));
    if (csv === null) {
      throw new NotFoundException(`Export file ${jobId} has expired`);
    }

    return { filename: status.filename, csv };
  }

  private async enforceExportRateLimit(workspaceId: string): Promise<void> {
    try {
      const count = await this.redis.incrementWithTtl(
        exportRateLimitKey(workspaceId),
        EXPORT_RATE_LIMIT_WINDOW_SECONDS,
      );
      if (count > EXPORT_RATE_LIMIT_MAX) {
        throw new HttpException(
          `Export rate limit exceeded (max ${EXPORT_RATE_LIMIT_MAX} requests per 5 minutes)`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Export rate limit check failed for workspace ${workspaceId} (${reason}); failing open.`);
    }
  }
}
