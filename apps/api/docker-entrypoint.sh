#!/bin/sh
set -eu

echo "[api] Running Prisma migrations..."
node /app/apps/api/node_modules/prisma/build/index.js migrate deploy --schema=/app/apps/api/prisma/schema.prisma

if [ "${AUTO_SEED:-false}" = "true" ]; then
  echo "[api] Running idempotent demo seed (52 000 transactions)..."
  (cd /app/apps/api && /app/apps/api/node_modules/.bin/tsx prisma/seed.ts)
fi

echo "[api] Starting NestJS API..."
exec node /app/apps/api/dist/main.js
