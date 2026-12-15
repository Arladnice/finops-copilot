import { authTokensResponseSchema, type AuthTokensResponse } from "@finops/shared";

import { getClientEnv } from "../config/env";
import { readStoredSession, writeStoredSession } from "../lib/session-storage";

import type { ZodType } from "zod";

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

let activeRefreshPromise: Promise<AuthTokensResponse | null> | null = null;

async function refreshSessionSingleFlight(): Promise<AuthTokensResponse | null> {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  const current = readStoredSession();
  if (!current?.refreshToken) {
    return null;
  }

  activeRefreshPromise = (async () => {
    try {
      const { apiUrl } = getClientEnv();
      const response = await fetch(`${apiUrl}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });

      if (!response.ok) {
        writeStoredSession(null);
        return null;
      }

      const raw: unknown = await response.json();
      const parsed = authTokensResponseSchema.safeParse(raw);
      if (!parsed.success) {
        writeStoredSession(null);
        return null;
      }

      writeStoredSession(parsed.data);
      return parsed.data;
    } catch {
      return null;
    } finally {
      activeRefreshPromise = null;
    }
  })();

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
    const refreshed = await refreshSessionSingleFlight();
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

export async function forceRefreshAccessToken(): Promise<string | null> {
  const refreshed = await refreshSessionSingleFlight();
  return refreshed?.accessToken ?? null;
}
