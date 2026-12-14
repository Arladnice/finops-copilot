# Деплой FinOps Copilot на VPS (Docker Compose + Caddy)

Production-стек состоит из 5 контейнеров в [docker-compose.prod.yml](./docker-compose.prod.yml):

- `postgres` (`pgvector/pgvector:pg16`) — закрыт во внутренней сети Docker;
- `redis` (`redis:7-alpine`, AOF) — кэш аналитики, ротация refresh-токенов, квоты и очередь `BullMQ`;
- `api` (NestJS) — при старте автоматически применяет `prisma migrate deploy` и идемпотентный `seed` (`AUTO_SEED=true`);
- `web` (Next.js 16) — ходит в API по относительному пути `/api` (same-origin без проблем с CORS);
- `caddy` (`caddy:2-alpine`) — проксирует `/api/*` с `flush_interval -1` (для мгновенного SSE-стриминга) и автоматически выпускает TLS-сертификат Let's Encrypt при указании домена.

## Минимальные требования к VPS

- Ubuntu 22.04 / 24.04, **2 vCPU**, **2–4 ГБ RAM** (для сборки Next.js/NestJS и работы PostgreSQL + 52k строк), 20 ГБ SSD.
- Открытые порты: `22` (SSH), `80` (HTTP), `443` (HTTPS).

---

## Пошаговый запуск на Ubuntu VPS

### 1. Установите Docker и Docker Compose plugin

```bash
sudo apt update
sudo apt install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
newgrp docker
```

### 2. Склонируйте репозиторий и создайте `.env.prod`

```bash
git clone https://github.com/Arladnice/finops-copilot.git
cd finops-copilot
cp .env.prod.example .env.prod
```

Сгенерируйте случайные секреты и пропишите домен (или оставьте `:80` для работы по IP):

```bash
sed -i "s|replace-with-strong-db-password|$(openssl rand -hex 20)|" .env.prod
sed -i "s|replace-with-random-access-secret|$(openssl rand -hex 32)|" .env.prod
sed -i "s|replace-with-random-refresh-secret|$(openssl rand -hex 32)|" .env.prod
```

Если у вас есть домен (с настроенной A-записью на IP сервера), откройте `.env.prod` (`nano .env.prod`) и укажите:

```dotenv
SITE_ADDRESS="finops.yourdomain.ru"
CORS_ORIGIN="https://finops.yourdomain.ru"
```

### 3. Поднимите production-стек

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

При первом запуске `api` автоматически прогонит миграции Prisma и засеет 52 000 транзакций (~15–20 секунд). Проверить статус можно командой:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod ps
docker compose -f docker-compose.prod.yml --env-file .env.prod logs -f api
```

После запуска доступны:

- **Веб-приложение:** `https://finops.yourdomain.ru/` (или `http://<IP_СЕРВЕРА>/`)
- **Swagger OpenAPI:** `https://finops.yourdomain.ru/api/docs`
- **Healthcheck:** `https://finops.yourdomain.ru/api/health`

---

## Обновление после новых коммитов

```bash
cd finops-copilot
git pull origin main
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

---

## Бесплатный облачный деплой (Neon + Redis Cloud + Render + Vercel)

Если VPS нет, проект можно развернуть бесплатно без привязки банковской карты, распределив компоненты по 4 управляемым сервисам (вход через GitHub):

| Компонент                   | Сервис                               | Назначение                                                                 |
| --------------------------- | ------------------------------------ | -------------------------------------------------------------------------- |
| **PostgreSQL + `pgvector`** | **Neon** (Free)                      | Основная БД (52k транзакций занимают ~25 МБ) и векторный индекс `pgvector` |
| **Redis**                   | **Redis Cloud** (Free, 30 МБ)        | Кэш аналитики, ротация refresh-токенов, квоты и очередь `BullMQ`           |
| **Backend (`apps/api`)**    | **Render** (Free Docker Web Service) | NestJS API, Swagger (`/api/docs`), SSE-стриминг и воркер `BullMQ`          |
| **Frontend (`apps/web`)**   | **Vercel** (Hobby)                   | Next.js 16 App Router                                                      |

### 1. База данных: Neon

1. Зарегистрируйтесь на [neon.tech](https://neon.tech) и создайте проект с **PostgreSQL 16** (расширение `pgvector` доступно из коробки).
2. В разделе **Connection Details** переключите режим с `Pooled connection` на **Direct connection** (в строке подключения **не должно быть `-pooler`** — прямое подключение необходимо для корректной работы `prisma migrate deploy` и advisory locks).
3. Скопируйте строку вида `postgresql://...?sslmode=require` — это ваш `DATABASE_URL`.

### 2. Кэш и очередь BullMQ: Redis Cloud

1. Зарегистрируйтесь на [redis.io/cloud](https://redis.io/cloud) (или `app.redislabs.com`) и создайте бесплатную подписку (30 МБ).
2. При создании базы (или в её настройках) выберите политику вытеснения **No eviction (`noeviction`)**, чтобы Redis не удалял ключи задач `BullMQ`.
3. Скопируйте **Public endpoint** (`host:port`) и пароль пользователя `default` и соберите `REDIS_URL`:
   - без TLS: `redis://default:<PASSWORD>@<PUBLIC_ENDPOINT>`
   - с TLS: `rediss://default:<PASSWORD>@<PUBLIC_ENDPOINT>`

### 3. Backend (`apps/api`): Render

1. Зайдите на [render.com](https://render.com) через GitHub.
2. Нажмите **New +** → **Blueprint** и выберите репозиторий `finops-copilot` (параметры подтянутся из [render.yaml](./render.yaml)), либо создайте вручную **Web Service** с типом **Docker**:
   - **Dockerfile Path:** `./apps/api/Dockerfile`
   - **Docker Context:** `.`
   - **Health Check Path:** `/api/health`
3. Заполните переменные окружения:
   - `DATABASE_URL` — Direct connection URL из Neon;
   - `REDIS_URL` — строка подключения из Redis Cloud;
   - `CORS_ORIGIN` — временно `http://localhost:3000` (после деплоя Vercel замените на домен фронтенда);
   - `JWT_ACCESS_SECRET` и `JWT_REFRESH_SECRET` — сгенерируются автоматически в Blueprint (или задайте случайные строки вручную);
   - `AUTO_SEED=true`, `DEMO_SEED_PASSWORD=FinopsDemo123!`, `LLM_MODE=demo`, `LLM_DAILY_LIMIT_PER_IP=5`.
4. Запустите деплой и дождитесь статуса **Live**. Первый старт с `AUTO_SEED=true` займёт ~20–40 секунд на применение миграций Prisma и сидирование 52 000 транзакций.

> [!NOTE]
> На бесплатном тарифе Render сервис засыпает после 15 минут без входящих запросов. Первый запрос после сна пробуждает контейнер за ~30–50 секунд.

### 4. Frontend (`apps/web`): Vercel

1. Зайдите на [vercel.com](https://vercel.com) через GitHub, нажмите **Add New → Project** и выберите `finops-copilot`.
2. В настройках проекта укажите **Root Directory:** `apps/web` (команды установки и сборки подхватятся автоматически из [apps/web/vercel.json](./apps/web/vercel.json)).
3. В разделе **Environment Variables** добавьте:
   - `NEXT_PUBLIC_API_URL` = `https://<ваш-сервис>.onrender.com/api`
4. Нажмите **Deploy** и скопируйте итоговый URL вида `https://<ваш-проект>.vercel.app`.
5. Вернитесь в настройки Render → **Environment**, обновите `CORS_ORIGIN` на `https://<ваш-проект>.vercel.app` (без слеша на конце; несколько доменов можно указать через запятую) и сохраните изменения.
