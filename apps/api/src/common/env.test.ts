import { describe, expect, it } from "vitest";

import { getApiEnv, parseCorsOrigins } from "./env.js";

describe("getApiEnv", () => {
  it("prioritizes PORT over API_PORT and falls back to 4000", () => {
    expect(getApiEnv({ PORT: "10000", API_PORT: "4000" }).port).toBe(10000);
    expect(getApiEnv({ PORT: "", API_PORT: "4500" }).port).toBe(4500);
    expect(getApiEnv({}).port).toBe(4000);
  });

  it("enables Swagger by default and disables it only when ENABLE_SWAGGER=false", () => {
    expect(getApiEnv({}).enableSwagger).toBe(true);
    expect(getApiEnv({ ENABLE_SWAGGER: "true" }).enableSwagger).toBe(true);
    expect(getApiEnv({ ENABLE_SWAGGER: "false" }).enableSwagger).toBe(false);
    expect(getApiEnv({ ENABLE_SWAGGER: "FALSE" }).enableSwagger).toBe(false);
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
