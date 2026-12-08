import {
  type AgentRunDto,
  type AgentRunPagedResponse,
  type AuthUserDto,
  type CreateAgentRunRequest,
  createAgentRunRequestSchema,
  type CreateAgentRunResponse,
  type PaginationQuery,
  paginationQuerySchema,
} from "@finops/shared";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  type MessageEvent,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Sse,
  UseGuards,
} from "@nestjs/common";
import { type Observable } from "rxjs";

import { AgentsService } from "./agents.service.js";
import { type AuthenticatedRequest } from "../auth/auth.types.js";
import { CurrentUser, Roles } from "../auth/decorators.js";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import { RolesGuard } from "../auth/roles.guard.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";

@Controller("workspaces/:workspaceId/runs")
@UseGuards(JwtAuthGuard, RolesGuard)
export class WorkspaceAgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Post()
  @Roles("OWNER", "ANALYST")
  async createRun(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @CurrentUser() user: AuthUserDto,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createAgentRunRequestSchema)) body: CreateAgentRunRequest,
  ): Promise<CreateAgentRunResponse> {
    const dailyQuota = req.workspaceMembership?.dailyAiQuota ?? 20;
    const clientIp = req.ip ?? "unknown";
    return this.agentsService.createRun(workspaceId, user.id, body.prompt, dailyQuota, clientIp);
  }

  @Get()
  @Roles("OWNER", "ANALYST", "VIEWER")
  async listRuns(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Query(new ZodValidationPipe(paginationQuerySchema)) query: PaginationQuery,
  ): Promise<AgentRunPagedResponse> {
    return this.agentsService.listRuns(workspaceId, query);
  }

  @Get(":runId")
  @Roles("OWNER", "ANALYST", "VIEWER")
  async getRun(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Param("runId", ParseUUIDPipe) runId: string,
  ): Promise<AgentRunDto> {
    return this.agentsService.getRun(runId, workspaceId);
  }

  @Post(":runId/cancel")
  @HttpCode(HttpStatus.OK)
  @Roles("OWNER", "ANALYST")
  async cancelRun(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Param("runId", ParseUUIDPipe) runId: string,
    @CurrentUser() user: AuthUserDto,
  ): Promise<AgentRunDto> {
    return this.agentsService.cancelRun(runId, user.id, workspaceId);
  }

  @Sse(":runId/stream")
  @Roles("OWNER", "ANALYST", "VIEWER")
  streamWorkspaceRun(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Param("runId", ParseUUIDPipe) runId: string,
  ): Promise<Observable<MessageEvent>> {
    return this.agentsService.streamRun(runId, workspaceId);
  }
}

@Controller("runs")
@UseGuards(JwtAuthGuard, RolesGuard)
export class RunStreamController {
  constructor(private readonly agentsService: AgentsService) {}

  @Get(":runId")
  @Roles("OWNER", "ANALYST", "VIEWER")
  async getRun(@Param("runId", ParseUUIDPipe) runId: string): Promise<AgentRunDto> {
    return this.agentsService.getRun(runId);
  }

  @Post(":runId/cancel")
  @HttpCode(HttpStatus.OK)
  @Roles("OWNER", "ANALYST")
  async cancelRun(
    @Param("runId", ParseUUIDPipe) runId: string,
    @CurrentUser() user: AuthUserDto,
  ): Promise<AgentRunDto> {
    return this.agentsService.cancelRun(runId, user.id);
  }

  @Sse(":runId/stream")
  @Roles("OWNER", "ANALYST", "VIEWER")
  streamRun(@Param("runId", ParseUUIDPipe) runId: string): Promise<Observable<MessageEvent>> {
    return this.agentsService.streamRun(runId);
  }
}
