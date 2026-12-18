# Архитектура FinOps Copilot

## 1. Общая схема взаимодействия

```mermaid
flowchart TD
    Browser["Браузер (Next.js 16 UI)"]
    Proxy["Caddy / Vercel Edge"]
    Web["Next.js App Router (apps/web)"]
    Api["NestJS API (apps/api)"]
    Postgres[("PostgreSQL 16 + pgvector (HNSW + GIN FTS)")]
    Redis[("Redis 7 (кэш, квоты, refresh-токены, BullMQ)")]
    Worker["BullMQ ExportsProcessor (gzip CSV)"]
    Llm["OpenAI-compatible LLM (Gemini / Ollama) + Demo Fallback"]

    Browser --> Proxy
    Proxy --> Web
    Proxy -->|"REST / SSE (/api/*)"| Api
    Web -->|"SSR / Client API"| Api
    Api -->|"Prisma CRUD + $queryRaw SQL"| Postgres
    Api -->|"TTL-кэш, GETDEL, rate-limit"| Redis
    Api -->|"Постановка задач экспорта"| Worker
    Worker -->|"Курсорные батчи 2000 строк"| Postgres
    Worker -->|"Gzip CSV (TTL 15 мин)"| Redis
    Api -->|"Tool-calling + thought_signature"| Llm
```

---

## 2. Структура монорепозитория (`pnpm` + `Turborepo`)

```text
finops-copilot/
├── apps/
│   ├── web/                        # Next.js 16 App Router + модульные слои
│   │   ├── app/                    # Маршруты, Server Components и композиция страниц
│   │   ├── src/
│   │   │   ├── widgets/            # Крупные UI-блоки (KPI-панель, дашборд выручки, AuditLog)
│   │   │   ├── features/           # Пользовательские сценарии, Copilot SSE, таблица и экспорт
│   │   │   ├── entities/           # Доменные сущности, API-клиенты, ACL-мапперы
│   │   │   └── shared/             # UI-примитивы (AnalyticsChart, XSS-безопасный MarkdownContent), HTTP/SSE-клиенты
│   │   ├── tests/e2e/              # Playwright E2E (@smoke, @critical, @regression)
│   │   ├── playwright.config.ts    # Конфигурация Playwright (локально и в CI)
│   │   └── vercel.json             # Конфигурация сборки и деплоя на Vercel
│   └── api/                        # NestJS + Prisma + BullMQ + SSE + Swagger (/api/docs)
│       ├── prisma/                 # Схема PostgreSQL (pgvector), миграции, seed 52 000+ транзакций и --reindex-runbooks
│       └── src/
│           ├── auth/               # JWT + атомарный Refresh Rotation (Redis GETDEL) + RBAC/Tenant Guards
│           ├── analytics/          # SQL-агрегации ($queryRaw), аномалии (Median+MAD), кэш Redis
│           ├── exports/            # BullMQ CSV-экспорт (cursor batching + gzip; RBAC OWNER/ANALYST на все маршруты)
│           ├── agents/             # AI-оркестратор (tool-calling loop), RRF-инструменты, @Sse()
│           ├── llm/                # OpenAI-compatible клиент (Gemini thought_signature, fallback, embeddings)
│           ├── audit/              # Журнал действий (AuditLog) с отказоустойчивой записью
│           ├── health/             # GET /api/health (статус Postgres/Redis, llmMode/llmModel, 503 при degraded)
│           ├── prisma/             # PrismaModule / PrismaService (жизненный цикл подключения)
│           ├── redis/              # RedisModule / RedisService (атомарный incrementWithTtl, getAndDelete, gzip)
│           └── common/             # env.ts, ZodValidationPipe, HttpExceptionFilter, security-headers.ts, X-Request-Id
├── packages/
│   └── shared/                     # Единые Zod-контракты DTO, SSE-событий, экспорта и tool-схем
├── deploy/
│   └── Caddyfile                   # Reverse-proxy для VPS (HTTPS + flush_interval -1 для SSE)
├── docker-compose.yml              # Локальная инфраструктура (Postgres pgvector + Redis)
├── docker-compose.prod.yml         # Production-стек для VPS (Postgres, Redis, API, Web, Caddy)
├── render.yaml                     # Blueprint-конфигурация деплоя API на Render
└── .github/workflows/ci.yml        # GitHub Actions CI: quality + full-stack Playwright E2E
```

---

## 3. Поток работы AI-оркестратора и SSE

1. **Запуск и квоты (`POST /api/workspaces/:workspaceId/runs`):**
   - `JwtAuthGuard` и `RolesGuard` проверяют роль (`OWNER` или `ANALYST`) и принадлежность пользователя к воркспейсу.
   - Двухуровневая проверка квот в Redis: в режиме `openai_compatible` сначала проверяется дневной лимит по IP (`LLM_DAILY_LIMIT_PER_IP`), и только затем списывается дневная квота воркспейса (`dailyAiQuota`).
   - В PostgreSQL создаётся `AgentRun` со статусом `RUNNING`; при старте приложения (`onModuleInit`) зависшие `RUNNING`-запуски старше 10 минут автоматически переводятся в `FAILED`.
2. **Итеративный цикл tool-calling (`MAX_AGENT_STEPS = 6`):**
   - Вместо жёсткой конвейерной схемы используется адаптивный цикл вызовов инструментов с `Zod`-валидацией аргументов:
     - `query_revenue_metrics` — SQL-агрегации выручки, возвратов и ошибок оплаты по периодам и сегментам;
     - `detect_anomalies` — поиск всплесков отказов, возвратов и просадок выручки (Median + MAD);
     - `search_runbooks` — гибридный RRF-поиск по постмортемам и регламентам (`vec_ranked` по `pgvector` HNSW `LIMIT 20` + `fts_ranked` по `to_tsvector` GIN, объединение через `1.0 / (60 + rank)`). Единый слой эмбеддингов (`embedding.util.ts`) используется как в `prisma/seed.ts` (включая `runbooks:reindex` / `--reindex-runbooks`), так и в рантайме: перед поиском `ensureRunbookEmbeddingsAligned` лениво выравнивает векторы воркспейса с кэшированием сигнатуры в памяти и Redis (`rag:runbook-embedding-signature:<workspaceId>`) и безопасным fallback на zero-cost детерминированные эмбеддинги при сбое внешнего API или в `demo`-режиме;
     - `emit_widget` — валидированный JSON-контракт графика или таблицы с нормализацией серий и числовых данных в `normalizeEmitWidgetArgs`.
   - **Самоисправление инструментов:** ошибка `Zod`-валидации или исполнения инструмента не роняет весь запуск — оркестратор возвращает `{ error: message }` в сообщении `role: "tool"`, позволяя модели исправить параметры на следующей итерации.
   - **Совместимость с Gemini и авто-fallback:** пробрасывается `extra_content.google.thought_signature` в `assistant` и `tool_calls` между шагами. При сбое или таймауте внешнего провайдера (`timeout: 30s, maxRetries: 1`) выполняется автоматический откат на `demo-simulator` (кроме ручной отмены `AbortError`), а в `run.completed` передаются `fallbackUsed` и `providerModel`.
3. **SSE-стриминг и replay:**
   - Маршруты: `GET /api/workspaces/:workspaceId/runs/:runId/stream` и `GET /api/runs/:runId/stream` (`@Sse()`). Для маршрутов с `:runId` `RolesGuard` всегда сверяет `workspaceId` по записи `AgentRun` в БД, исключая cross-tenant IDOR.
   - Поток передаёт все **8 типов SSE-событий**: `step.started`, `tool.called`, `tool.finished`, `message.delta`, `artifact.created`, `run.completed`, `run.cancelled`, `run.failed`.
   - Активный запуск буферизуется в `ReplaySubject(200)` и хранится в памяти 5 минут после завершения для бесшовного переподключения клиента; для более старых запусков события реконструируются из БД (`buildHistoricalSseEvents`).
4. **Отмена и удаление запусков:**
   - Кнопка «Остановить» закрывает поток (`AbortController`) и вызывает `POST /api/workspaces/:workspaceId/runs/:runId/cancel` (или `/api/runs/:runId/cancel`), прерывая LLM-запрос и фиксируя статус `CANCELLED`.
   - `DELETE /api/workspaces/:workspaceId/runs/:runId` доступен `OWNER` или автору запуска: отменяет активный стрим (если идёт) и удаляет запись запуска.

---

## 4. Архитектурные границы и контроль качества

- **Dependency Cruiser + ESLint Boundaries (`apps/web`):** запрет циклических импортов и нарушений направленных зависимостей слоёв (`shared <- entities <- features <- widgets <- app`), контроль конвенций именования (`kebab-case` файлов и префиксы `boolean`).
- **ACL + Zod (`packages/shared` и `entities/*/model`):** все контракты REST API, SSE-событий и ответов агента валидируются схемами `Zod` на границах бэкенда и фронтенда.
- **Тестирование и GitHub Actions CI (`.github/workflows/ci.yml`):**
  - Job `quality`: генерация Prisma-клиента, `typecheck`, `lint`, `check:deps`, unit-тесты **Vitest** (`@finops/shared`, `@finops/api`, `@finops/web`) и production-сборка.
  - Job `e2e`: поднимает сервисы `pgvector/pgvector:pg16` и `redis:7-alpine`, применяет миграции и сид, запускает собранные API (`LLM_MODE=demo`) и Web и прогоняет **Playwright E2E** (`@smoke`, `@critical`) с выгрузкой отчёта при сбое.
- **Безопасность API и UI:**
  - В `apps/api/src/main.ts` отключён `x-powered-by` и подключён `createSecurityHeadersMiddleware` (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: cross-origin` и `Strict-Transport-Security` при `NODE_ENV=production`).
  - Эндпоинты экспорта (`POST /exports`, `GET /exports/:jobId`, `GET /exports/:jobId/download`) защищены `@Roles("OWNER", "ANALYST")` — роль `VIEWER` получает `403 Forbidden`.
  - `MarkdownContent` (`apps/web/src/shared/ui/markdown-content.tsx`) рендерит Markdown полностью нативными React-элементами без `dangerouslySetInnerHTML`: поддерживаются fenced code-блоки (включая незакрытые во время live SSE-стриминга), GFM-таблицы, цитаты, курсив и ссылки с жёсткой валидацией только `http://`/`https://` URL.
- **Git-хуки (Husky + Commitlint + lint-staged):** Russian Conventional Commits (`<type>(<scope>): <Описание>`), автоматический ESLint и Prettier перед коммитом.
