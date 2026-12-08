"use client";

import { useSyncExternalStore } from "react";

import { readStoredSession, subscribeSessionChange } from "@shared/lib/session-storage";

const getServerSnapshot = () => null;

export function useSession() {
  const session = useSyncExternalStore(subscribeSessionChange, readStoredSession, getServerSnapshot);
  const user = session?.user ?? null;
  const activeMembership = user?.memberships[0] ?? null;
  const role = activeMembership?.role ?? null;

  return {
    session,
    user,
    activeMembership,
    role,
    isAuthenticated: Boolean(session && user && activeMembership),
    canRunCopilot: role === "OWNER" || role === "ANALYST",
    canViewAudit: role === "OWNER" || role === "ANALYST",
  };
}
