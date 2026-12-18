import { type HealthStatusResponse } from "@finops/shared";
import { Controller, Get, HttpStatus, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type Response } from "express";

import { LlmService } from "../llm/llm.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { RedisService } from "../redis/redis.service.js";

export const HEALTH_PROBE_TIMEOUT_MS = 2_500;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} health probe timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly llmService: LlmService,
  ) {}

  @Get()
  @ApiOperation({ summary: "Check API, PostgreSQL, Redis, and active LLM mode health" })
  async getHealth(@Res({ passthrough: true }) res: Response): Promise<HealthStatusResponse> {
    const [database, redis] = await Promise.all([this.checkDatabase(), this.checkRedis()]);
    const llmConfig = this.llmService.getConfig();
    const status: HealthStatusResponse["status"] = database === "ok" && redis === "ok" ? "ok" : "degraded";

    if (status === "degraded") {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return {
      status,
      service: "finops-copilot-api",
      llmMode: llmConfig.mode,
      llmModel: llmConfig.model,
      dependencies: {
        postgres: database,
        redis,
      },
      timestamp: new Date().toISOString(),
    };
  }

  private async checkDatabase(): Promise<"ok" | "down"> {
    try {
      await withTimeout(this.prisma.$queryRaw`SELECT 1`, HEALTH_PROBE_TIMEOUT_MS, "PostgreSQL");
      return "ok";
    } catch {
      return "down";
    }
  }

  private async checkRedis(): Promise<"ok" | "down"> {
    try {
      const redisOk = await withTimeout(this.redis.ping(), HEALTH_PROBE_TIMEOUT_MS, "Redis");
      return redisOk ? "ok" : "down";
    } catch {
      return "down";
    }
  }
}
