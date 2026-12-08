import { type AuthTokensResponse, type AuthUserDto, type LoginRequest, type RefreshRequest } from "@finops/shared";
import { Injectable, UnauthorizedException } from "@nestjs/common";

import { findUserWithMemberships, mapUserToAuthDto } from "./auth-user.mapper.js";
import { signAccessToken, signRefreshToken, verifyRefreshToken } from "./jwt.util.js";
import { verifyPassword } from "./password.util.js";
import { AuditService } from "../audit/audit.service.js";
import { getApiEnv } from "../common/env.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { RedisService } from "../redis/redis.service.js";

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly auditService: AuditService,
  ) {}

  async login(dto: LoginRequest): Promise<AuthTokensResponse> {
    const email = dto.email.trim().toLowerCase();
    const user = await findUserWithMemberships(this.prisma, { email });

    if (!user) {
      throw new UnauthorizedException("Invalid email or password");
    }

    const isPasswordValid = await verifyPassword(dto.password, user.passwordHash);
    if (!isPasswordValid) {
      throw new UnauthorizedException("Invalid email or password");
    }

    const userDto = mapUserToAuthDto(user);

    const primaryWorkspaceId = userDto.memberships[0]?.workspaceId;
    if (primaryWorkspaceId) {
      await this.auditService.record({
        workspaceId: primaryWorkspaceId,
        userId: user.id,
        action: "auth.login",
        metaJson: { email: user.email },
      });
    }

    return this.issueTokens(userDto);
  }

  async refresh(dto: RefreshRequest): Promise<AuthTokensResponse> {
    let claims: { sub: string; jti: string };
    try {
      claims = await verifyRefreshToken(dto.refreshToken);
    } catch {
      throw new UnauthorizedException("Invalid or expired refresh token");
    }

    const redisKey = this.refreshKey(claims.sub, claims.jti);
    const activeToken = await this.redis.getString(redisKey);
    if (!activeToken) {
      throw new UnauthorizedException("Refresh token has been revoked or expired");
    }

    await this.redis.deleteKey(redisKey);

    const user = await findUserWithMemberships(this.prisma, { id: claims.sub });
    if (!user) {
      throw new UnauthorizedException("User account not found");
    }

    return this.issueTokens(mapUserToAuthDto(user));
  }

  async logout(dto: RefreshRequest): Promise<{ ok: true }> {
    try {
      const claims = await verifyRefreshToken(dto.refreshToken);
      await this.redis.deleteKey(this.refreshKey(claims.sub, claims.jti));
    } catch {
      // Idempotent logout if token is already expired/invalid
    }
    return { ok: true };
  }

  private async issueTokens(user: AuthUserDto): Promise<AuthTokensResponse> {
    const env = getApiEnv();
    const accessToken = await signAccessToken(user.id, user.email);
    const { token: refreshToken, jti } = await signRefreshToken(user.id);

    await this.redis.setString(this.refreshKey(user.id, jti), "1", env.refreshTokenTtlSec);

    return {
      accessToken,
      refreshToken,
      expiresInSec: env.accessTokenTtlSec,
      user,
    };
  }

  private refreshKey(userId: string, jti: string): string {
    return `refresh:${userId}:${jti}`;
  }
}
