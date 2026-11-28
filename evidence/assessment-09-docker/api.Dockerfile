# EduSphere API + worker image (same code, different command). Build context = repository root.
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace apps/api --include-workspace-root

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY apps/api ./apps/api
COPY database ./database
COPY docs/api ./docs/api
# tsx runs the TypeScript sources directly (documented trade-off in DECISIONS.md); non-root user for least privilege
RUN mkdir -p /app/storage && chown -R node:node /app/storage
USER node
EXPOSE 4010
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:4010/health || exit 1
CMD ["node", "node_modules/tsx/dist/cli.mjs", "apps/api/src/server.ts"]
