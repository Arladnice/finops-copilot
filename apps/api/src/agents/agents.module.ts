import { Module } from "@nestjs/common";

import { AgentsToolsService } from "./agents-tools.service.js";
import { RunStreamController, WorkspaceAgentsController } from "./agents.controller.js";
import { AgentsService } from "./agents.service.js";
import { AnalyticsModule } from "../analytics/analytics.module.js";
import { LlmModule } from "../llm/llm.module.js";

@Module({
  imports: [AnalyticsModule, LlmModule],
  controllers: [WorkspaceAgentsController, RunStreamController],
  providers: [AgentsService, AgentsToolsService],
  exports: [AgentsService],
})
export class AgentsModule {}
