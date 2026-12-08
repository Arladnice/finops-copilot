import { ForbiddenException, type ExecutionContext } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { signAccessToken, signRefreshToken, verifyAccessToken, verifyRefreshToken } from "./jwt.util.js";
import { hashPassword, verifyPassword } from "./password.util.js";
import { RolesGuard } from "./roles.guard.js";
import { type PrismaService } from "../prisma/prisma.service.js";

import type { Reflector } from "@nestjs/core";

function createMockContext(params: {
  workspaceId?: string;
  role?: "OWNER" | "ANALYST" | "VIEWER";
  requiredRoles?: Array<"OWNER" | "ANALYST" | "VIEWER">;
}) {
  const targetWsId = params.workspaceId ?? "11111111-1111-4111-8111-111111111111";
  const req = {
    params: { workspaceId: targetWsId },
    headers: {},
    user: {
      id: "user-1",
      email: "user@finops.dev",
      fullName: "Test User",
      memberships: params.role
        ? [
            {
              workspaceId: "11111111-1111-4111-8111-111111111111",
              workspaceName: "Acme",
              workspaceSlug: "acme",
              role: params.role,
              dailyAiQuota: 50,
            },
          ]
        : [],
    },
  };

  const reflector = {
    getAllAndOverride: () => params.requiredRoles,
  } as unknown as Reflector;

  const prisma = {} as PrismaService;

  const ctx = {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;

  return { guard: new RolesGuard(reflector, prisma), ctx };
}

describe("auth utilities and RBAC guard", () => {
  it("hashes and verifies passwords with scrypt", async () => {
    const hash = await hashPassword("FinopsDemo123!");
    expect(hash).toContain(":");
    await expect(verifyPassword("FinopsDemo123!", hash)).resolves.toBe(true);
    await expect(verifyPassword("wrong-password", hash)).resolves.toBe(false);
  });

  it("signs and verifies access and refresh JWTs", async () => {
    const access = await signAccessToken("user-123", "owner@finops.dev");
    const accessClaims = await verifyAccessToken(access);
    expect(accessClaims.sub).toBe("user-123");
    expect(accessClaims.email).toBe("owner@finops.dev");

    const { token: refresh, jti } = await signRefreshToken("user-123");
    const refreshClaims = await verifyRefreshToken(refresh);
    expect(refreshClaims.sub).toBe("user-123");
    expect(refreshClaims.jti).toBe(jti);

    await expect(verifyAccessToken(refresh)).rejects.toThrow();
  });

  it("enforces workspace roles and blocks VIEWER from analyst mutations", async () => {
    const analystCtx = createMockContext({ role: "ANALYST", requiredRoles: ["OWNER", "ANALYST"] });
    await expect(analystCtx.guard.canActivate(analystCtx.ctx)).resolves.toBe(true);

    const viewerCtx = createMockContext({ role: "VIEWER", requiredRoles: ["OWNER", "ANALYST"] });
    await expect(viewerCtx.guard.canActivate(viewerCtx.ctx)).rejects.toThrow(ForbiddenException);

    const foreignCtx = createMockContext({
      workspaceId: "99999999-9999-4999-8999-999999999999",
      role: "OWNER",
      requiredRoles: ["OWNER"],
    });
    await expect(foreignCtx.guard.canActivate(foreignCtx.ctx)).rejects.toThrow(ForbiddenException);
  });
});
