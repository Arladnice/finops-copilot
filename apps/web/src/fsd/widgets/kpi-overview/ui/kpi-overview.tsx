const KPI_CARDS = [
  { label: "Объём транзакций (база seed)", value: "50 000+", hint: "PostgreSQL + составные индексы" },
  { label: "Слой контрактов", value: "Zod ACL", hint: "Единые схемы в @finops/shared" },
  { label: "Инструменты агента", value: "4 tools", hint: "SQL, аномалии, pgvector, виджеты" },
];

export function KpiOverview() {
  return (
    <section className="grid gap-4 sm:grid-cols-3">
      {KPI_CARDS.map((card) => (
        <div key={card.label} className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-400">{card.label}</div>
          <div className="mt-2 text-2xl font-bold text-slate-100">{card.value}</div>
          <div className="mt-1 text-xs text-slate-500">{card.hint}</div>
        </div>
      ))}
    </section>
  );
}
