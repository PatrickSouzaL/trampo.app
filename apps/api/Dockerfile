# Imagem da API para o Cloud Run (S-5b; ADR-030 D7 e §8.2 D7, condição 8). Construída da raiz do repositório:
#   docker build -f apps/api/Dockerfile -t trampo-api .
# O contexto passa pelo .dockerignore da raiz (lista positiva: nenhum .env, teste, cofre ou node_modules da estação).
# - a imagem node na versão exata do CI (24.22.1), presa pelo digest do índice multi-arquitetura;
# - o pnpm da raiz (packageManager com sha512, conferido pelo corepack), install com o lockfile congelado;
# - pnpm deploy --legacy --prod do @trampo/api (o modo sem injeção, que não muda o workspace nem o lockfile): na
#   imagem final, só o dist, o package.json e o node_modules de produção (o minimatch, o ESLint e o TypeScript ficam
#   no estágio de build; a varredura do CI confere pela lista de pacotes);
# - usuário sem privilégio (node, uid 1000), arquivos do root e só de leitura para ele;
# - o contrato do Cloud Run (F17): 0.0.0.0 na PORT (8080 por padrão). Nenhuma variável do projeto entra na imagem:
#   tudo vem do serviço no deploy (runbook hospedagem-s5).
FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c AS build
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /repo
COPY . .
RUN corepack enable \
  && pnpm install --frozen-lockfile --filter "@trampo/api..." \
  && pnpm --filter @trampo/contracts run build \
  && pnpm --filter @trampo/api run build \
  && pnpm --filter @trampo/api deploy --legacy --prod /out

FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
WORKDIR /app
COPY --from=build /out/package.json ./package.json
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
