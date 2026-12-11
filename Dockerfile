# --- Build Stage ---
FROM node:20-slim AS builder

WORKDIR /app

COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund

COPY . .

# --- Production Stage ---
FROM node:20-slim

ENV NODE_ENV=production
ENV NPM_CONFIG_PRODUCTION=true
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
ENV NPM_CONFIG_AUDIT=false
ENV NPM_CONFIG_FUND=false

RUN groupadd -r nodejs && \
    useradd -r -g nodejs -d /home/nodejs -m -s /bin/false nodejs && \
    mkdir -p /app && chown nodejs:nodejs /app

WORKDIR /app

COPY --from=builder --chown=nodejs:nodejs /app/package*.json ./
COPY --from=builder --chown=nodejs:nodejs /app/node_modules ./node_modules
COPY --chown=nodejs:nodejs server.js ./server.js
COPY --chown=nodejs:nodejs src ./src
COPY --chown=nodejs:nodejs public ./public

USER nodejs

ENV NODE_OPTIONS="--max-old-space-size=2048"
ENV NODE_NO_WARNINGS=1

EXPOSE 3000

# Node 20 has a built-in fetch, so no curl (and no apt) is required.
HEALTHCHECK --interval=30s \
            --timeout=10s \
            --start-period=30s \
            --retries=3 \
            CMD node -e "fetch('http://127.0.0.1:3000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
