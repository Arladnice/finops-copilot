import { CopilotPreview } from "@features/copilot-prompt";
import { KpiOverview } from "@widgets/kpi-overview";

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-6 px-6 py-12">
      <header className="space-y-2">
        <span className="inline-flex rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300">
          B2B SaaS Revenue &amp; Operations Copilot
        </span>
        <h1 className="text-3xl font-bold tracking-tight text-slate-50">FinOps Copilot</h1>
        <p className="max-w-2xl text-sm text-slate-400">
          Каркас монорепозитория: Next.js (App Router, SSR/RSC), NestJS + Prisma + PostgreSQL (pgvector) + Redis и
          универсальный OpenAI-compatible AI-агент с SSE-стримингом.
        </p>
      </header>

      <KpiOverview />
      <CopilotPreview />
    </main>
  );
}
