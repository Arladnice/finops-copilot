import "reflect-metadata";

import { randomUUID } from "node:crypto";

import { NestFactory } from "@nestjs/core";
import { type NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { type NextFunction, type Request, type Response } from "express";

import { AppModule } from "./app.module.js";
import { getApiEnv, loadMonorepoEnv, parseCorsOrigins } from "./common/env.js";
import { GlobalHttpExceptionFilter } from "./common/http-exception.filter.js";
import { createSecurityHeadersMiddleware } from "./common/security-headers.js";

loadMonorepoEnv();

async function bootstrap() {
  const env = getApiEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.disable("x-powered-by");
  app.getHttpAdapter().getInstance().set("trust proxy", 1);

  app.use(createSecurityHeadersMiddleware());

  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header("x-request-id")?.trim();
    const requestId = incoming && incoming.length <= 128 ? incoming : randomUUID();
    req.headers["x-request-id"] = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
  });

  app.useGlobalFilters(new GlobalHttpExceptionFilter());

  app.setGlobalPrefix("api");
  app.enableCors({
    origin: parseCorsOrigins(env.corsOrigin),
    credentials: true,
    exposedHeaders: ["X-Request-Id"],
  });

  if (env.enableSwagger) {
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
  }

  app.enableShutdownHooks();

  await app.listen(env.port, "0.0.0.0");
  console.info(`[api] FinOps Copilot API listening on http://localhost:${env.port}/api`);
  if (env.enableSwagger) {
    console.info(`[api] OpenAPI Swagger UI available at http://localhost:${env.port}/api/docs`);
  }
}

void bootstrap();
