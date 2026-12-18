import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthTokensResponse } from "@finops/shared";

import { ApiError } from "./http-client";
import { streamSseEvents } from "./sse-client";
import { writeStoredSession } from "../lib/session-storage";

function createStreamResponse(chunks: Uint8Array[], status = 200): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function createSession(accessToken: string, refreshToken: string): AuthTokensResponse {
  return {
    accessToken,
    refreshToken,
    expiresInSec: 900,
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      email: "owner@acme.io",
      fullName: "Acme Owner",
      memberships: [
        {
          workspaceId: "22222222-2222-4222-8222-222222222222",
          workspaceName: "Acme SaaS Corp",
          workspaceSlug: "acme-saas",
          role: "OWNER",
          dailyAiQuota: 50,
        },
      ],
    },
  };
}

describe("streamSseEvents", () => {
  const encoder = new TextEncoder();

  beforeEach(() => {
    window.localStorage.clear();
    writeStoredSession(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
    writeStoredSession(null);
  });

  it("parses chunked frames, CRLF delimiters, ignores heartbeats, and flushes trailing EOF buffer", async () => {
    // Include a multi-byte UTF-8 Cyrillic payload split across chunks and a final frame without trailing \n\n
    const fullTrailing = encoder.encode('data: {"type":"done","text":"Готово"}');
    const splitPoint = fullTrailing.length - 3;

    const chunks = [
      encoder.encode(": keepalive comment\r\n\r\n"),
      encoder.encode("event: heartbeat\ndata: \n\n"),
      encoder.encode('data: {"type":"delta","text":"При'),
      encoder.encode('вет"}\r\n\r\n'),
      fullTrailing.slice(0, splitPoint),
      fullTrailing.slice(splitPoint),
    ];

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(createStreamResponse(chunks)));

    const received: Array<{ type: string; text: string }> = [];
    const controller = new AbortController();

    await streamSseEvents<{ type: string; text: string }>({
      path: "/runs/run-1/stream",
      signal: controller.signal,
      parseEvent: (raw) => {
        if (typeof raw === "object" && raw !== null && "type" in raw && "text" in raw) {
          return raw as { type: string; text: string };
        }
        return null;
      },
      onEvent: (event) => {
        received.push(event);
      },
    });

    expect(received).toEqual([
      { type: "delta", text: "Привет" },
      { type: "done", text: "Готово" },
    ]);
  });

  it("refreshes access token once on 401 and reconnects SSE stream", async () => {
    writeStoredSession(createSession("expired-token", "refresh-1-long-value"));
    const refreshed = createSession("fresh-token", "refresh-2-long-value");

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.endsWith("/auth/refresh")) {
        return Promise.resolve(
          new Response(JSON.stringify(refreshed), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (headers.Authorization === "Bearer expired-token") {
        return Promise.resolve(new Response("Unauthorized", { status: 401 }));
      }
      if (headers.Authorization === "Bearer fresh-token") {
        return Promise.resolve(createStreamResponse([encoder.encode('data: {"ok":true}\n\n')]));
      }
      return Promise.resolve(new Response("Forbidden", { status: 403 }));
    });

    vi.stubGlobal("fetch", fetchMock);

    const events: Array<{ ok: boolean }> = [];
    await streamSseEvents<{ ok: boolean }>({
      path: "/runs/run-2/stream",
      signal: new AbortController().signal,
      parseEvent: (raw) => raw as { ok: boolean },
      onEvent: (event) => events.push(event),
    });

    expect(events).toEqual([{ ok: true }]);
  });

  it("throws ApiError when SSE endpoint returns a non-OK response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Server error", { status: 503 })));

    await expect(
      streamSseEvents({
        path: "/runs/run-3/stream",
        signal: new AbortController().signal,
        parseEvent: () => null,
        onEvent: () => undefined,
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});
