import { existsSync } from "node:fs";
import { resolve } from "node:path";

import dotenv from "dotenv";

let envLoaded = false;

export function loadMonorepoEnv(): void {
  if (envLoaded) {
    return;
  }
  envLoaded = true;

  const candidates = [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      dotenv.config({ path: candidate });
    }
  }
}

export interface ApiEnvConfig {
  port: number;
  corsOrigin: string;
  databaseUrl: string;
  redisUrl: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  accessTokenTtlSec: number;
  refreshTokenTtlSec: number;
  llmDailyLimitPerIp: number;
  enableSwagger: boolean;
}

export function parseCorsOrigins(raw: string): string | string[] {
  const origins = raw
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter((item) => item.length > 0);

  if (origins.length === 0) {
    return "http://localhost:3000";
  }

  return origins.length === 1 ? origins[0]! : origins;
}

export function getApiEnv(env: NodeJS.ProcessEnv = process.env): ApiEnvConfig {
  const rawPort = env.PORT || env.API_PORT || "4000";
  return {
    port: Number(rawPort),
    corsOrigin: env.CORS_ORIGIN ?? "http://localhost:3000",
    databaseUrl: env.DATABASE_URL ?? "postgresql://finops:finops_dev@localhost:5432/finops_copilot?schema=public",
    redisUrl: env.REDIS_URL ?? "redis://localhost:6379",
    jwtAccessSecret: env.JWT_ACCESS_SECRET ?? "change-me-dev-access-secret",
    jwtRefreshSecret: env.JWT_REFRESH_SECRET ?? "change-me-dev-refresh-secret",
    accessTokenTtlSec: 15 * 60,
    refreshTokenTtlSec: 7 * 24 * 60 * 60,
    llmDailyLimitPerIp: Number(env.LLM_DAILY_LIMIT_PER_IP ?? 5),
    enableSwagger: env.ENABLE_SWAGGER?.trim().toLowerCase() !== "false",
  };
}
