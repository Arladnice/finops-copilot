# FinOps Copilot

B2B SaaS-платформа продуктовой и финансовой аналитики с AI-агентом расследования аномалий, SSE-стримингом шагов, RBAC и виртуализированными таблицами на **50 000+ транзакций**.

## Стек

- **Frontend (`apps/web`):** Next.js (App Router, SSR/RSC), React 19, TypeScript, Tailwind CSS, модульная структура (`app/` + `src/{widgets,features,entities,shared}`).
- **Backend (`apps/api`):** NestJS, Prisma + PostgreSQL (`pgvector`), Redis (`BullMQ`), нативный `@Sse()` стриминг.
- **Shared (`packages/shared`):** общие `Zod`-контракты, ACL-мапперы, схемы SSE-событий и параметров AI-инструментов.
- **Качество и тесты:** type-aware ESLint (`boundaries` + `naming-convention`), Prettier, Husky + Commitlint (Russian Conventional Commits), Dependency Cruiser, Vitest, Playwright (`@smoke`, `@critical`, `@regression`).

## Быстрый старт

```powershell
# 1. Зависимости
pnpm install

# 2. Переменные окружения
Copy-Item .env.example .env

# 3. Инфраструктура (PostgreSQL pgvector + Redis)
docker compose up -d postgres redis

# 4. Запуск в режиме разработки
pnpm dev
```

### Локальный LLM на RTX 5070 Ti / бесплатный облачный провайдер

Бэкенд работает через единый OpenAI-compatible клиент (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`):

- `LLM_MODE=demo` — безопасный режим с реальными SQL/RAG-вызовами в PostgreSQL и детерминированным SSE-стримом (для публичного демо без расхода бюджета).
- `LLM_MODE=openai_compatible` — подключение к локальной Ollama/vLLM/LM Studio (`http://localhost:11434/v1`) или бесплатному облачному OpenAI-compatible API с rate-limit в Redis.

Подробная архитектура описана в [ARCHITECTURE.md](./ARCHITECTURE.md).
