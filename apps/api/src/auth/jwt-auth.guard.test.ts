import { UnauthorizedException, type ExecutionContext } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { type AuthenticatedRequest } from "./auth.types.js";
import { JwtAuthGuard } from "./jwt-auth.guard.js";
import { signAccessToken } from "./jwt.util.js";
import { type PrismaService } from "../prisma/prisma.service.js";

function createContext(request: Partial<AuthenticatedRequest>): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

function createPrismaMock(userRecord: unknown) {
  return {
    user: {
      findUnique: vi.fn().mockResolvedValue(userRecord),
    },
  } as unknown as PrismaService;
}

describe("JwtAuthGuard", () => {
  const sampleUser = {
    id: "user-1",
    email: "owner@finops.dev",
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

  it("authenticates a valid Authorization Bearer token and attaches request.user", async () => {
    const token = await signAccessToken("user-1", "owner@finops.dev");
    const prisma = createPrismaMock(sampleUser);
    const guard = new JwtAuthGuard(prisma);
    const request: Partial<AuthenticatedRequest> = {
      headers: { authorization: `Bearer ${token}` },
      query: {},
    };

    const allowed = await guard.canActivate(createContext(request));

    expect(allowed).toBe(true);
    expect(request.user).toEqual({
      id: "user-1",
      email: "owner@finops.dev",
      fullName: "Owner User",
      memberships: [
        {
          workspaceId: "ws-1",
          workspaceName: "Acme SaaS",
          workspaceSlug: "acme",
          role: "OWNER",
          dailyAiQuota: 20,
        },
      ],
    });
  });

  it("rejects access_token query parameter when Authorization header is absent", async () => {
    const token = await signAccessToken("user-1", "owner@finops.dev");
    const prisma = createPrismaMock(sampleUser);
    const guard = new JwtAuthGuard(prisma);
    const request: Partial<AuthenticatedRequest> = {
      headers: {},
      query: { access_token: token },
    };

    await expect(guard.canActivate(createContext(request))).rejects.toThrow(UnauthorizedException);
  });

  it("rejects missing, blank, or non-Bearer Authorization headers", async () => {
    const guard = new JwtAuthGuard(createPrismaMock(sampleUser));

    await expect(guard.canActivate(createContext({ headers: {}, query: {} }))).rejects.toThrow(UnauthorizedException);
    await expect(
      guard.canActivate(createContext({ headers: { authorization: "Bearer   " }, query: {} })),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      guard.canActivate(createContext({ headers: { authorization: "Basic dXNlcjpwYXNz" }, query: {} })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("rejects tampered JWT tokens", async () => {
    const guard = new JwtAuthGuard(createPrismaMock(sampleUser));
    const request: Partial<AuthenticatedRequest> = {
      headers: { authorization: "Bearer invalid.jwt.token" },
      query: {},
    };

    await expect(guard.canActivate(createContext(request))).rejects.toThrow(UnauthorizedException);
  });

  it("rejects when the authenticated user no longer exists", async () => {
    const token = await signAccessToken("deleted-user", "deleted@finops.dev");
    const guard = new JwtAuthGuard(createPrismaMock(null));
    const request: Partial<AuthenticatedRequest> = {
      headers: { authorization: `Bearer ${token}` },
      query: {},
    };

    await expect(guard.canActivate(createContext(request))).rejects.toThrow(UnauthorizedException);
  });
});
