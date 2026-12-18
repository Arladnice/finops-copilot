import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthTokensResponse } from "@finops/shared";

import { apiFetch, forceRefreshAccessToken } from "./http-client";
import { readStoredSessionFresh, SESSION_STORAGE_KEY, writeStoredSession } from "../lib/session-storage";

function createSession(overrides: Partial<AuthTokensResponse> = {}): AuthTokensResponse {
  return {
    accessToken: "access-1",
    refreshToken: "refresh-token-1-long-value",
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
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("http-client cross-tab refresh & single-flight", () => {
  const originalLocksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks");

  beforeEach(() => {
    window.localStorage.clear();
    writeStoredSession(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalLocksDescriptor) {
      Object.defineProperty(navigator, "locks", originalLocksDescriptor);
    } else {
      Reflect.deleteProperty(navigator, "locks");
    }
    vi.restoreAllMocks();
    window.localStorage.clear();
    writeStoredSession(null);
  });

  it("deduplicates concurrent 401 refreshes in-tab via single-flight and retries both requests", async () => {
    const initial = createSession();
    const rotated = createSession({
      accessToken: "access-2",
      refreshToken: "refresh-token-2-long-value",
    });
    writeStoredSession(initial);

    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.endsWith("/auth/refresh")) {
        refreshCalls += 1;
        await Promise.resolve();
        return jsonResponse(rotated, 200);
      }

      if (headers.Authorization === "Bearer access-1") {
        return jsonResponse({ message: "Expired" }, 401);
      }

      if (headers.Authorization === "Bearer access-2") {
        return jsonResponse({ ok: true, url }, 200);
      }

      return jsonResponse({ message: "Unexpected auth" }, 403);
    });

    vi.stubGlobal("fetch", fetchMock);

    const [resA, resB] = await Promise.all([
      apiFetch<{ ok: boolean; url: string }>("/resource-a"),
      apiFetch<{ ok: boolean; url: string }>("/resource-b"),
    ]);

    expect(refreshCalls).toBe(1);
    expect(resA.ok).toBe(true);
    expect(resB.ok).toBe(true);
    expect(readStoredSessionFresh()?.accessToken).toBe("access-2");
  });

  it("uses navigator.locks and adopts a session rotated by another tab without re-sending revoked token", async () => {
    const initial = createSession();
    const rotatedByOtherTab = createSession({
      accessToken: "access-from-tab-a",
      refreshToken: "refresh-from-tab-a-long-value",
    });
    writeStoredSession(initial);

    const lockRequestMock = vi.fn(async (_name: string, callback: () => Promise<unknown>) => {
      // Simulate Tab A rotating localStorage while this tab waited for the cross-tab lock
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(rotatedByOtherTab));
      return callback();
    });

    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: lockRequestMock },
    });

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.endsWith("/auth/refresh")) {
        throw new Error("Should not POST /auth/refresh when another tab already rotated tokens");
      }
      if (headers.Authorization === "Bearer access-1") {
        return Promise.resolve(jsonResponse({ message: "Expired" }, 401));
      }
      if (headers.Authorization === "Bearer access-from-tab-a") {
        return Promise.resolve(jsonResponse({ status: "recovered" }, 200));
      }
      return Promise.resolve(jsonResponse({ message: "Forbidden" }, 403));
    });

    vi.stubGlobal("fetch", fetchMock);

    const result = await apiFetch<{ status: string }>("/analytics/kpi");

    expect(lockRequestMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("recovered");
    expect(readStoredSessionFresh()?.accessToken).toBe("access-from-tab-a");
  });

  it("does not wipe localStorage on refresh 401 if another tab rotated to a newer refreshToken while in-flight", async () => {
    const initial = createSession();
    const rotatedByOtherTab = createSession({
      accessToken: "access-newer",
      refreshToken: "refresh-newer-long-value",
    });
    writeStoredSession(initial);

    // Simulate environment without Web Locks API
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: undefined,
    });

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.endsWith("/auth/refresh")) {
        // Tab A succeeded and wrote rotated tokens while Tab B's refresh POST failed with 401
        window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(rotatedByOtherTab));
        return Promise.resolve(jsonResponse({ message: "Refresh token revoked" }, 401));
      }
      if (headers.Authorization === "Bearer access-1") {
        return Promise.resolve(jsonResponse({ message: "Expired" }, 401));
      }
      if (headers.Authorization === "Bearer access-newer") {
        return Promise.resolve(jsonResponse({ ok: true }, 200));
      }
      return Promise.resolve(jsonResponse({ message: "Unauthorized" }, 401));
    });

    vi.stubGlobal("fetch", fetchMock);

    const result = await apiFetch<{ ok: boolean }>("/protected");

    expect(result.ok).toBe(true);
    expect(readStoredSessionFresh()?.refreshToken).toBe("refresh-newer-long-value");
  });

  it("clears localStorage on refresh 401 when localStorage still holds the exact failed refreshToken", async () => {
    const initial = createSession();
    writeStoredSession(initial);

    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: undefined,
    });

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/auth/refresh")) {
        return Promise.resolve(jsonResponse({ message: "Refresh token expired" }, 401));
      }
      return Promise.resolve(jsonResponse({ message: "Unauthorized" }, 401));
    });

    vi.stubGlobal("fetch", fetchMock);

    await expect(apiFetch("/protected")).rejects.toThrow("Unauthorized");
    expect(readStoredSessionFresh()).toBeNull();
  });

  it("returns rotated access token from forceRefreshAccessToken when failed token differs from fresh storage", async () => {
    const rotated = createSession({
      accessToken: "access-fresh",
      refreshToken: "refresh-fresh-long-value",
    });
    writeStoredSession(rotated);

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const token = await forceRefreshAccessToken("access-stale");

    expect(token).toBe("access-fresh");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
