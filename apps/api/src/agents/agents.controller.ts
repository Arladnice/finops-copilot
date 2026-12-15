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
  Delete,
  ForbiddenException,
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
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type Observable } from "rxjs";

import { AgentsService } from "./agents.service.js";
import { type AuthenticatedRequest } from "../auth/auth.types.js";
import { CurrentUser, Roles } from "../auth/decorators.js";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import { RolesGuard } from "../auth/roles.guard.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";

@ApiTags("agents")
@ApiBearerAuth()
@Controller("workspaces/:workspaceId/runs")
@UseGuards(JwtAuthGuard, RolesGuard)
export class WorkspaceAgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Post()
  @Roles("OWNER", "ANALYST")
  @ApiOperation({ summary: "Start an AI Copilot investigation run (OWNER / ANALYST only)" })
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
  @ApiOperation({ summary: "List recent AI Copilot runs in workspace" })
  async listRuns(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Query(new ZodValidationPipe(paginationQuerySchema)) query: PaginationQuery,
  ): Promise<AgentRunPagedResponse> {
    return this.agentsService.listRuns(workspaceId, query);
  }

  @Get(":runId")
  @Roles("OWNER", "ANALYST", "VIEWER")
  @ApiOperation({ summary: "Inspect an AI Copilot run with persisted tool steps" })
  async getRun(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Param("runId", ParseUUIDPipe) runId: string,
  ): Promise<AgentRunDto> {
    return this.agentsService.getRun(runId, workspaceId);
  }

  @Post(":runId/cancel")
  @HttpCode(HttpStatus.OK)
  @Roles("OWNER", "ANALYST")
  @ApiOperation({ summary: "Cancel an active AI Copilot run via AbortController" })
  async cancelRun(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Param("runId", ParseUUIDPipe) runId: string,
    @CurrentUser() user: AuthUserDto,
  ): Promise<AgentRunDto> {
    return this.agentsService.cancelRun(runId, user.id, workspaceId);
  }

  @Delete(":runId")
  @HttpCode(HttpStatus.OK)
  @Roles("OWNER", "ANALYST", "VIEWER")
  @ApiOperation({ summary: "Delete an AI Copilot run (OWNER or run author only)" })
  async deleteRun(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Param("runId", ParseUUIDPipe) runId: string,
    @CurrentUser() user: AuthUserDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ ok: true }> {
    const role = req.workspaceMembership?.role;
    if (!role) {
      throw new ForbiddenException("Workspace membership context is required");
    }
    return this.agentsService.deleteRun(runId, workspaceId, user.id, role);
  }

  @Sse(":runId/stream")
  @Roles("OWNER", "ANALYST", "VIEWER")
  @ApiOperation({ summary: "Stream AI Copilot steps, artifacts, and text deltas over SSE" })
  streamWorkspaceRun(
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Param("runId", ParseUUIDPipe) runId: string,
  ): Promise<Observable<MessageEvent>> {
    return this.agentsService.streamRun(runId, workspaceId);
  }
}

@ApiTags("agents")
@ApiBearerAuth()
@Controller("runs")
@UseGuards(JwtAuthGuard, RolesGuard)
export class RunStreamController {
  constructor(private readonly agentsService: AgentsService) {}

  @Get(":runId")
  @Roles("OWNER", "ANALYST", "VIEWER")
  @ApiOperation({ summary: "Get AI Copilot run details by runId" })
  async getRun(@Param("runId", ParseUUIDPipe) runId: string, @Req() req: AuthenticatedRequest): Promise<AgentRunDto> {
    return this.agentsService.getRun(runId, this.requireWorkspaceId(req));
  }

  @Post(":runId/cancel")
  @HttpCode(HttpStatus.OK)
  @Roles("OWNER", "ANALYST")
  @ApiOperation({ summary: "Cancel an active AI Copilot run by runId" })
  async cancelRun(
    @Param("runId", ParseUUIDPipe) runId: string,
    @CurrentUser() user: AuthUserDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<AgentRunDto> {
    return this.agentsService.cancelRun(runId, user.id, this.requireWorkspaceId(req));
  }

  @Sse(":runId/stream")
  @Roles("OWNER", "ANALYST", "VIEWER")
  @ApiOperation({ summary: "Stream AI Copilot run events over SSE by runId" })
  streamRun(
    @Param("runId", ParseUUIDPipe) runId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<Observable<MessageEvent>> {
    return this.agentsService.streamRun(runId, this.requireWorkspaceId(req));
  }

  private requireWorkspaceId(req: AuthenticatedRequest): string {
    const workspaceId = req.workspaceMembership?.workspaceId;
    if (!workspaceId) {
      throw new ForbiddenException("Workspace context is required for this operation");
    }
    return workspaceId;
  }
}
