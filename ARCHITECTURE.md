# Архитектура FinOps Copilot

## 1. Структура монорепозитория (`pnpm` + `Turborepo`)

```text
finops-copilot/
├── apps/
│   ├── web/                    # Next.js App Router + FSD
│   │   ├── app/                # Тонкий слой маршрутизации Next.js (App Router)
│   │   ├── src/fsd/
│   │   │   ├── pages/          # Страницы (композиция виджетов)
│   │   │   ├── widgets/        # Крупные UI-блоки (KPI-панель, Copilot, таблица)
│   │   │   ├── features/       # Пользовательские сценарии и мутации
│   │   │   ├── entities/       # Доменные сущности, query-хуки, ACL-мапперы
│   │   │   └── shared/         # UI-примитивы, API-клиент, SSE-клиент, конфиги
│   │   └── tests/e2e/          # Playwright (@smoke, @critical, @regression)
│   └── api/                    # NestJS + Prisma + BullMQ + SSE
│       ├── prisma/             # PostgreSQL (pgvector) схема, миграции, seed 50k+
│       └── src/
│           ├── modules/
│           │   ├── auth/       # JWT + Refresh + RBAC Guards (OWNER / ANALYST / VIEWER)
│           │   ├── analytics/  # SQL-агрегации ($queryRaw), фильтры, кэш Redis
│           │   ├── agents/     # Оркестратор Planner -> Tools -> Verifier + @Sse()
│           │   ├── llm/        # Provider abstraction (OpenAI-compatible / Demo)
│           │   └── audit/      # Журнал действий и учёт квот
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

- **FSD + Dependency Cruiser + Steiger (`apps/web`)**: запрет циклических импортов и нарушений иерархии слоёв (`shared <- entities <- features <- widgets <- views`).
- **ACL + Zod (`packages/shared` и `entities/*/model`)**: все контракты API, SSE-событий и ответов агента валидируются схемами `Zod` и маппятся в доменные модели.
- **Git-хуки (Husky + Commitlint + lint-staged)**: Russian Conventional Commits (`<type>(<scope>): <Описание>`), автоматический ESLint и Prettier перед коммитом.
