import {
  authTokensResponseSchema,
  type AuthTokensResponse,
  type LoginRequest,
  type WorkspaceRole,
} from "@finops/shared";
import { apiFetch } from "@shared/api/http-client";
import { readStoredSession, writeStoredSession } from "@shared/lib/session-storage";

export interface DemoAccountPreset {
  email: string;
  password: string;
  role: WorkspaceRole;
  label: string;
  hint: string;
}

export const DEMO_ACCOUNTS: DemoAccountPreset[] = [
  {
    email: "owner@finops.dev",
    password: "FinopsDemo123!",
    role: "OWNER",
    label: "Owner",
    hint: "Полный доступ: AI Copilot, аудит, отмена запусков",
  },
  {
    email: "analyst@finops.dev",
    password: "FinopsDemo123!",
    role: "ANALYST",
    label: "Analyst",
    hint: "Аналитика, аудит и расследования AI Copilot",
  },
  {
    email: "viewer@finops.dev",
    password: "FinopsDemo123!",
    role: "VIEWER",
    label: "Viewer",
    hint: "Только чтение (POST /runs вернёт 403)",
  },
];

export async function loginWithPassword(payload: LoginRequest): Promise<AuthTokensResponse> {
  const session = await apiFetch("/auth/login", {
    method: "POST",
    body: payload,
    isPublic: true,
    schema: authTokensResponseSchema,
  });
  writeStoredSession(session);
  return session;
}

export async function logoutSession(): Promise<void> {
  const current = readStoredSession();
  writeStoredSession(null);
  if (current?.refreshToken) {
    try {
      await apiFetch("/auth/logout", {
        method: "POST",
        body: { refreshToken: current.refreshToken },
        isPublic: true,
      });
    } catch {
      // Best-effort revocation
    }
  }
}
