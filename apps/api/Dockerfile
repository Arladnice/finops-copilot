FROM node:22-alpine AS base
WORKDIR /app
RUN apk add --no-cache openssl && corepack enable

FROM base AS builder
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/api/package.json apps/api/tsconfig.json apps/api/nest-cli.json ./apps/api/
COPY apps/api/prisma ./apps/api/prisma
RUN pnpm install --frozen-lockfile

COPY packages/shared/src ./packages/shared/src
COPY apps/api/src ./apps/api/src

RUN pnpm --filter @finops/shared build \
  && pnpm --filter @finops/api prisma:generate \
  && pnpm --filter @finops/api build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache openssl wget \
  && mkdir -p /app/packages/shared /app/apps/api \
  && chown -R node:node /app

COPY --chown=node:node --from=builder /app/package.json /app/pnpm-workspace.yaml /app/pnpm-lock.yaml ./
COPY --chown=node:node --from=builder /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --chown=node:node --from=builder /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --chown=node:node --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --chown=node:node --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --chown=node:node --from=builder /app/apps/api/node_modules ./apps/api/node_modules
COPY --chown=node:node --from=builder /app/apps/api/prisma ./apps/api/prisma
COPY --chown=node:node --from=builder /app/apps/api/src ./apps/api/src
COPY --chown=node:node --from=builder /app/apps/api/dist ./apps/api/dist
COPY --chown=node:node apps/api/docker-entrypoint.sh /app/apps/api/docker-entrypoint.sh

RUN sed -i 's/\r$//' /app/apps/api/docker-entrypoint.sh \
  && chown node:node /app/apps/api/docker-entrypoint.sh \
  && chmod 755 /app/apps/api/docker-entrypoint.sh

USER node

EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-${API_PORT:-4000}}/api/health" >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/app/apps/api/docker-entrypoint.sh"]
