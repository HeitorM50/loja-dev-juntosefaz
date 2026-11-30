# Estágio de build: instala dependências, gera Prisma Client, compila TypeScript e remove o que é só de desenvolvimento
FROM node:22-slim AS builder

RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Remove as dependências de desenvolvimento (testes, lint, Playwright): a imagem leva só o que roda.
# prisma (migrações) e tsx (seed) são dependências de produção porque rodam na subida do container.
RUN npm prune --omit=dev

# Estágio de execução: imagem enxuta rodando com usuário não-root
FROM node:22-slim AS runner

RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/prisma ./prisma
# O seed (prisma/seed.ts, rodado com tsx na subida) importa estes dois arquivos
COPY --chown=node:node src/config/demo.ts src/config/flags.ts ./src/config/
COPY --chown=node:node src/views ./src/views
COPY --chown=node:node public ./public
COPY --chown=node:node storage ./storage
# Especificação OpenAPI usada pela página /api/docs
COPY --chown=node:node docs/openapi.yaml ./docs/openapi.yaml

USER node

EXPOSE 3000

CMD ["node", "dist/server.js"]
