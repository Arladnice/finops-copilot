import { type Request, type Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BASELINE_SECURITY_HEADERS, HSTS_HEADER_VALUE, createSecurityHeadersMiddleware } from "./security-headers.js";

function createMockResponse() {
  const headers = new Map<string, string>();
  const setHeader = vi.fn((name: string, value: string) => {
    headers.set(name, value);
    return res;
  });
  const res = { setHeader } as unknown as Response;
  return { res, headers, setHeader };
}

describe("createSecurityHeadersMiddleware", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it("sets baseline security headers without HSTS outside production", () => {
    const middleware = createSecurityHeadersMiddleware({ isProduction: false });
    const { res, headers } = createMockResponse();
    const next = vi.fn();

    middleware({} as Request, res, next);

    for (const [header, value] of Object.entries(BASELINE_SECURITY_HEADERS)) {
      expect(headers.get(header)).toBe(value);
    }
    expect(headers.has("Strict-Transport-Security")).toBe(false);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("includes Strict-Transport-Security in production mode", () => {
    const middleware = createSecurityHeadersMiddleware({ isProduction: true });
    const { res, headers } = createMockResponse();
    const next = vi.fn();

    middleware({} as Request, res, next);

    for (const [header, value] of Object.entries(BASELINE_SECURITY_HEADERS)) {
      expect(headers.get(header)).toBe(value);
    }
    expect(headers.get("Strict-Transport-Security")).toBe(HSTS_HEADER_VALUE);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("derives production mode from NODE_ENV when option is omitted", () => {
    process.env.NODE_ENV = "production";
    const prodMiddleware = createSecurityHeadersMiddleware();
    const prodResult = createMockResponse();
    prodMiddleware({} as Request, prodResult.res, vi.fn());
    expect(prodResult.headers.get("Strict-Transport-Security")).toBe(HSTS_HEADER_VALUE);

    process.env.NODE_ENV = "development";
    const devMiddleware = createSecurityHeadersMiddleware();
    const devResult = createMockResponse();
    devMiddleware({} as Request, devResult.res, vi.fn());
    expect(devResult.headers.has("Strict-Transport-Security")).toBe(false);
  });
});
