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
