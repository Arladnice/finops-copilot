import { type ExportJobDto } from "@finops/shared";
import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { type Job } from "bullmq";

import { EXPORT_CSV_HEADER, formatTransactionCsvRow } from "./csv.util.js";
import {
  EXPORT_BATCH_SIZE,
  EXPORT_TTL_SECONDS,
  EXPORT_WORKER_CONCURRENCY,
  EXPORTS_QUEUE_NAME,
  exportCsvKey,
  exportMetaKey,
  MAX_EXPORT_ROWS,
  type ExportJobPayload,
  type ExportJobResult,
} from "./exports.constants.js";
import { AnalyticsService } from "../analytics/analytics.service.js";
import { buildTransactionsWhereInput } from "../analytics/transactions-where.util.js";
import { AuditService } from "../audit/audit.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { RedisService } from "../redis/redis.service.js";

@Processor(EXPORTS_QUEUE_NAME, { concurrency: EXPORT_WORKER_CONCURRENCY })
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

      if (total > MAX_EXPORT_ROWS) {
        throw new Error(
          `Export row limit exceeded (${total} rows matched; maximum allowed is ${MAX_EXPORT_ROWS}). Narrow your filters and retry.`,
        );
      }

      const lines: string[] = [EXPORT_CSV_HEADER];
      let processed = 0;
      let cursorId: string | undefined;

      while (true) {
        const take = Math.min(EXPORT_BATCH_SIZE, MAX_EXPORT_ROWS - processed + 1);
        const batch = await this.prisma.transaction.findMany({
          where,
          include: {
            customer: { select: { name: true, segment: true } },
          },
          orderBy: [{ occurredAt: "desc" }, { id: "asc" }],
          take,
          ...(cursorId ? { skip: 1, cursor: { id: cursorId } } : {}),
        });

        if (batch.length === 0) {
          break;
        }

        if (processed + batch.length > MAX_EXPORT_ROWS) {
          throw new Error(
            `Export row limit exceeded (more than ${MAX_EXPORT_ROWS} rows matched). Narrow your filters and retry.`,
          );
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

        if (batch.length < take) {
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
