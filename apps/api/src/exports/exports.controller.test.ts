import "reflect-metadata";

import { type WorkspaceRole } from "@finops/shared";
import { ForbiddenException, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { describe, expect, it } from "vitest";

import { ExportsController } from "./exports.controller.js";
import { type AuthenticatedRequest } from "../auth/auth.types.js";
import { ROLES_METADATA_KEY } from "../auth/decorators.js";
import { RolesGuard } from "../auth/roles.guard.js";
import { type PrismaService } from "../prisma/prisma.service.js";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

type ExportHandlerName = "createExport" | "getExportStatus" | "downloadExport";

const EXPORT_HANDLERS: ExportHandlerName[] = ["createExport", "getExportStatus", "downloadExport"];

function getControllerHandler(handlerName: ExportHandlerName): (...args: unknown[]) => unknown {
  const descriptor = Object.getOwnPropertyDescriptor(ExportsController.prototype, handlerName);
  if (!descriptor || typeof descriptor.value !== "function") {
    throw new Error(`Handler ${handlerName} not found on ExportsController`);
  }
  return descriptor.value as (...args: unknown[]) => unknown;
}

function createExecutionContext(handlerName: ExportHandlerName, role: WorkspaceRole): ExecutionContext {
  const request: Partial<AuthenticatedRequest> = {
    user: {
      id: "user-1",
      email: "user@finops.dev",
      fullName: "Test User",
      memberships: [
        {
          workspaceId: WORKSPACE_ID,
          workspaceName: "Acme Corp",
          workspaceSlug: "acme",
          role,
          dailyAiQuota: 20,
        },
      ],
    },
    params: {
      workspaceId: WORKSPACE_ID,
      jobId: "22222222-2222-4222-8222-222222222222",
    },
    headers: {},
  };

  return {
    getHandler: () => getControllerHandler(handlerName),
    getClass: () => ExportsController,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe("ExportsController RBAC", () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector, {} as PrismaService);

  it.each(EXPORT_HANDLERS)("restricts %s metadata to OWNER and ANALYST only", (handlerName) => {
    const roles = reflector.getAllAndOverride<WorkspaceRole[] | undefined>(ROLES_METADATA_KEY, [
      getControllerHandler(handlerName),
      ExportsController,
    ]);

    expect(roles).toEqual(["OWNER", "ANALYST"]);
    expect(roles).not.toContain("VIEWER");
  });

  it.each(EXPORT_HANDLERS)("forbids VIEWER from calling %s", async (handlerName) => {
    const context = createExecutionContext(handlerName, "VIEWER");
    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it.each(EXPORT_HANDLERS)("allows OWNER and ANALYST to call %s", async (handlerName) => {
    await expect(guard.canActivate(createExecutionContext(handlerName, "OWNER"))).resolves.toBe(true);
    await expect(guard.canActivate(createExecutionContext(handlerName, "ANALYST"))).resolves.toBe(true);
  });
});
