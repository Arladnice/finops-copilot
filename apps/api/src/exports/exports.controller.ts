import {
  type AuthUserDto,
  type CreateExportRequest,
  createExportRequestSchema,
  type ExportJobDto,
} from "@finops/shared";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";

import { ExportsService } from "./exports.service.js";
import { CurrentUser, Roles } from "../auth/decorators.js";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import { RolesGuard } from "../auth/roles.guard.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";

@ApiTags("exports")
@ApiBearerAuth()
@Controller("workspaces/:workspaceId/exports")
@UseGuards(JwtAuthGuard, RolesGuard)
export class ExportsController {
  constructor(private readonly exportsService: ExportsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @Roles("OWNER", "ANALYST")
  @ApiOperation({ summary: "Enqueue asynchronous BullMQ CSV export of filtered transactions" })
  async createExport(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @CurrentUser() user: AuthUserDto,
    @Body(new ZodValidationPipe(createExportRequestSchema)) body: CreateExportRequest,
  ): Promise<ExportJobDto> {
    return this.exportsService.enqueueExport(workspaceId, user.id, body);
  }

  @Get(":jobId")
  @Roles("OWNER", "ANALYST", "VIEWER")
  @ApiOperation({ summary: "Get BullMQ CSV export job status and progress" })
  async getExportStatus(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Param("jobId", ParseUUIDPipe) jobId: string,
  ): Promise<ExportJobDto> {
    return this.exportsService.getExportStatus(workspaceId, jobId);
  }

  @Get(":jobId/download")
  @Roles("OWNER", "ANALYST", "VIEWER")
  @ApiOperation({ summary: "Download completed CSV export file" })
  async downloadExport(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Param("jobId", ParseUUIDPipe) jobId: string,
  ): Promise<StreamableFile> {
    const { filename, csv } = await this.exportsService.getExportFile(workspaceId, jobId);
    return new StreamableFile(Buffer.from(csv, "utf-8"), {
      type: "text/csv; charset=utf-8",
      disposition: `attachment; filename="${filename}"`,
    });
  }
}
