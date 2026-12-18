import { HttpStatus } from "@nestjs/common";
import { type Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HEALTH_PROBE_TIMEOUT_MS, HealthController } from "./health.controller.js";
import { type LlmService } from "../llm/llm.service.js";
import { type PrismaService } from "../prisma/prisma.service.js";
import { type RedisService } from "../redis/redis.service.js";

function createMockResponse() {
  const status = vi.fn().mockReturnThis();
  const res = { status } as unknown as Response;
  return { res, status };
}

function createLlmServiceMock(): LlmService {
  return {
    getConfig: vi.fn().mockReturnValue({
      mode: "demo",
      model: "demo-simulator",
    }),
  } as unknown as LlmService;
}

describe("HealthController", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns ok status without 503 when PostgreSQL and Redis respond within timeout", async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
    } as unknown as PrismaService;
    const redis = {
      ping: vi.fn().mockResolvedValue(true),
    } as unknown as RedisService;
    const controller = new HealthController(prisma, redis, createLlmServiceMock());
    const { res, status } = createMockResponse();

    const result = await controller.getHealth(res);

    expect(result.status).toBe("ok");
    expect(result.dependencies).toEqual({ postgres: "ok", redis: "ok" });
    expect(status).not.toHaveBeenCalled();
  });

  it("fails fast with 503 degraded JSON and clears timers when PostgreSQL probe hangs", async () => {
    vi.useFakeTimers();

    const prisma = {
      $queryRaw: vi.fn().mockReturnValue(new Promise(() => undefined)),
    } as unknown as PrismaService;
    const redis = {
      ping: vi.fn().mockResolvedValue(true),
    } as unknown as RedisService;
    const controller = new HealthController(prisma, redis, createLlmServiceMock());
    const { res, status } = createMockResponse();

    const healthPromise = controller.getHealth(res);
    await vi.advanceTimersByTimeAsync(HEALTH_PROBE_TIMEOUT_MS);
    const result = await healthPromise;

    expect(result.status).toBe("degraded");
    expect(result.dependencies).toEqual({ postgres: "down", redis: "ok" });
    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fails fast with 503 degraded JSON and clears timers when Redis probe hangs", async () => {
    vi.useFakeTimers();

    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
    } as unknown as PrismaService;
    const redis = {
      ping: vi.fn().mockReturnValue(new Promise(() => undefined)),
    } as unknown as RedisService;
    const controller = new HealthController(prisma, redis, createLlmServiceMock());
    const { res, status } = createMockResponse();

    const healthPromise = controller.getHealth(res);
    await vi.advanceTimersByTimeAsync(HEALTH_PROBE_TIMEOUT_MS);
    const result = await healthPromise;

    expect(result.status).toBe("degraded");
    expect(result.dependencies).toEqual({ postgres: "ok", redis: "down" });
    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("returns 503 degraded JSON when Redis ping throws or returns false", async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
    } as unknown as PrismaService;
    const redis = {
      ping: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")),
    } as unknown as RedisService;
    const controller = new HealthController(prisma, redis, createLlmServiceMock());
    const { res, status } = createMockResponse();

    const result = await controller.getHealth(res);

    expect(result.status).toBe("degraded");
    expect(result.dependencies).toEqual({ postgres: "ok", redis: "down" });
    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
  });
});
