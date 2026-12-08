import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";

import { ROLES_METADATA_KEY } from "./decorators.js";
import { PrismaService } from "../prisma/prisma.service.js";

import type { AuthenticatedRequest } from "./auth.types.js";
import type { WorkspaceRole } from "@finops/shared";

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<WorkspaceRole[] | undefined>(ROLES_METADATA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException("User is not authenticated");
    }

    const workspaceId = await this.resolveWorkspaceId(request);
    if (!workspaceId) {
      throw new ForbiddenException("Workspace context is required for this operation");
    }

    const membership = user.memberships.find((m) => m.workspaceId === workspaceId);
    if (!membership) {
      throw new ForbiddenException("You do not have access to this workspace");
    }

    if (!requiredRoles.includes(membership.role)) {
      throw new ForbiddenException(
        `Insufficient workspace permissions: requires ${requiredRoles.join(" or ")}, got ${membership.role}`,
      );
    }

    request.workspaceMembership = membership;
    request.requiredRoles = requiredRoles;
    return true;
  }

  private async resolveWorkspaceId(request: AuthenticatedRequest): Promise<string | null> {
    const paramWorkspaceId = request.params.workspaceId;
    if (typeof paramWorkspaceId === "string" && paramWorkspaceId.length > 0) {
      return paramWorkspaceId;
    }

    const headerWorkspaceId = request.headers["x-workspace-id"];
    if (typeof headerWorkspaceId === "string" && headerWorkspaceId.length > 0) {
      return headerWorkspaceId;
    }

    const paramRunId = request.params.runId;
    if (typeof paramRunId === "string" && paramRunId.length > 0) {
      const run = await this.prisma.agentRun.findUnique({
        where: { id: paramRunId },
        select: { workspaceId: true },
      });
      if (!run) {
        throw new NotFoundException(`Agent run ${paramRunId} not found`);
      }
      return run.workspaceId;
    }

    return null;
  }
}
