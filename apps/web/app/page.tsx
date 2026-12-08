import { Suspense } from "react";

import { WorkspaceClient } from "./workspace-client";

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div className="space-y-2">
          <span className="inline-flex rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300">
            B2B SaaS Revenue &amp; Operations Copilot
          </span>
          <h1 className="text-3xl font-bold tracking-tight text-slate-50">FinOps Copilot</h1>
          <p className="max-w-2xl text-sm text-slate-400">
            Аналитическая платформа на 52 000+ транзакций с PostgreSQL/pgvector, кэшем Redis, RBAC и AI-агентом
            расследования аномалий по SSE.
          </p>
        </div>
      </header>

      <Suspense
        fallback={
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-sm text-slate-400">
            Загрузка рабочего пространства...
          </div>
        }
      >
        <WorkspaceClient />
      </Suspense>
    </main>
  );
}
