import { type AuditLogPagedResponse, type PaginationQuery, paginationQuerySchema } from "@finops/shared";
import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";

import { AuditService } from "./audit.service.js";
import { Roles } from "../auth/decorators.js";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import { RolesGuard } from "../auth/roles.guard.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";

@ApiTags("audit")
@ApiBearerAuth()
@Controller("workspaces/:workspaceId/audit-logs")
@UseGuards(JwtAuthGuard, RolesGuard)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @Roles("OWNER", "ANALYST")
  @ApiOperation({ summary: "List workspace security and agent audit logs (OWNER / ANALYST only)" })
  async listAuditLogs(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Query(new ZodValidationPipe(paginationQuerySchema)) query: PaginationQuery,
  ): Promise<AuditLogPagedResponse> {
    return this.auditService.listAuditLogs(workspaceId, query);
  }
}
