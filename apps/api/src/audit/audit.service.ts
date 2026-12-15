import { type AuditLogPagedResponse, type PaginationQuery } from "@finops/shared";
import { Injectable, Logger } from "@nestjs/common";
import { type Prisma } from "@prisma/client";

import { PrismaService } from "../prisma/prisma.service.js";

export interface RecordAuditParams {
  workspaceId: string;
  userId?: string | null;
  action: string;
  metaJson?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(params: RecordAuditParams): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId ?? null,
          action: params.action,
          metaJson: params.metaJson,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to persist audit log (${params.action}): ${message}`);
    }
  }

  async listAuditLogs(workspaceId: string, query: PaginationQuery): Promise<AuditLogPagedResponse> {
    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where: { workspaceId },
        include: {
          user: {
            select: { email: true },
          },
        },
        orderBy: { createdAt: query.sortDir },
        skip,
        take: query.pageSize,
      }),
      this.prisma.auditLog.count({ where: { workspaceId } }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        workspaceId: row.workspaceId,
        userId: row.userId,
        userEmail: row.user?.email ?? null,
        action: row.action,
        metaJson: row.metaJson ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }
}
