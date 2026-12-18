import { existsSync } from "node:fs";
import { resolve } from "node:path";

import dotenv from "dotenv";

let envLoaded = false;

const DEV_JWT_ACCESS_SECRET = "change-me-dev-access-secret";
const DEV_JWT_REFRESH_SECRET = "change-me-dev-refresh-secret";
const DEFAULT_PORT = 4000;
const MAX_PORT = 65_535;
const DEFAULT_ACCESS_TOKEN_TTL_SEC = 15 * 60;
const DEFAULT_REFRESH_TOKEN_TTL_SEC = 7 * 24 * 60 * 60;
const DEFAULT_LLM_DAILY_LIMIT_PER_IP = 5;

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

function parsePositiveIntEnv(rawValue: string | undefined, envName: string, fallback: number, max?: number): number {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return fallback;
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0 || (max !== undefined && parsed > max)) {
    const rangeHint = max !== undefined ? `a positive integer <= ${max}` : "a positive integer";
    throw new Error(`Invalid ${envName}="${rawValue}": expected ${rangeHint}`);
  }

  return parsed;
}

function resolveJwtSecret(
  env: NodeJS.ProcessEnv,
  envName: "JWT_ACCESS_SECRET" | "JWT_REFRESH_SECRET",
  devFallback: string,
  isProduction: boolean,
): string {
  const raw = env[envName]?.trim();

  if (isProduction) {
    if (!raw || raw === devFallback) {
      throw new Error(`${envName} must be set to a non-default secret when NODE_ENV=production`);
    }
    return raw;
  }

  return raw && raw.length > 0 ? raw : devFallback;
}

function resolveEnableSwagger(rawValue: string | undefined, isProduction: boolean): boolean {
  const normalized = rawValue?.trim().toLowerCase();
  if (!normalized) {
    return !isProduction;
  }
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }
  return !isProduction;
}

export function getApiEnv(env: NodeJS.ProcessEnv = process.env): ApiEnvConfig {
  const isProduction = env.NODE_ENV?.trim().toLowerCase() === "production";
  const hasPort = Boolean(env.PORT?.trim());
  const port = parsePositiveIntEnv(
    hasPort ? env.PORT : env.API_PORT,
    hasPort ? "PORT" : "API_PORT",
    DEFAULT_PORT,
    MAX_PORT,
  );

  return {
    port,
    corsOrigin: env.CORS_ORIGIN ?? "http://localhost:3000",
    databaseUrl: env.DATABASE_URL ?? "postgresql://finops:finops_dev@localhost:5432/finops_copilot?schema=public",
    redisUrl: env.REDIS_URL ?? "redis://localhost:6379",
    jwtAccessSecret: resolveJwtSecret(env, "JWT_ACCESS_SECRET", DEV_JWT_ACCESS_SECRET, isProduction),
    jwtRefreshSecret: resolveJwtSecret(env, "JWT_REFRESH_SECRET", DEV_JWT_REFRESH_SECRET, isProduction),
    accessTokenTtlSec: parsePositiveIntEnv(env.JWT_ACCESS_TTL_SEC, "JWT_ACCESS_TTL_SEC", DEFAULT_ACCESS_TOKEN_TTL_SEC),
    refreshTokenTtlSec: parsePositiveIntEnv(
      env.JWT_REFRESH_TTL_SEC,
      "JWT_REFRESH_TTL_SEC",
      DEFAULT_REFRESH_TOKEN_TTL_SEC,
    ),
    llmDailyLimitPerIp: parsePositiveIntEnv(
      env.LLM_DAILY_LIMIT_PER_IP,
      "LLM_DAILY_LIMIT_PER_IP",
      DEFAULT_LLM_DAILY_LIMIT_PER_IP,
    ),
    enableSwagger: resolveEnableSwagger(env.ENABLE_SWAGGER, isProduction),
  };
}
