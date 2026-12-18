import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthTokensResponse } from "@finops/shared";

import {
  readStoredSession,
  readStoredSessionFresh,
  SESSION_STORAGE_KEY,
  subscribeSessionChange,
  writeStoredSession,
} from "./session-storage";

function createSession(overrides: Partial<AuthTokensResponse> = {}): AuthTokensResponse {
  return {
    accessToken: "access-token-1",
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

describe("session-storage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    writeStoredSession(null);
  });

  afterEach(() => {
    window.localStorage.clear();
    writeStoredSession(null);
  });

  it("caches readStoredSession referentially and reads fresh values via readStoredSessionFresh", () => {
    const initial = createSession();
    writeStoredSession(initial);

    const firstRead = readStoredSession();
    const secondRead = readStoredSession();
    expect(firstRead).toBe(secondRead);
    expect(firstRead?.accessToken).toBe("access-token-1");

    const listener = vi.fn();
    const unsubscribe = subscribeSessionChange(listener);

    const rotated = createSession({
      accessToken: "access-token-2",
      refreshToken: "refresh-token-2-long-value",
    });
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(rotated));

    // Cached read still returns previous reference until storage event or fresh read
    expect(readStoredSession()?.accessToken).toBe("access-token-1");

    const fresh = readStoredSessionFresh();
    expect(fresh?.accessToken).toBe("access-token-2");
    expect(readStoredSession()?.accessToken).toBe("access-token-2");
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it("syncs cachedSession and notifies listeners on cross-tab storage events", () => {
    const initial = createSession();
    writeStoredSession(initial);

    const listener = vi.fn();
    const unsubscribe = subscribeSessionChange(listener);

    // Unrelated key should be ignored
    window.dispatchEvent(new StorageEvent("storage", { key: "other_key", newValue: "123" }));
    expect(listener).not.toHaveBeenCalled();

    // Another tab rotates session
    const rotated = createSession({
      accessToken: "access-token-rotated",
      refreshToken: "refresh-token-rotated-value",
    });
    const rotatedRaw = JSON.stringify(rotated);
    window.localStorage.setItem(SESSION_STORAGE_KEY, rotatedRaw);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: SESSION_STORAGE_KEY,
        newValue: rotatedRaw,
      }),
    );

    expect(listener).toHaveBeenCalledTimes(1);
    expect(readStoredSession()?.accessToken).toBe("access-token-rotated");

    // Another tab logs out (clears key)
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: SESSION_STORAGE_KEY,
        newValue: null,
      }),
    );

    expect(listener).toHaveBeenCalledTimes(2);
    expect(readStoredSession()).toBeNull();

    unsubscribe();
  });

  it("clears invalid JSON payloads from localStorage and returns null", () => {
    window.localStorage.setItem(SESSION_STORAGE_KEY, "{not-valid-json");

    expect(readStoredSessionFresh()).toBeNull();
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });
});
