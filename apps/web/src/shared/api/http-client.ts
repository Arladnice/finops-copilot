import { authTokensResponseSchema, type AuthTokensResponse } from "@finops/shared";

import { getClientEnv } from "../config/env";
import { readStoredSession, readStoredSessionFresh, writeStoredSession } from "../lib/session-storage";

import type { ZodType } from "zod";

const REFRESH_LOCK_NAME = "finops_copilot_auth_refresh_v1";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RefreshBaseline {
  accessToken?: string;
  refreshToken?: string;
}

let activeRefreshPromise: Promise<AuthTokensResponse | null> | null = null;

async function withCrossTabRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && typeof navigator.locks?.request === "function") {
    let hasEnteredTask = false;
    try {
      return await navigator.locks.request(REFRESH_LOCK_NAME, async () => {
        hasEnteredTask = true;
        return task();
      });
    } catch (error) {
      if (hasEnteredTask) {
        throw error;
      }
      // Fall back to direct execution when Web Locks API is restricted
    }
  }

  return task();
}

function clearSessionIfRefreshTokenMatches(failedRefreshToken: string): AuthTokensResponse | null {
  const latest = readStoredSessionFresh();
  if (latest && latest.refreshToken !== failedRefreshToken) {
    return latest;
  }
  if (latest?.refreshToken === failedRefreshToken) {
    writeStoredSession(null);
  }
  return null;
}

async function refreshSessionSingleFlight(baseline?: RefreshBaseline): Promise<AuthTokensResponse | null> {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  const cachedBeforeLock = readStoredSession();
  const baselineAccessToken = baseline?.accessToken ?? cachedBeforeLock?.accessToken;
  const baselineRefreshToken = baseline?.refreshToken ?? cachedBeforeLock?.refreshToken;

  activeRefreshPromise = withCrossTabRefreshLock(async () => {
    try {
      const fresh = readStoredSessionFresh();
      if (!fresh?.refreshToken) {
        return null;
      }

      if (
        (baselineAccessToken && fresh.accessToken !== baselineAccessToken) ||
        (baselineRefreshToken && fresh.refreshToken !== baselineRefreshToken)
      ) {
        return fresh;
      }

      const attemptedRefreshToken = fresh.refreshToken;
      const { apiUrl } = getClientEnv();
      const response = await fetch(`${apiUrl}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: attemptedRefreshToken }),
      });

      if (!response.ok) {
        return clearSessionIfRefreshTokenMatches(attemptedRefreshToken);
      }

      const raw: unknown = await response.json();
      const parsed = authTokensResponseSchema.safeParse(raw);
      if (!parsed.success) {
        return clearSessionIfRefreshTokenMatches(attemptedRefreshToken);
      }

      writeStoredSession(parsed.data);
      return parsed.data;
    } catch {
      return null;
    }
  }).finally(() => {
    activeRefreshPromise = null;
  });

  return activeRefreshPromise;
}

export interface ApiFetchOptions<TOutput> {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  isPublic?: boolean;
  schema?: ZodType<TOutput>;
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as { message?: string | string[] };
    const msg = Array.isArray(parsed.message) ? parsed.message.join(", ") : (parsed.message ?? response.statusText);
    return new ApiError(response.status, msg || `HTTP ${response.status}`, parsed);
  } catch {
    return new ApiError(response.status, text || `HTTP ${response.status}`);
  }
}

export async function apiFetch<TOutput>(path: string, options: ApiFetchOptions<TOutput> = {}): Promise<TOutput> {
  const { apiUrl } = getClientEnv();
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${apiUrl}${normalizedPath}`;

  const execute = async (token?: string): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (!options.isPublic && token) {
      headers.Authorization = `Bearer ${token}`;
    }

    return fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  };

  const session = options.isPublic ? null : readStoredSession();
  let response = await execute(session?.accessToken);

  if (response.status === 401 && !options.isPublic && session?.refreshToken) {
    const refreshed = await refreshSessionSingleFlight({
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
    });
    if (refreshed) {
      response = await execute(refreshed.accessToken);
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as TOutput;
  }

  const rawText = await response.text();
  if (!rawText) {
    return undefined as TOutput;
  }

  const data: unknown = JSON.parse(rawText);
  if (options.schema) {
    return options.schema.parse(data);
  }
  return data as TOutput;
}

export function getValidAccessToken(): string | null {
  const session = readStoredSession();
  return session?.accessToken ?? null;
}

export async function forceRefreshAccessToken(failedAccessToken?: string): Promise<string | null> {
  const refreshed = await refreshSessionSingleFlight(
    failedAccessToken ? { accessToken: failedAccessToken } : undefined,
  );
  return refreshed?.accessToken ?? null;
}
