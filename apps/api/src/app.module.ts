import { Module } from "@nestjs/common";

import { HealthController } from "./health/health.controller.js";
import { LlmService } from "./llm/llm.service.js";

@Module({
  controllers: [HealthController],
  providers: [LlmService],
})
export class AppModule {}
