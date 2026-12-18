import { HttpException, HttpStatus, Logger, UnauthorizedException } from "@nestjs/common";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { AuthService } from "./auth.service.js";
import { signRefreshToken, verifyAccessToken, verifyRefreshToken } from "./jwt.util.js";
import { hashPassword } from "./password.util.js";
import { type AuditService } from "../audit/audit.service.js";
import { type PrismaService } from "../prisma/prisma.service.js";
import { type RedisService } from "../redis/redis.service.js";

describe("AuthService", () => {
  let validPasswordHash: string;

  beforeAll(async () => {
    validPasswordHash = await hashPassword("FinopsDemo123!");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createUserRecord() {
    return {
      id: "user-1",
      email: "owner@finops.dev",
      passwordHash: validPasswordHash,
      fullName: "Owner User",
      memberships: [
        {
          workspaceId: "ws-1",
          role: "OWNER",
          workspace: {
            name: "Acme SaaS",
            slug: "acme",
            dailyAiQuota: 20,
          },
        },
      ],
    };
  }

  function setupService(options?: {
    userRecord?: unknown;
    rateLimitAttempts?: number | Error;
    activeRefreshToken?: string | null;
  }) {
    const findUnique = vi
      .fn()
      .mockResolvedValue(options && "userRecord" in options ? options.userRecord : createUserRecord());
    const incrementWithTtl =
      options?.rateLimitAttempts instanceof Error
        ? vi.fn().mockRejectedValue(options.rateLimitAttempts)
        : vi.fn().mockResolvedValue(options?.rateLimitAttempts ?? 1);
    const setString = vi.fn().mockResolvedValue(undefined);
    const getAndDelete = vi
      .fn()
      .mockResolvedValue(options && "activeRefreshToken" in options ? options.activeRefreshToken : "1");
    const deleteKey = vi.fn().mockResolvedValue(undefined);
    const record = vi.fn().mockResolvedValue(undefined);

    const prisma = { user: { findUnique } } as unknown as PrismaService;
    const redis = { incrementWithTtl, setString, getAndDelete, deleteKey } as unknown as RedisService;
    const auditService = { record } as unknown as AuditService;

    return {
      service: new AuthService(prisma, redis, auditService),
      mocks: { findUnique, incrementWithTtl, setString, getAndDelete, deleteKey, record },
    };
  }

  it("logs in with valid credentials, stores refresh JTI in Redis, and records audit log", async () => {
    const { service, mocks } = setupService();

    const result = await service.login({ email: "  OWNER@FinOps.dev ", password: "FinopsDemo123!" }, "203.0.113.10");

    expect(mocks.incrementWithTtl).toHaveBeenCalledWith("ratelimit:auth:login:203.0.113.10", 300);
    expect(mocks.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: "owner@finops.dev" },
      }),
    );
    expect(mocks.record).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      userId: "user-1",
      action: "auth.login",
      metaJson: { email: "owner@finops.dev" },
    });

    const accessClaims = await verifyAccessToken(result.accessToken);
    const refreshClaims = await verifyRefreshToken(result.refreshToken);
    expect(accessClaims.sub).toBe("user-1");
    expect(refreshClaims.sub).toBe("user-1");
    expect(mocks.setString).toHaveBeenCalledWith(`refresh:user-1:${refreshClaims.jti}`, "1", 604_800);
    expect(result.user.id).toBe("user-1");
  });

  it("throws UnauthorizedException for unknown email or wrong password", async () => {
    const unknownEmail = setupService({ userRecord: null });
    await expect(
      unknownEmail.service.login({ email: "missing@finops.dev", password: "FinopsDemo123!" }),
    ).rejects.toThrow(UnauthorizedException);

    const wrongPassword = setupService();
    await expect(
      wrongPassword.service.login({ email: "owner@finops.dev", password: "WrongPassword999!" }),
    ).rejects.toThrow(UnauthorizedException);
    expect(wrongPassword.mocks.record).not.toHaveBeenCalled();
  });

  it("returns 429 Too Many Requests when login rate limit is exceeded and fails open on Redis errors", async () => {
    const limited = setupService({ rateLimitAttempts: 31 });
    await expect(
      limited.service.login({ email: "owner@finops.dev", password: "FinopsDemo123!" }, "198.51.100.5"),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpException && err.getStatus() === Number(HttpStatus.TOO_MANY_REQUESTS),
    );
    expect(limited.mocks.findUnique).not.toHaveBeenCalled();

    const warnSpy = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const redisDown = setupService({ rateLimitAttempts: new Error("ECONNREFUSED") });
    const response = await redisDown.service.login(
      { email: "owner@finops.dev", password: "FinopsDemo123!" },
      "198.51.100.6",
    );
    expect(response.accessToken).toBeTruthy();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("rotates refresh tokens atomically via getAndDelete and rejects revoked or invalid tokens", async () => {
    const { token: validRefresh, jti } = await signRefreshToken("user-1");
    const { service, mocks } = setupService({ activeRefreshToken: "1" });

    const rotated = await service.refresh({ refreshToken: validRefresh });
    expect(mocks.getAndDelete).toHaveBeenCalledWith(`refresh:user-1:${jti}`);

    const newRefreshClaims = await verifyRefreshToken(rotated.refreshToken);
    expect(newRefreshClaims.jti).not.toBe(jti);
    expect(mocks.setString).toHaveBeenCalledWith(`refresh:user-1:${newRefreshClaims.jti}`, "1", 604_800);

    const revoked = setupService({ activeRefreshToken: null });
    await expect(revoked.service.refresh({ refreshToken: validRefresh })).rejects.toThrow(UnauthorizedException);

    await expect(service.refresh({ refreshToken: "not-a-valid-jwt" })).rejects.toThrow(UnauthorizedException);
  });

  it("rejects refresh when user account no longer exists", async () => {
    const { token: validRefresh } = await signRefreshToken("deleted-user");
    const { service } = setupService({ userRecord: null, activeRefreshToken: "1" });

    await expect(service.refresh({ refreshToken: validRefresh })).rejects.toThrow(UnauthorizedException);
  });

  it("revokes valid refresh token on logout and stays idempotent for invalid tokens", async () => {
    const { token: validRefresh, jti } = await signRefreshToken("user-1");
    const { service, mocks } = setupService();

    await expect(service.logout({ refreshToken: validRefresh })).resolves.toEqual({ ok: true });
    expect(mocks.deleteKey).toHaveBeenCalledWith(`refresh:user-1:${jti}`);

    mocks.deleteKey.mockClear();
    await expect(service.logout({ refreshToken: "expired.or.invalid" })).resolves.toEqual({ ok: true });
    expect(mocks.deleteKey).not.toHaveBeenCalled();
  });
});
