import { SetMetadata, UnauthorizedException, createParamDecorator, type ExecutionContext } from "@nestjs/common";

import type { AuthenticatedRequest, AuthenticatedUser } from "./auth.types.js";
import type { WorkspaceRole } from "@finops/shared";

export const ROLES_METADATA_KEY = "finops:roles";

export const Roles = (...roles: WorkspaceRole[]) => SetMetadata(ROLES_METADATA_KEY, roles);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
  const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!request.user) {
    throw new UnauthorizedException("User is not authenticated");
  }
  return request.user;
});
