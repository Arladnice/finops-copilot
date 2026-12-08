import { authTokensResponseSchema, type AuthTokensResponse } from "@finops/shared";

const STORAGE_KEY = "finops_copilot_session_v1";

let cachedSession: AuthTokensResponse | null | undefined;
const listeners = new Set<() => void>();

export function subscribeSessionChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifySessionChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function readStoredSession(): AuthTokensResponse | null {
  if (typeof window === "undefined") {
    return null;
  }

  if (cachedSession !== undefined) {
    return cachedSession;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedSession = null;
      return null;
    }

    const parsed = authTokensResponseSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      window.localStorage.removeItem(STORAGE_KEY);
      cachedSession = null;
      return null;
    }

    cachedSession = parsed.data;
    return cachedSession;
  } catch {
    cachedSession = null;
    return null;
  }
}

export function writeStoredSession(session: AuthTokensResponse | null): void {
  cachedSession = session;
  if (typeof window !== "undefined") {
    try {
      if (session) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors in restricted browser contexts
    }
  }
  notifySessionChange();
}
