import { type ExportJobDto } from "@finops/shared";
import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { type Job } from "bullmq";

import { EXPORT_CSV_HEADER, formatTransactionCsvRow } from "./csv.util.js";
import {
  EXPORT_BATCH_SIZE,
  EXPORT_TTL_SECONDS,
  EXPORTS_QUEUE_NAME,
  exportCsvKey,
  exportMetaKey,
  type ExportJobPayload,
  type ExportJobResult,
} from "./exports.constants.js";
import { AnalyticsService } from "../analytics/analytics.service.js";
import { buildTransactionsWhereInput } from "../analytics/transactions-where.util.js";
import { AuditService } from "../audit/audit.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { RedisService } from "../redis/redis.service.js";

@Processor(EXPORTS_QUEUE_NAME)
export class ExportsProcessor extends WorkerHost {
  private readonly logger = new Logger(ExportsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly auditService: AuditService,
    private readonly analyticsService: AnalyticsService,
  ) {
    super();
  }

  async process(job: Job<ExportJobPayload, ExportJobResult>): Promise<ExportJobResult> {
    const { jobId, workspaceId, userId, filters } = job.data;
    const filename = `finops-transactions-${jobId.slice(0, 8)}.csv`;

    const existingMeta = await this.redis.getJson<ExportJobDto>(exportMetaKey(jobId));
    const createdAt = existingMeta?.createdAt ?? new Date().toISOString();

    await this.redis.setJson(
      exportMetaKey(jobId),
      {
        jobId,
        workspaceId,
        status: "active",
        progress: 5,
        rowCount: null,
        filename,
        error: null,
        createdAt,
        finishedAt: null,
      } satisfies ExportJobDto,
      EXPORT_TTL_SECONDS,
    );

    try {
      const referenceNow = filters.periodDays ? await this.analyticsService.getReferenceNow(workspaceId) : undefined;
      const where = buildTransactionsWhereInput(workspaceId, filters, referenceNow);
      const total = await this.prisma.transaction.count({ where });

      const lines: string[] = [EXPORT_CSV_HEADER];
      let processed = 0;
      let cursorId: string | undefined;

      while (true) {
        const batch = await this.prisma.transaction.findMany({
          where,
          include: {
            customer: { select: { name: true, segment: true } },
          },
          orderBy: [{ occurredAt: "desc" }, { id: "asc" }],
          take: EXPORT_BATCH_SIZE,
          ...(cursorId ? { skip: 1, cursor: { id: cursorId } } : {}),
        });

        if (batch.length === 0) {
          break;
        }

        for (const row of batch) {
          lines.push(
            formatTransactionCsvRow({
              occurredAt: row.occurredAt,
              customerName: row.customer.name,
              segment: row.customer.segment,
              amountCents: row.amountCents,
              currency: row.currency,
              status: row.status,
              failureCode: row.failureCode,
            }),
          );
        }

        processed += batch.length;
        cursorId = batch[batch.length - 1]?.id;

        const pct = total > 0 ? Math.min(99, Math.max(10, Math.round((processed / total) * 100))) : 99;
        await job.updateProgress(pct);

        if (batch.length < EXPORT_BATCH_SIZE) {
          break;
        }
      }

      const csvContent = `\uFEFF${lines.join("\n")}\n`;
      await this.redis.setGzippedString(exportCsvKey(jobId), csvContent, EXPORT_TTL_SECONDS);

      const completedMeta: ExportJobDto = {
        jobId,
        workspaceId,
        status: "completed",
        progress: 100,
        rowCount: processed,
        filename,
        error: null,
        createdAt,
        finishedAt: new Date().toISOString(),
      };
      await this.redis.setJson(exportMetaKey(jobId), completedMeta, EXPORT_TTL_SECONDS);
      await job.updateProgress(100);

      await this.auditService.record({
        workspaceId,
        userId,
        action: "analytics.export.completed",
        metaJson: { jobId, rowCount: processed, filename },
      });

      this.logger.log(`Completed CSV export ${jobId} (${processed} rows)`);
      return { rowCount: processed, filename };
    } catch (error) {
      const message = error instanceof Error ? error.message : "CSV export failed";
      await this.redis.setJson(
        exportMetaKey(jobId),
        {
          jobId,
          workspaceId,
          status: "failed",
          progress: 0,
          rowCount: null,
          filename: null,
          error: message,
          createdAt,
          finishedAt: new Date().toISOString(),
        } satisfies ExportJobDto,
        EXPORT_TTL_SECONDS,
      );
      throw error;
    }
  }
}
