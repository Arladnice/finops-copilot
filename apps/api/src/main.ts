import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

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

  const swaggerConfig = new DocumentBuilder()
    .setTitle("FinOps Copilot API")
    .setDescription(
      "B2B SaaS revenue analytics, anomaly detection, BullMQ async exports, RBAC, and SSE AI Agent orchestrator.",
    )
    .setVersion("0.1.0")
    .addBearerAuth()
    .build();

  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup("api/docs", app, swaggerDocument);

  await app.listen(env.port);
  console.info(`[api] FinOps Copilot API listening on http://localhost:${env.port}/api`);
  console.info(`[api] OpenAPI Swagger UI available at http://localhost:${env.port}/api/docs`);
}

void bootstrap();
