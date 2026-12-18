import { authTokensResponseSchema, type AuthTokensResponse } from "@finops/shared";

export const SESSION_STORAGE_KEY = "finops_copilot_session_v1";

let cachedRaw: string | null | undefined;
let cachedSession: AuthTokensResponse | null | undefined;
let isStorageListenerAttached = false;
const listeners = new Set<() => void>();

function notifySessionChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function readFromLocalStorage(): { raw: string | null; session: AuthTokensResponse | null } {
  if (typeof window === "undefined") {
    return { raw: null, session: null };
  }

  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return { raw: null, session: null };
    }

    const parsed = authTokensResponseSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      return { raw: null, session: null };
    }

    return { raw, session: parsed.data };
  } catch {
    try {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignore storage access errors in restricted browser contexts
    }
    return { raw: null, session: null };
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (typeof window === "undefined") {
    return;
  }
  if (event.storageArea && event.storageArea !== window.localStorage) {
    return;
  }
  if (event.key !== null && event.key !== SESSION_STORAGE_KEY) {
    return;
  }

  const { raw, session } = readFromLocalStorage();
  if (cachedSession !== undefined && raw === cachedRaw) {
    return;
  }

  cachedRaw = raw;
  cachedSession = session;
  notifySessionChange();
}

function ensureStorageListener(): void {
  if (typeof window === "undefined" || isStorageListenerAttached) {
    return;
  }
  window.addEventListener("storage", handleStorageEvent);
  isStorageListenerAttached = true;
}

export function subscribeSessionChange(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readStoredSession(): AuthTokensResponse | null {
  if (typeof window === "undefined") {
    return null;
  }

  ensureStorageListener();

  if (cachedSession !== undefined) {
    return cachedSession;
  }

  const { raw, session } = readFromLocalStorage();
  cachedRaw = raw;
  cachedSession = session;
  return cachedSession;
}

export function readStoredSessionFresh(): AuthTokensResponse | null {
  if (typeof window === "undefined") {
    return null;
  }

  ensureStorageListener();

  const { raw, session } = readFromLocalStorage();
  const hasChanged = cachedSession !== undefined && raw !== cachedRaw;
  cachedRaw = raw;
  cachedSession = session;
  if (hasChanged) {
    notifySessionChange();
  }
  return session;
}

export function writeStoredSession(session: AuthTokensResponse | null): void {
  ensureStorageListener();
  const serialized = session ? JSON.stringify(session) : null;
  cachedRaw = serialized;
  cachedSession = session;
  if (typeof window !== "undefined") {
    try {
      if (serialized !== null) {
        window.localStorage.setItem(SESSION_STORAGE_KEY, serialized);
      } else {
        window.localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors in restricted browser contexts
    }
  }
  notifySessionChange();
}
