import "reflect-metadata";

import { NestFactory } from "@nestjs/core";

import { AppModule } from "./app.module.js";
import { getApiEnv, loadMonorepoEnv } from "./common/env.js";

loadMonorepoEnv();

async function bootstrap() {
  const env = getApiEnv();
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("api");
  app.enableCors({
    origin: env.corsOrigin,
    credentials: true,
  });

  await app.listen(env.port);
  console.info(`[api] FinOps Copilot API listening on http://localhost:${env.port}/api`);
}

void bootstrap();
