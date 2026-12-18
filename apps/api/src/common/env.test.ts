import { describe, expect, it } from "vitest";

import { getApiEnv, parseCorsOrigins } from "./env.js";

describe("getApiEnv", () => {
  const validProdEnv: NodeJS.ProcessEnv = {
    NODE_ENV: "production",
    JWT_ACCESS_SECRET: "prod-strong-access-secret-123456",
    JWT_REFRESH_SECRET: "prod-strong-refresh-secret-654321",
  };

  it("prioritizes PORT over API_PORT and falls back to 4000", () => {
    expect(getApiEnv({ PORT: "10000", API_PORT: "4000" }).port).toBe(10000);
    expect(getApiEnv({ PORT: "", API_PORT: "4500" }).port).toBe(4500);
    expect(getApiEnv({}).port).toBe(4000);
  });

  it("enables Swagger by default outside production and disables it by default in production", () => {
    expect(getApiEnv({}).enableSwagger).toBe(true);
    expect(getApiEnv({ ENABLE_SWAGGER: "true" }).enableSwagger).toBe(true);
    expect(getApiEnv({ ENABLE_SWAGGER: "false" }).enableSwagger).toBe(false);
    expect(getApiEnv({ ENABLE_SWAGGER: "FALSE" }).enableSwagger).toBe(false);

    expect(getApiEnv(validProdEnv).enableSwagger).toBe(false);
    expect(getApiEnv({ ...validProdEnv, ENABLE_SWAGGER: "true" }).enableSwagger).toBe(true);
    expect(getApiEnv({ ...validProdEnv, ENABLE_SWAGGER: "false" }).enableSwagger).toBe(false);
  });

  it("fails fast in production when JWT secrets are missing, blank, or dev fallbacks", () => {
    expect(() => getApiEnv({ NODE_ENV: "production" })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() =>
      getApiEnv({
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "   ",
        JWT_REFRESH_SECRET: "prod-refresh",
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);
    expect(() =>
      getApiEnv({
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "change-me-dev-access-secret",
        JWT_REFRESH_SECRET: "prod-refresh",
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);

    expect(() =>
      getApiEnv({
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "prod-access",
      }),
    ).toThrow(/JWT_REFRESH_SECRET/);
    expect(() =>
      getApiEnv({
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "prod-access",
        JWT_REFRESH_SECRET: "change-me-dev-refresh-secret",
      }),
    ).toThrow(/JWT_REFRESH_SECRET/);

    const resolved = getApiEnv(validProdEnv);
    expect(resolved.jwtAccessSecret).toBe("prod-strong-access-secret-123456");
    expect(resolved.jwtRefreshSecret).toBe("prod-strong-refresh-secret-654321");
  });

  it("parses optional numeric env vars with defaults when unset and custom positive integers when set", () => {
    const defaults = getApiEnv({});
    expect(defaults.accessTokenTtlSec).toBe(900);
    expect(defaults.refreshTokenTtlSec).toBe(604_800);
    expect(defaults.llmDailyLimitPerIp).toBe(5);

    const custom = getApiEnv({
      API_PORT: "4100",
      JWT_ACCESS_TTL_SEC: "600",
      JWT_REFRESH_TTL_SEC: "86400",
      LLM_DAILY_LIMIT_PER_IP: "12",
    });
    expect(custom.port).toBe(4100);
    expect(custom.accessTokenTtlSec).toBe(600);
    expect(custom.refreshTokenTtlSec).toBe(86_400);
    expect(custom.llmDailyLimitPerIp).toBe(12);
  });

  it("rejects NaN, non-finite, non-positive, fractional, or out-of-range numeric env vars", () => {
    expect(() => getApiEnv({ API_PORT: "abc" })).toThrow(/API_PORT/);
    expect(() => getApiEnv({ PORT: "0" })).toThrow(/PORT/);
    expect(() => getApiEnv({ PORT: "70000" })).toThrow(/PORT/);
    expect(() => getApiEnv({ JWT_ACCESS_TTL_SEC: "-60" })).toThrow(/JWT_ACCESS_TTL_SEC/);
    expect(() => getApiEnv({ JWT_REFRESH_TTL_SEC: "1.5" })).toThrow(/JWT_REFRESH_TTL_SEC/);
    expect(() => getApiEnv({ LLM_DAILY_LIMIT_PER_IP: "NaN" })).toThrow(/LLM_DAILY_LIMIT_PER_IP/);
    expect(() => getApiEnv({ LLM_DAILY_LIMIT_PER_IP: "Infinity" })).toThrow(/LLM_DAILY_LIMIT_PER_IP/);
    expect(() => getApiEnv({ LLM_DAILY_LIMIT_PER_IP: "0" })).toThrow(/LLM_DAILY_LIMIT_PER_IP/);
    expect(() => getApiEnv({ ...validProdEnv, LLM_DAILY_LIMIT_PER_IP: "not-a-number" })).toThrow(
      /LLM_DAILY_LIMIT_PER_IP/,
    );
  });
});

describe("parseCorsOrigins", () => {
  it("normalizes single origin and comma-separated list", () => {
    expect(parseCorsOrigins("https://finops.vercel.app/")).toBe("https://finops.vercel.app");
    expect(parseCorsOrigins("https://finops.vercel.app/, http://localhost:3000/ ")).toEqual([
      "https://finops.vercel.app",
      "http://localhost:3000",
    ]);
    expect(parseCorsOrigins(" , ")).toBe("http://localhost:3000");
  });
});
