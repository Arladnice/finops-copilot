import { type HealthStatusResponse } from "@finops/shared";
import { Controller, Get, HttpStatus, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type Response } from "express";

import { LlmService } from "../llm/llm.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { RedisService } from "../redis/redis.service.js";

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
    let database: "ok" | "down" = "down";
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      database = "ok";
    } catch {
      database = "down";
    }

    const redisOk = await this.redis.ping();
    const llmConfig = this.llmService.getConfig();
    const status: HealthStatusResponse["status"] = database === "ok" && redisOk ? "ok" : "degraded";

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
        redis: redisOk ? "ok" : "down",
      },
      timestamp: new Date().toISOString(),
    };
  }
}
