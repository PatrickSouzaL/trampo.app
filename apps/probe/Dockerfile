# Imagem da sonda do HITL-047 parte 3 (S-5b; runbook hospedagem-s5 §6). Construída a partir desta pasta:
#   docker build -t trampo-sonda apps/probe
# A imagem node na versão do CI, presa por digest; só o src (TypeScript que o Node roda direto, sem build e sem
# dependência); usuário sem privilégio; 0.0.0.0 na PORT. Nenhuma variável, chave ou URL do projeto.
FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c
ENV NODE_ENV=production PORT=8080
WORKDIR /sonda
COPY src/probe-server.ts src/main.ts ./src/
USER node
EXPOSE 8080
CMD ["node", "src/main.ts"]
