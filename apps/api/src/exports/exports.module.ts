import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";

import { EXPORTS_QUEUE_NAME } from "./exports.constants.js";
import { ExportsController } from "./exports.controller.js";
import { ExportsProcessor } from "./exports.processor.js";
import { ExportsService } from "./exports.service.js";
import { AnalyticsModule } from "../analytics/analytics.module.js";

@Module({
  imports: [BullModule.registerQueue({ name: EXPORTS_QUEUE_NAME }), AnalyticsModule],
  controllers: [ExportsController],
  providers: [ExportsService, ExportsProcessor],
  exports: [ExportsService],
})
export class ExportsModule {}
