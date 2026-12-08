import { Module } from "@nestjs/common";

import { AgentsModule } from "./agents/agents.module.js";
import { AnalyticsModule } from "./analytics/analytics.module.js";
import { AuditModule } from "./audit/audit.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { HealthController } from "./health/health.controller.js";
import { LlmModule } from "./llm/llm.module.js";
import { PrismaModule } from "./prisma/prisma.module.js";
import { RedisModule } from "./redis/redis.module.js";

@Module({
  imports: [PrismaModule, RedisModule, AuditModule, AuthModule, AnalyticsModule, LlmModule, AgentsModule],
  controllers: [HealthController],
})
export class AppModule {}
