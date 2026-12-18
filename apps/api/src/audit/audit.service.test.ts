import { Logger } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuditService } from "./audit.service.js";
import { type PrismaService } from "../prisma/prisma.service.js";

describe("AuditService", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("records audit events via Prisma with nullable userId default", async () => {
    const create = vi.fn().mockResolvedValue({ id: "audit-1" });
    const prisma = { auditLog: { create } } as unknown as PrismaService;
    const service = new AuditService(prisma);

    await service.record({
      workspaceId: "ws-1",
      action: "export.created",
      metaJson: { jobId: "job-1" },
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        workspaceId: "ws-1",
        userId: null,
        action: "export.created",
        metaJson: { jobId: "job-1" },
      },
    });
  });

  it("swallows Prisma failures fault-tolerantly and logs a warning", async () => {
    const warnSpy = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const create = vi.fn().mockRejectedValue(new Error("DB write timeout"));
    const prisma = { auditLog: { create } } as unknown as PrismaService;
    const service = new AuditService(prisma);

    await expect(
      service.record({
        workspaceId: "ws-1",
        userId: "user-1",
        action: "auth.login",
      }),
    ).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("lists paginated audit logs with userEmail mapping and totalPages", async () => {
    const createdAt = new Date("2026-12-18T10:00:00.000Z");
    const rows = [
      {
        id: "log-1",
        workspaceId: "ws-1",
        userId: "user-1",
        user: { email: "owner@finops.dev" },
        action: "auth.login",
        metaJson: { email: "owner@finops.dev" },
        createdAt,
      },
      {
        id: "log-2",
        workspaceId: "ws-1",
        userId: null,
        user: null,
        action: "system.seed",
        metaJson: null,
        createdAt,
      },
    ];

    const findMany = vi.fn().mockReturnValue("findManyQuery");
    const count = vi.fn().mockReturnValue("countQuery");
    const $transaction = vi.fn().mockResolvedValue([rows, 45]);
    const prisma = {
      auditLog: { findMany, count },
      $transaction,
    } as unknown as PrismaService;
    const service = new AuditService(prisma);

    const result = await service.listAuditLogs("ws-1", {
      page: 2,
      pageSize: 20,
      sortDir: "desc",
    });

    expect(findMany).toHaveBeenCalledWith({
      where: { workspaceId: "ws-1" },
      include: { user: { select: { email: true } } },
      orderBy: { createdAt: "desc" },
      skip: 20,
      take: 20,
    });
    expect(count).toHaveBeenCalledWith({ where: { workspaceId: "ws-1" } });
    expect($transaction).toHaveBeenCalledWith(["findManyQuery", "countQuery"]);
    expect(result).toEqual({
      items: [
        {
          id: "log-1",
          workspaceId: "ws-1",
          userId: "user-1",
          userEmail: "owner@finops.dev",
          action: "auth.login",
          metaJson: { email: "owner@finops.dev" },
          createdAt: "2026-12-18T10:00:00.000Z",
        },
        {
          id: "log-2",
          workspaceId: "ws-1",
          userId: null,
          userEmail: null,
          action: "system.seed",
          metaJson: null,
          createdAt: "2026-12-18T10:00:00.000Z",
        },
      ],
      total: 45,
      page: 2,
      pageSize: 20,
      totalPages: 3,
    });
  });
});
