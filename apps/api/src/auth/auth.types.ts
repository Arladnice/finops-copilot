import type { AuthUserDto, WorkspaceMembershipDto, WorkspaceRole } from "@finops/shared";
import type { Request } from "express";

export type AuthenticatedUser = AuthUserDto;

export interface AccessTokenClaims {
  sub: string;
  email: string;
  tokenType: "access";
}

export interface RefreshTokenClaims {
  sub: string;
  jti: string;
  tokenType: "refresh";
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  workspaceMembership?: WorkspaceMembershipDto;
  requiredRoles?: WorkspaceRole[];
}
