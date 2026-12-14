# FinOps Copilot

[![CI](https://github.com/Arladnice/finops-copilot/actions/workflows/ci.yml/badge.svg)](https://github.com/Arladnice/finops-copilot/actions/workflows/ci.yml)

**FinOps Copilot** — B2B SaaS-платформа продуктовой и финансовой аналитики на **52 000+ транзакциях** с AI-агентом расследования аномалий, SSE-стримингом шагов, гибридным `pgvector`-поиском по регламентам, асинхронным экспортом через **BullMQ**, **RBAC** и OpenAPI-документацией.

- **Live Demo:** https://finops-copilot-smoky.vercel.app
- **Swagger / OpenAPI:** https://finops-copilot-api.onrender.com/api/docs
- **API Healthcheck:** https://finops-copilot-api.onrender.com/api/health

> Бэкенд размещён на бесплатном тарифе Render, поэтому после 15 минут простоя первый запрос может занять ~30–50 секунд на пробуждение контейнера.

### Интерфейс

![Дашборд KPI, динамика и аномалии](./docs/screenshots/dashboard-overview.png)
![Виртуализированная таблица, экспорт CSV и AI Copilot (SSE)](./docs/screenshots/copilot-and-table.png)

---

## Основные возможности

1. **Авторизация и RBAC:** вход по email/паролю или быстрый выбор демо-роли (`OWNER`, `ANALYST`, `VIEWER`) с переключением ролей в шапке (`VIEWER` получает `403` на запуск AI-агента, экспорт CSV и чтение `AuditLog`).
2. **Аналитика и детектор аномалий:** сид на **52 000 транзакций** за 90 дней включает заложенные инциденты (всплеск `3ds_challenge_timeout` / `gateway_504` в EU `ENTERPRISE` и рост возвратов `Pro Monthly`). С карточки аномалии можно сразу запустить расследование агентом.
3. **AI Copilot (`@Sse()` + `AbortController`):** пошаговая трассировка `query_revenue_metrics → detect_anomalies → search_runbooks (pgvector + FTS) → emit_widget`, рендер сгенерированного графика/таблицы, потоковый вывод ответа и отмена запроса кнопкой «Остановить».
4. **Виртуализированная таблица и экспорт CSV (BullMQ):** фильтрация, поиск и сортировка синхронизированы с URL (`?status=FAILED&segment=ENTERPRISE`), строки виртуализированы через TanStack Table + Virtual, а экспорт вынесен в фоновую очередь BullMQ с прогрессом и скачиванием файла.
5. **OpenAPI / Swagger:** интерактивная документация API доступна на [finops-copilot-api.onrender.com/api/docs](https://finops-copilot-api.onrender.com/api/docs) (локально — `http://localhost:4000/api/docs`).

---

## Технологический стек

- **Frontend (`apps/web`):** Next.js 16 (App Router, SSR/RSC), React 19, TypeScript (strict), Tailwind CSS v4, TanStack Table v8 + TanStack Virtual, модульная структура (`app/` + `src/{widgets,features,entities,shared}`).
- **Backend (`apps/api`):** NestJS, Prisma + PostgreSQL (`pgvector` HNSW + GIN FTS), Redis (`ioredis`), **BullMQ** (очередь асинхронного CSV-экспорта с cursor-пагинацией), нативный `@Sse()`, OpenAPI Swagger (`/api/docs`).
- **Shared (`packages/shared`):** единые `Zod`-контракты DTO, ACL-мапперы, схемы SSE-событий, экспорта и аргументов AI-инструментов.
- **Качество и тесты:** type-aware ESLint (`eslint-plugin-boundaries`, `naming-convention`), Dependency Cruiser, React Doctor (`100/100`), Prettier, Husky + lint-staged + Commitlint (Russian Conventional Commits), Vitest, Playwright E2E (`@smoke`, `@critical`, `@regression`).

---

## Ключевые инженерные решения

- **Prisma + явный `$queryRaw`:** CRUD и миграции идут через Prisma, а тяжёлые агрегации KPI/таймсерий, расчёт аномалий и гибридный поиск `pgvector + ts_rank_cd` — через параметризованный SQL с составными индексами и кэшем в Redis (TTL 60s).
- **Робастный детектор аномалий (Median + MAD):** вместо обычного среднего и σ используется медиана и MAD (`1.4826 * MAD`), чтобы многодневный инцидент не «размывал» сам себя в 14-дневном окне, а неполные текущие сутки UTC не давали ложных `revenue_drop`.
- **Single-flight ротация refresh-токенов:** пароли хешируются через `crypto.scrypt` (`timingSafeEqual`), refresh-токены одноразово ротируются в Redis, а фронтенд-клиент объединяет параллельные `401`-запросы за одним запросом `/auth/refresh`.
- **Фоновый экспорт через BullMQ без `OFFSET`:** воркер `ExportsProcessor` читает транзакции курсорными батчами по 2 000 строк (`O(N)`), защищает CSV от formula injection и хранит готовый файл в Redis с TTL 15 минут.
- **Строгие границы слоёв:** `dependency-cruiser` и `eslint-plugin-boundaries` запрещают циклические зависимости и обратные импорты (`shared <- entities <- features <- widgets <- app`).

---

## Быстрый старт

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

Полный запуск в контейнерах (production-сборка + Caddy HTTPS, см. [DEPLOY.md](./DEPLOY.md)):

```powershell
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

### Демо-аккаунты (после `prisma:seed`)

Пароль для всех демо-пользователей: `FinopsDemo123!`

| Email                | Роль      | Доступ                                                                                   |
| -------------------- | --------- | ---------------------------------------------------------------------------------------- |
| `owner@finops.dev`   | `OWNER`   | Полный доступ: аналитика, аудит, BullMQ-экспорт, AI Copilot                              |
| `analyst@finops.dev` | `ANALYST` | Аналитика, аудит, BullMQ-экспорт, запуск и отмена AI Copilot                             |
| `viewer@finops.dev`  | `VIEWER`  | Только чтение дашбордов и таблицы (`POST /runs`, `POST /exports`, `/audit-logs` → `403`) |

---

### Настройка LLM-провайдера

Бэкенд работает через единый OpenAI-compatible клиент (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`):

- `LLM_MODE=demo` — режим по умолчанию с реальными SQL/RAG-вызовами в PostgreSQL и детерминированным SSE-стримом (работает без внешних API-ключей).
- `LLM_MODE=openai_compatible` — подключение к локальному серверу (Ollama / vLLM / LM Studio, например `http://localhost:11434/v1`) или любому облачному OpenAI-compatible API с rate-limit в Redis.

Подробная схема модулей описана в [ARCHITECTURE.md](./ARCHITECTURE.md).
