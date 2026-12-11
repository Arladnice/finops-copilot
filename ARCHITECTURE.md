# Архитектура FinOps Copilot

## 1. Структура монорепозитория (`pnpm` + `Turborepo`)

```text
finops-copilot/
├── apps/
│   ├── web/                    # Next.js App Router + модульные слои
│   │   ├── app/                # Маршруты, Server Components и композиция страниц (App Router)
│   │   ├── src/
│   │   │   ├── widgets/        # Крупные UI-блоки (KPI-панель, Copilot, таблица)
│   │   │   ├── features/       # Пользовательские сценарии и мутации
│   │   │   ├── entities/       # Доменные сущности, query-хуки, ACL-мапперы
│   │   │   └── shared/         # UI-примитивы, API-клиент, SSE-клиент, конфиги
│   │   └── tests/e2e/          # Playwright (@smoke, @critical, @regression)
│   └── api/                    # NestJS + Prisma + BullMQ + SSE + Swagger (/api/docs)
│       ├── prisma/             # PostgreSQL (pgvector) схема, миграции, seed 52k+
│       └── src/
│           ├── auth/           # JWT + Refresh Rotation (Redis) + RBAC Guards
│           ├── analytics/      # SQL-агрегации ($queryRaw), аномалии (Median+MAD), кэш Redis
│           ├── exports/        # BullMQ-воркер асинхронного CSV-экспорта (cursor batching)
│           ├── agents/         # Оркестратор Planner -> Tools -> Verifier + @Sse()
│           ├── llm/            # Provider abstraction (OpenAI-compatible / Demo)
│           └── audit/          # Журнал действий (AuditLog) и учёт квот
└── packages/
    └── shared/                 # Общие Zod-контракты DTO, SSE-событий и tool-схем
```

## 2. Поток работы AI-агента

1. `POST /api/workspaces/:id/runs` — проверка RBAC и лимита запусков в Redis, создание `AgentRun` в PostgreSQL.
2. Оркестратор крутит ограниченный цикл (`maxSteps = 6`) с инструментами, описанными через `Zod`:
   - `query_revenue_metrics` — агрегации выручки, возвратов и ошибок оплаты по периодам/сегментам;
   - `detect_anomalies` — поиск всплесков отказов и просадок в транзакциях;
   - `search_runbooks` — векторный/полнотекстовый поиск по постмортемам и регламентам (`pgvector`);
   - `emit_widget` — валидированный JSON-контракт графика или таблицы для рендера в UI.
3. `GET /api/runs/:id/stream` (`@Sse()`) — поток событий `step.started`, `tool.called`, `tool.finished`, `message.delta`, `artifact.created`, `run.completed`.
4. Кнопка остановки на фронте закрывает поток (`AbortController`) и прерывает запрос к LLM.

## 3. Архитектурные границы и контроль качества

- **Dependency Cruiser + ESLint Boundaries (`apps/web`)**: запрет циклических импортов и нарушений направленных зависимостей слоёв (`shared <- entities <- features <- widgets <- app`).
- **ACL + Zod (`packages/shared` и `entities/*/model`)**: все контракты API, SSE-событий и ответов агента валидируются схемами `Zod` и маппятся в доменные модели.
- **Git-хуки (Husky + Commitlint + lint-staged)**: Russian Conventional Commits (`<type>(<scope>): <Описание>`), автоматический ESLint и Prettier перед коммитом.
