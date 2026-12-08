"use client";

import { KeyRound, ShieldCheck } from "lucide-react";
import { type FormEvent, useState } from "react";

import { DEMO_ACCOUNTS, type DemoAccountPreset, loginWithPassword } from "@entities/session/api/session-api";
import { ApiError } from "@shared/api/http-client";
import { StatusBadge } from "@shared/ui/status-badge";

const ROLE_TONES: Record<DemoAccountPreset["role"], "violet" | "sky" | "slate"> = {
  OWNER: "violet",
  ANALYST: "sky",
  VIEWER: "slate",
};

export function LoginPanel() {
  const [email, setEmail] = useState("owner@finops.dev");
  const [password, setPassword] = useState("FinopsDemo123!");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const performLogin = async (targetEmail: string, targetPassword: string) => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await loginWithPassword({ email: targetEmail, password: targetPassword });
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Не удалось подключиться к API. Проверьте, что сервер запущен на :4000.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void performLogin(email, password);
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-6 shadow-xl">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="inline-flex items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            JWT + Refresh Rotation + Workspace RBAC
          </div>
          <h2 className="text-xl font-semibold text-slate-50">Вход в рабочее пространство Acme SaaS</h2>
          <p className="text-sm text-slate-400">
            Войдите через форму или выберите готовую демо-роль справа, чтобы проверить разграничение прав{" "}
            <code className="text-slate-200">OWNER</code>, <code className="text-slate-200">ANALYST</code> и{" "}
            <code className="text-slate-200">VIEWER</code> на базе из 52 000 транзакций.
          </p>

          <form onSubmit={handleSubmit} className="space-y-3 pt-1">
            <div>
              <label htmlFor="login-email" className="block text-xs font-medium text-slate-300">
                Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-medium text-slate-300">
                Пароль
              </label>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
              />
            </div>

            {errorMessage ? (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
              >
                {errorMessage}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <KeyRound className="h-4 w-4" />
              {isSubmitting ? "Выполняется вход..." : "Войти в FinOps Copilot"}
            </button>
          </form>
        </div>

        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Быстрый вход по ролям</div>
          <div className="space-y-2.5">
            {DEMO_ACCOUNTS.map((preset) => (
              <button
                key={preset.email}
                type="button"
                disabled={isSubmitting}
                onClick={() => void performLogin(preset.email, preset.password)}
                className="flex w-full items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 text-left transition hover:border-sky-500/50 hover:bg-slate-900 disabled:opacity-60"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-100">{preset.label}</span>
                    <StatusBadge tone={ROLE_TONES[preset.role]}>{preset.role}</StatusBadge>
                  </div>
                  <div className="mt-1 text-xs text-slate-400">{preset.hint}</div>
                  <div className="mt-1 font-mono text-[11px] text-slate-500">{preset.email}</div>
                </div>
                <span className="shrink-0 rounded-md border border-slate-700 px-2.5 py-1 text-xs font-medium text-sky-300">
                  Войти
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
