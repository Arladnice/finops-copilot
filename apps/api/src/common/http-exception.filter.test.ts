import { type ArgumentsHost, BadRequestException, HttpException, HttpStatus, Logger } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GlobalHttpExceptionFilter } from "./http-exception.filter.js";

function createHostMock(options?: { requestId?: string; headersSent?: boolean }) {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  const request = {
    method: "GET",
    originalUrl: "/api/workspaces/ws-1/exports",
    headers: options?.requestId ? { "x-request-id": options.requestId } : {},
  };
  const response = {
    headersSent: options?.headersSent ?? false,
    status,
  };

  const host = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;

  return { host, status, json };
}

describe("GlobalHttpExceptionFilter", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it("formats HttpException object payloads, strips stack, and propagates X-Request-Id", () => {
    const filter = new GlobalHttpExceptionFilter();
    const { host, status, json } = createHostMock({ requestId: "req-abc-123" });
    const exception = new BadRequestException({
      message: "Validation failed",
      issues: [{ path: "email", message: "Invalid email" }],
      stack: "should-be-stripped",
    });

    filter.catch(exception, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const payload = json.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      statusCode: HttpStatus.BAD_REQUEST,
      message: "Validation failed",
      issues: [{ path: "email", message: "Invalid email" }],
      requestId: "req-abc-123",
    });
    expect(payload.stack).toBeUndefined();
    expect(typeof payload.timestamp).toBe("string");
  });

  it("formats string HttpException responses and omits requestId when header is missing", () => {
    const filter = new GlobalHttpExceptionFilter();
    const { host, status, json } = createHostMock();

    filter.catch(new HttpException("Forbidden action", HttpStatus.FORBIDDEN), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.FORBIDDEN);
    const payload = json.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      statusCode: HttpStatus.FORBIDDEN,
      message: "Forbidden action",
    });
    expect("requestId" in payload).toBe(false);
  });

  it("masks unknown Error details in production and never leaks stack trace", () => {
    process.env.NODE_ENV = "production";
    const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const filter = new GlobalHttpExceptionFilter();
    const { host, status, json } = createHostMock({ requestId: "req-500" });

    filter.catch(new Error("sensitive postgres connection string leaked"), host);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const payload = json.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: "Internal Server Error",
      message: "Internal server error",
      requestId: "req-500",
    });
    expect(payload.stack).toBeUndefined();
  });

  it("masks 5xx HttpException payloads in production", () => {
    process.env.NODE_ENV = "production";
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const filter = new GlobalHttpExceptionFilter();
    const { host, status, json } = createHostMock({ requestId: "req-503" });

    filter.catch(new HttpException({ message: "internal detail" }, HttpStatus.INTERNAL_SERVER_ERROR), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        error: "Internal Server Error",
        message: "Internal server error",
        requestId: "req-503",
      }),
    );
  });

  it("skips writing response when headers were already sent", () => {
    const filter = new GlobalHttpExceptionFilter();
    const { host, status, json } = createHostMock({ headersSent: true });

    filter.catch(new BadRequestException("late error"), host);

    expect(status).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
  });
});
