"use client";

import { useState } from "react";

const SAMPLE_PROMPTS = [
  "Найди аномалии отказов платежей за последние 14 дней",
  "Сравни отток и возвраты по сегменту Enterprise",
  "Покажи регламент по ошибкам платёжного шлюза 502",
];

export function CopilotPreview() {
  const [selectedPrompt, setSelectedPrompt] = useState(SAMPLE_PROMPTS[0] ?? "");

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">AI Copilot (SSE-пайплайн)</h2>
          <p className="mt-1 text-sm text-slate-400">
            Потоковый AI-ассистент с Zod tool-calling к PostgreSQL, гибридным поиском по регламентам (pgvector + FTS),
            построением графиков и мгновенной отменой через AbortController. Войдите выше, чтобы запустить
            расследование.
          </p>
        </div>
        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
          Demo / Local / Free Cloud LLM
        </span>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {SAMPLE_PROMPTS.map((prompt) => {
          const isSelected = selectedPrompt === prompt;
          return (
            <button
              key={prompt}
              type="button"
              onClick={() => setSelectedPrompt(prompt)}
              className={`rounded-lg border px-3 py-1.5 text-left text-xs transition ${
                isSelected
                  ? "border-sky-400 bg-sky-500/15 text-sky-200"
                  : "border-slate-700 bg-slate-800/70 text-slate-300 hover:border-slate-600"
              }`}
            >
              {prompt}
            </button>
          );
        })}
      </div>

      <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950 p-4 text-sm text-slate-300">
        <span className="text-slate-500">Выбранный запрос: </span>
        {selectedPrompt}
      </div>
    </section>
  );
}
