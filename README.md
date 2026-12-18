# FinOps Copilot

[![CI](https://github.com/Arladnice/finops-copilot/actions/workflows/ci.yml/badge.svg)](https://github.com/Arladnice/finops-copilot/actions/workflows/ci.yml)

**FinOps Copilot** — B2B SaaS-платформа продуктовой и финансовой аналитики на **52 000+ транзакциях** с AI-агентом расследования аномалий, SSE-стримингом шагов, гибридным RRF-поиском (`pgvector` HNSW + полнотекстовый FTS) по регламентам, асинхронным CSV-экспортом через **BullMQ**, **RBAC** и OpenAPI-документацией.

- **Live Demo:** https://finops-copilot-smoky.vercel.app
- **Swagger / OpenAPI:** https://finops-copilot-api.onrender.com/api/docs
- **API Healthcheck:** https://finops-copilot-api.onrender.com/api/health

> Бэкенд размещён на бесплатном тарифе Render, поэтому после 15 минут простоя первый запрос может занять ~30–50 секунд на пробуждение контейнера. Экран входа прогревает `/api/health` в фоне и показывает статус готовности сервисов.

### Интерфейс

![Дашборд KPI, динамика и аномалии](./docs/screenshots/dashboard-overview.png)
![Виртуализированная таблица, экспорт CSV и AI Copilot (SSE)](./docs/screenshots/copilot-and-table.png)

---

## Как посмотреть демо за 90 секунд

1. **Вход под `OWNER` (0:00–0:20):** откройте [Live Demo](https://finops-copilot-smoky.vercel.app), дождитесь статуса `API Online` и нажмите кнопку быстрого входа **Owner (`OWNER`)** — загрузятся KPI, графики динамики и карточки обнаруженных аномалий по 52 000 транзакций.
2. **Расследование `3ds_challenge_timeout` в AI Copilot (0:20–1:00):** найдите аномалию `3ds_challenge_timeout` и нажмите **«Расследовать с AI»** (или **«Показать транзакции»** для перехода к отфильтрованной таблице). В панели Copilot в реальном времени пройдут шаги `query_revenue_metrics → detect_anomalies → search_runbooks → emit_widget`, отобразится сгенерированный виджет и Markdown-отчёт с кнопками копирования и выгрузки `.md` postmortem.
3. **Проверка RBAC `VIEWER` и CSV-экспорт (1:00–1:30):** в таблице транзакций нажмите **«Экспорт CSV»**, чтобы запустить фоновую задачу в очереди BullMQ и скачать файл, затем переключите роль в шапке на **`VIEWER`** — запуск AI-расследований, экспорт CSV и журнал аудита (`AuditLog`) заблокируются (API возвращает `403 Forbidden`).

---

## Основные возможности

1. **Авторизация и RBAC:** вход по email/паролю (с rate-limit в Redis на `/auth/login`) или быстрый выбор демо-роли (`OWNER`, `ANALYST`, `VIEWER`) с переключением ролей в шапке (`VIEWER` получает `403` на запуск AI-агента, все эндпоинты CSV-экспорта — `POST /exports`, `GET /exports/:jobId`, `GET /exports/:jobId/download` — и чтение `AuditLog`). Cross-tenant доступ по `:runId` и `:workspaceId` закрыт проверкой принадлежности в `RolesGuard`.
2. **Аналитика и детектор аномалий:** сид на **52 000 транзакций** за 90 дней включает заложенные инциденты (всплеск `3ds_challenge_timeout` / `gateway_504` в EU `ENTERPRISE` и рост возвратов `Pro Monthly`). С карточки аномалии можно сразу перейти в отфильтрованную таблицу транзакций или запустить расследование агентом.
3. **AI Copilot (`@Sse()` + `AbortController`):** пошаговая трассировка `query_revenue_metrics → detect_anomalies → search_runbooks → emit_widget` с раскрытием аргументов шагов, рендер сгенерированного графика/таблицы, потоковый XSS-безопасный рендер Markdown (`MarkdownContent` без `dangerouslySetInnerHTML`: fenced code-блоки включая незакрытые при live SSE-стриминге, GFM-таблицы, цитаты, курсив и строгие `http(s)`-ссылки; копирование и экспорт `.md` postmortem), отмена запроса кнопкой «Остановить», история запусков с пагинацией и удалением (`DELETE /runs/:runId`).
4. **Виртуализированная таблица и экспорт CSV (BullMQ):** фильтрация, поиск и сортировка синхронизированы с URL (`?status=FAILED&segment=ENTERPRISE`), строки виртуализированы через TanStack Table + Virtual, а экспорт вынесен в фоновую очередь BullMQ с прогрессом, gzip-сжатием готового CSV в Redis и скачиванием файла.
5. **OpenAPI / Swagger:** интерактивная документация API доступна на [finops-copilot-api.onrender.com/api/docs](https://finops-copilot-api.onrender.com/api/docs) (локально — `http://localhost:4000/api/docs`, управляется переменной `ENABLE_SWAGGER`).

---

## Технологический стек

- **Frontend (`apps/web`):** Next.js 16 (App Router, SSR/RSC), React 19, TypeScript (strict), Tailwind CSS v4, TanStack Table v8 + TanStack Virtual, модульная структура (`app/` + `src/{widgets,features,entities,shared}`).
- **Backend (`apps/api`):** NestJS, Prisma + PostgreSQL (`pgvector` HNSW + GIN FTS), Redis (`ioredis`), **BullMQ** (очередь асинхронного CSV-экспорта с cursor-пагинацией), нативный `@Sse()`, OpenAPI Swagger (`/api/docs`).
- **Shared (`packages/shared`):** единые `Zod`-контракты DTO, ACL-мапперы, схемы SSE-событий, экспорта и аргументов AI-инструментов.
- **Качество и тесты:** Vitest (unit-тесты в `apps/api`, `apps/web` и `packages/shared`), Playwright E2E (`@smoke`, `@critical`, `@regression` в GitHub Actions CI с реальными PostgreSQL `pgvector` и Redis), type-aware ESLint (`eslint-plugin-boundaries`, `naming-convention`), Dependency Cruiser, Prettier, Husky + lint-staged + Commitlint (Russian Conventional Commits).

---

## Ключевые инженерные решения

- **Prisma + явный `$queryRaw`:** CRUD и миграции идут через Prisma, а тяжёлые агрегации KPI/таймсерий, расчёт аномалий и гибридный RRF-поиск (`pgvector` HNSW + `ts_rank_cd` FTS) — через параметризованный SQL с составными индексами и кэшем в Redis (TTL 60s).
- **Робастный детектор аномалий (Median + MAD):** вместо обычного среднего и σ используется медиана и MAD (`1.4826 * MAD`), чтобы многодневный инцидент не «размывал» сам себя в 14-дневном окне, а неполные текущие сутки UTC не давали ложных `revenue_drop`.
- **Single-flight ротация refresh-токенов:** пароли хешируются через `crypto.scrypt` (`timingSafeEqual`), refresh-токены атомарно потребляются и ротируются в Redis (`GETDEL`), а фронтенд-клиент объединяет параллельные `401`-запросы за одним запросом `/auth/refresh`.
- **Фоновый экспорт через BullMQ без `OFFSET`:** воркер `ExportsProcessor` читает транзакции курсорными батчами по 2 000 строк (`O(N)`), защищает CSV от formula injection, сжимает результат `gzip` перед записью в Redis (TTL 15 минут) и ограничивает хранение завершённых задач очереди.
- **HTTP-безопасность и строгий RBAC экспорта:** в API отключён заголовок `x-powered-by` и подключён middleware базовых заголовков безопасности (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: cross-origin` и `Strict-Transport-Security` в production). Роль `VIEWER` получает `403` на `POST /exports`, `GET /exports/:jobId` и `GET /exports/:jobId/download`.
- **Строгие границы слоёв:** `dependency-cruiser` и `eslint-plugin-boundaries` запрещают циклические зависимости и обратные импорты (`shared <- entities <- features <- widgets <- app`).

---

## Быстрый старт

### Локальный запуск (разработка)

```powershell
# 1. Установка зависимостей
pnpm install

# 2. Переменные окружения
Copy-Item .env.example .env

# 3. Инфраструктура (PostgreSQL pgvector + Redis)
docker compose up -d postgres redis

# 4. Миграции Prisma и seed на 52 000 транзакций
pnpm --filter @finops/api prisma:deploy
pnpm --filter @finops/api prisma:seed

# 5. Запуск в режиме разработки (Web :3000 + API :4000)
pnpm dev
```

### Бесплатный облачный деплой (Vercel + Render + Neon + Redis Cloud)

Проект готов к развёртыванию без привязки банковской карты с использованием [render.yaml](./render.yaml) и [apps/web/vercel.json](./apps/web/vercel.json):

- **PostgreSQL + `pgvector`:** Neon (Free, Direct connection для миграций Prisma);
- **Redis + BullMQ:** Redis Cloud (Free 30 МБ, политика `noeviction`);
- **Backend (`apps/api`):** Render (Free Docker Web Service по `render.yaml`);
- **Frontend (`apps/web`):** Vercel (Hobby, `Root Directory: apps/web`).

Пошаговая инструкция для облачного деплоя и запуска на VPS (`docker-compose.prod.yml` + Caddy HTTPS) находится в [DEPLOY.md](./DEPLOY.md).

### Запуск в контейнерах (VPS / production)

```powershell
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

### Демо-аккаунты (после `prisma:seed`)

Пароль для всех демо-пользователей: `FinopsDemo123!`

| Email                | Роль      | Доступ                                                                               |
| -------------------- | --------- | ------------------------------------------------------------------------------------ |
| `owner@finops.dev`   | `OWNER`   | Полный доступ: аналитика, аудит, BullMQ-экспорт, AI Copilot                          |
| `analyst@finops.dev` | `ANALYST` | Аналитика, аудит, BullMQ-экспорт, запуск и отмена AI Copilot                         |
| `viewer@finops.dev`  | `VIEWER`  | Только чтение дашбордов и таблицы (`POST /runs`, `/exports*`, `/audit-logs` → `403`) |

---

### Настройка LLM-провайдера и эмбеддингов

Бэкенд работает через единый OpenAI-compatible клиент (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_EMBEDDING_MODEL`):

- **`LLM_MODE=demo`** — режим по умолчанию с реальными SQL/RAG-вызовами в PostgreSQL и детерминированным SSE-стримом (работает без внешних API-ключей и без расходов на токены).
- **`LLM_MODE=openai_compatible`** — подключение к **Google Gemini** (`gemini-3.5-flash-lite` через OpenAI-compatible endpoint `https://generativelanguage.googleapis.com/v1beta/openai/`), либо к OpenRouter / Groq / OpenAI / локальному OpenAI-compatible серверу (Ollama / vLLM / LM Studio).
  - Поддерживается совместимость JSON-схем инструментов с Gemini и проброс `extra_content.google.thought_signature` между шагами tool-calling.
  - При сетевом сбое, таймауте или ошибке внешнего провайдера срабатывает автоматический fallback на `demo-simulator` (с сохранением `AbortError` при ручной отмене и отметкой `fallbackUsed` в `run.completed` и UI).
  - Внешний провайдер защищён двухуровневым лимитом в Redis (`LLM_DAILY_LIMIT_PER_IP` + дневная квота воркспейса).
- **Гибридный поиск по регламентам (`pgvector` HNSW + FTS, RRF) и выравнивание эмбеддингов:** `search_runbooks` объединяет ранжирование по косинусному расстоянию (`pgvector` HNSW) и полнотекстовый поиск PostgreSQL (`to_tsvector` / GIN) через Reciprocal Rank Fusion (`1 / (60 + rank)`).
  - `prisma/seed.ts` (а также ручная переиндексация `pnpm --filter @finops/api runbooks:reindex` / `--reindex-runbooks`) и рантайм `search_runbooks` используют единый конвейер эмбеддингов, чтобы векторы регламентов и запросов всегда находились в одном пространстве.
  - Перед поиском `search_runbooks` лениво выравнивает векторы воркспейса (`ensureRunbookEmbeddingsAligned`) и кэширует активную сигнатуру в памяти и Redis (`rag:runbook-embedding-signature:<workspaceId>`). При смене модели или переключении режима чанки автоматически пересчитываются, а при сбое внешнего API или в `demo`-режиме срабатывает безопасный fallback на **zero-cost детерминированные эмбеддинги** (FNV-1a по токенам и триграммам).

Подробная схема модулей и потоков данных описана в [ARCHITECTURE.md](./ARCHITECTURE.md).
