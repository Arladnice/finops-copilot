import { ForbiddenException, NotFoundException, type ExecutionContext } from "@nestjs/common";
import { type Reflector } from "@nestjs/core";
import { describe, expect, it, vi } from "vitest";

import { type AuthenticatedRequest } from "./auth.types.js";
import { RolesGuard } from "./roles.guard.js";
import { type PrismaService } from "../prisma/prisma.service.js";

function createContext(request: Partial<AuthenticatedRequest>): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe("RolesGuard (IDOR protection)", () => {
  const userA = {
    id: "user-a",
    email: "a@finops.dev",
    fullName: "User A",
    memberships: [
      {
        workspaceId: "ws-a",
        workspaceName: "Workspace A",
        workspaceSlug: "ws-a",
        role: "OWNER" as const,
        dailyAiQuota: 20,
      },
    ],
  };

  function setupGuard(runWorkspaceId: string | null) {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(["OWNER", "ANALYST", "VIEWER"]),
    } as unknown as Reflector;

    const prisma = {
      agentRun: {
        findUnique: vi.fn().mockResolvedValue(runWorkspaceId ? { workspaceId: runWorkspaceId } : null),
      },
    } as unknown as PrismaService;

    return { guard: new RolesGuard(reflector, prisma), prisma };
  }

  it("blocks cross-tenant IDOR when x-workspace-id header spoofs another workspace for :runId", async () => {
    const { guard } = setupGuard("ws-b");
    const request: Partial<AuthenticatedRequest> = {
      user: userA,
      params: { runId: "run-in-b" },
      headers: { "x-workspace-id": "ws-a" },
    };

    await expect(guard.canActivate(createContext(request))).rejects.toThrow(ForbiddenException);
  });

  it("blocks access when :runId belongs to a workspace the user is not a member of", async () => {
    const { guard } = setupGuard("ws-b");
    const request: Partial<AuthenticatedRequest> = {
      user: userA,
      params: { runId: "run-in-b" },
      headers: {},
    };

    await expect(guard.canActivate(createContext(request))).rejects.toThrow(ForbiddenException);
  });

  it("blocks access when :workspaceId param does not match run.workspaceId", async () => {
    const { guard } = setupGuard("ws-b");
    const request: Partial<AuthenticatedRequest> = {
      user: userA,
      params: { workspaceId: "ws-a", runId: "run-in-b" },
      headers: {},
    };

    await expect(guard.canActivate(createContext(request))).rejects.toThrow(ForbiddenException);
  });

  it("throws NotFoundException when :runId does not exist", async () => {
    const { guard } = setupGuard(null);
    const request: Partial<AuthenticatedRequest> = {
      user: userA,
      params: { runId: "missing-run" },
      headers: { "x-workspace-id": "ws-a" },
    };

    await expect(guard.canActivate(createContext(request))).rejects.toThrow(NotFoundException);
  });

  it("allows access and attaches verified workspaceMembership when run belongs to user workspace", async () => {
    const { guard } = setupGuard("ws-a");
    const request: Partial<AuthenticatedRequest> = {
      user: userA,
      params: { runId: "run-in-a" },
      headers: { "x-workspace-id": "ws-a" },
    };

    const allowed = await guard.canActivate(createContext(request));
    expect(allowed).toBe(true);
    expect(request.workspaceMembership?.workspaceId).toBe("ws-a");
  });
});
