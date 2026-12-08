"use client";

import { LogOut, RefreshCw } from "lucide-react";
import { useState } from "react";

import { DEMO_ACCOUNTS, loginWithPassword, logoutSession } from "@entities/session/api/session-api";
import { useSession } from "@entities/session/model/useSession";
import { StatusBadge } from "@shared/ui/status-badge";

const ROLE_TONE = {
  OWNER: "violet",
  ANALYST: "sky",
  VIEWER: "slate",
} as const;

export function RoleSwitcher() {
  const { user, activeMembership, role } = useSession();
  const [isSwitching, setIsSwitching] = useState(false);

  if (!user || !activeMembership || !role) {
    return null;
  }

  const handleSwitch = async (email: string, password: string) => {
    setIsSwitching(true);
    try {
      await loginWithPassword({ email, password });
    } finally {
      setIsSwitching(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-1.5 text-xs">
        <span className="font-medium text-slate-200">{user.fullName}</span>
        <StatusBadge tone={ROLE_TONE[role]}>{role}</StatusBadge>
      </div>

      <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/60 p-1">
        <RefreshCw className={`mx-1.5 h-3.5 w-3.5 text-slate-500 ${isSwitching ? "animate-spin" : ""}`} />
        {DEMO_ACCOUNTS.map((preset) => {
          const isCurrent = preset.role === role;
          return (
            <button
              key={preset.role}
              type="button"
              disabled={isSwitching || isCurrent}
              onClick={() => void handleSwitch(preset.email, preset.password)}
              className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                isCurrent
                  ? "bg-sky-500/20 text-sky-200"
                  : "text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50"
              }`}
            >
              {preset.role}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => void logoutSession()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-300 transition hover:border-rose-500/40 hover:text-rose-200"
      >
        <LogOut className="h-3.5 w-3.5" />
        Выйти
      </button>
    </div>
  );
}
