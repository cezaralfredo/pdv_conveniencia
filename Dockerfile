# syntax=docker/dockerfile:1

# ─── Stage 1: Build (Frontend Vite + Prisma Client) ──────────────────────────
FROM node:22-bookworm-slim AS builder

RUN apt-get update && \
    apt-get install -y --no-install-recommends openssl ca-certificates && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Pula download de binários pesados de Desktop/Testes (~300 MB) desnecessários no servidor
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

COPY package.json package-lock.json ./
COPY prisma ./prisma/

RUN npm ci

COPY . .

# Gera Prisma Client + bundle otimizado do Vite em /app/dist
RUN npm run build && npm cache clean --force


# ─── Stage 2: Runtime (Express + Socket.io + Static SPA) ─────────────────────
FROM node:22-bookworm-slim AS runner

RUN apt-get update && \
    apt-get install -y --no-install-recommends openssl ca-certificates tini gosu && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3001 \
    TZ=America/Sao_Paulo

# Mantém node_modules completo do builder pois `prisma` e `@prisma/client`
# residem em devDependencies no package.json original e `prisma db push` roda no boot
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/prisma ./prisma
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/server.js ./server.js
COPY --from=builder --chown=node:node /app/server ./server
COPY --from=builder --chown=node:node /app/shared ./shared
COPY --from=builder --chown=node:node /app/releases ./releases
COPY --from=builder --chown=node:node /app/scripts ./scripts

RUN mkdir -p /app/uploads/.img-cache && chown -R node:node /app/uploads

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/version').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]

# Ajusta permissão do volume /app/uploads (mesmo em bind-mount) e executa como usuário `node`
CMD ["sh", "-c", "mkdir -p /app/uploads/.img-cache && chown -R node:node /app/uploads && exec gosu node sh -c './node_modules/.bin/prisma db push --skip-generate && exec node server.js'"]
