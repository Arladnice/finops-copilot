import { Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from "@nestjs/common";

import { findUserWithMemberships, mapUserToAuthDto } from "./auth-user.mapper.js";
import { verifyAccessToken } from "./jwt.util.js";
import { PrismaService } from "../prisma/prisma.service.js";

import type { AuthenticatedRequest } from "./auth.types.js";

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = this.extractToken(request);
    if (!token) {
      throw new UnauthorizedException("Missing bearer authorization token");
    }

    let userId: string;
    try {
      const claims = await verifyAccessToken(token);
      userId = claims.sub;
    } catch {
      throw new UnauthorizedException("Invalid or expired access token");
    }

    const user = await findUserWithMemberships(this.prisma, { id: userId });

    if (!user) {
      throw new UnauthorizedException("User account no longer exists");
    }

    request.user = mapUserToAuthDto(user);

    return true;
  }

  private extractToken(request: AuthenticatedRequest): string | null {
    const authHeader = request.headers.authorization;
    if (typeof authHeader !== "string") {
      return null;
    }

    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    return match?.[1] ?? null;
  }
}
