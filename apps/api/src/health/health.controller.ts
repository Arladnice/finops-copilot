import { Controller, Get } from "@nestjs/common";

import { LlmService } from "../llm/llm.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { RedisService } from "../redis/redis.service.js";

@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly llmService: LlmService,
  ) {}

  @Get()
  async getHealth() {
    let database = "down";
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      database = "ok";
    } catch {
      database = "down";
    }

    const redisOk = await this.redis.ping();

    return {
      status: database === "ok" && redisOk ? "ok" : "degraded",
      service: "finops-copilot-api",
      llmMode: this.llmService.getConfig().mode,
      dependencies: {
        postgres: database,
        redis: redisOk ? "ok" : "down",
      },
      timestamp: new Date().toISOString(),
    };
  }
}
