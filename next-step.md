# Próximo passo: o PR do 31º ciclo (6 checks, o polimento do MVP), a validação visual pelo humano e o fechamento do MVP no real (o 1º deploy pelo CI, a 1ª análise real); depois, o bloco E do HITL-046 ou a operação em nuvem

> **Última entrega, sessão 53 (2026-12-16):** o 30º ciclo fechado (PR #48 em `a00685b`, os 6 checks verdes, o `e2e-csp` o 3º de 3 e agora obrigatório); o `AGENTS.md` com o Lean DevSecOps (`bd60e6b`); o `deploy` esperando o `e2e-csp` (`05fbcad`); o polimento visual e de UX do portal (`38b382c`) e do painel da extensão (`2986a32`); a triagem de dependências sem nada alcançável em produção; o HITL-065 com B. Detalhes no `SESSION-LOG`; cuidados no `TRILHAS.md` (cuidado 59 novo).

## Pendências do humano

- **HITL-037, 31º ciclo:** os commits da sessão 53 já estão no `spike/s1-extraction`. Abra o PR para o `master`, confira os **6** checks e mergeie com merge commit. Esperado: o `test` com **9.612** (ci-policy 530, portal 802, o resto igual), o `db` com **252** e o `e2e-csp` com 10 passed. No run do `master`, o `deploy` fica em *Waiting* (agora depois dos 6): **rejeite**, a menos que queira fazer já o 1º deploy pelo CI (o item abaixo). Se um job cair, cole só o nome do job, do passo e a linha do erro. Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§4 a §6).
- **HITL-066 (nova, depois do merge):** a validação visual do portal (computador e celular) e do painel da extensão, 15 a 20 minutos. Runbook `validacao-visual-mvp.md`.
- **HITL-056 §B6 (divergência registrada):** você declarou as Partes A e B prontas; pelo GitHub, as 4 variáveis do Environment existem (o §B4), mas o 1º deploy pelo CI ainda não aconteceu (todos os `deploy` foram rejeitados). Quando quiser o deploy real, aprove o `deploy` de um merge e confira o digest e o `/health`. Runbook `secret-manager-wif.md` §B6.
- **HITL-052 (o resto):** a 1ª análise real, a avaliação e o E1, depois do deploy. Runbook `deploy-real.md` §7. **A API hospedada gasta a cota real do LLM.**
- **HITL-059 (o resto):** as duas métricas e as duas políticas de alerta, depois de um deploy da API com a B4. Runbook `alertas-observabilidade.md` §2.
- **HITL-062 (observação):** o Renovate segue sem a 1ª execução, com o repositório selecionado; nada a fazer agora (a triagem manual cobre).
- **HITL-058 (o resto):** as variáveis do contato no portal e o D-B0a-1 depois da revisão jurídica. Runbook `privacidade-provedores.md` §3 e §4.
- **HITL-054 (quando quiser, sem publicar):** o rascunho da extensão nas duas lojas. Runbook `loja-extensao.md` (§1, §4 e §5).
- **Lembrete 2027-03 (HITL-065 B):** as três taxas de câmbio (números, data e fonte) para a revisão trimestral. Runbook `cambio-ao-vivo.md` §6.
- **Modo portfólio:** a cobrança (B1) e o Supabase Pro (B0b) seguem parados até você dizer o contrário.

Responda só com sim/não, conforme/diverge, números, letras e códigos de achado.

## Próximo prompt

```text
HITL-037 (31º ciclo): PR aberto e mergeado com os 6 checks verdes, e o deploy do master <rejeitado | aprovado> (a equipe confere número, logs e SHA via gh na Etapa 0).
HITL-066: portal <conforme | diverge: item>, celular <conforme | diverge: item>, painel <conforme | diverge: item>, foco <conforme | diverge>.
HITL-056 §B6: deploy_ci_aprovado <sim | não>, digest_confere <sim | não>, health <200 | outro>.
HITL-052: <pendente | 1ª análise real feita: conforme | diverge>.
HITL-059: linha_alerta <sem_deploy | ok>, metricas <n>, politicas <n>.
HITL-058: contato_configurado <sim | não>.
HITL-054: <pendente | rascunho criado>.
Modo portfólio: mantido.
Estação: compartilhada (o padrão: Portão Híbrido).
Modo batelada prolongada (Nível Verde/Amarelo): autorizado encadear as Etapas 1 a 4 abaixo, em custo zero estrito e sem tocar painéis externos, respeitando o freio de contexto (~75%) para sempre garantir o Portão Final e a Fase 4 completos.
Push do spike/s1-extraction: autorizado no fim de cada etapa (depois do git fetch e do prepush.sh com "PORTAO: ok").

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]), sigam o AGENTS.md (Lean DevSecOps: Sincronização Enxuta, Executor-First, Mutação Direcionada, DoD Proporcional), em batelada de etapas atômicas, com checkpoint no STATE.md e um commit atômico + push por etapa, sob o Portão Híbrido (§4.5).

ETAPA 0: sincronização e fechamento do 31º ciclo [ORCHESTRATOR] + [QA_EVALS]
- Busca de " (" e de .tmp.drive* (o backup do cofre no Google Drive é intencional), git fsck, git fetch, gh pr list --state all --limit 3, o ruleset do master (os 6 checks) e o Environment production pela API (só leitura, só nomes).
- O PR do 31º ciclo pelos logs (ci_counts.py): test 9.612 (ci-policy 530, portal 802), db 252, e2e-csp 10 passed; o deploy do master (rejeitado, ou aprovado: então os passos executados, o digest e a revisão servida, sem copiar URL nem ids para o repositório).
- Registrar no cofre antes do código: HITL-037 (31º fechado), HITL-066 (as respostas), HITL-056 §B6 e HITL-052 conforme as respostas.

ETAPA 1: correções do 31º ciclo e os ajustes visuais do HITL-066 [DEV] + [QA_EVALS] + [APPSEC]
- Se um job do 31º ciclo caiu, corrigir primeiro (cuidado 56).
- Cada "diverge" do HITL-066 vira um ajuste visual (Nível Verde): só CSS/classes/marcação, sem "use client", sem style=, sem mudar rota, campo, aviso, CSRF/Origin, next.config.ts, proxy.ts, o protocolo trampo/sidepanel/v1, o manifest.json nem o panel-csp.ts; ler antes as asserções de HTML e os localizadores dos E2E (cuidado 59).
- Portão Híbrido só nos pacotes mexidos (build, typecheck, lint, test --maxWorkers=2; o E2E do pacote no Edge, 1 rodada, em primeiro plano) + lint:deps; commit atômico e push (PORTAO: ok).

ETAPA 2: o QA-03 do session.test.ts [QA_EVALS] + [DEV]
- Na sessão 53, o caso "cookie do fluxo ausente, adulterado, de outra finalidade ou vencido: sem rede" do apps/web-portal/test/unit/session.test.ts caiu 1 vez na suíte cheia e passou 2 de 2 isolado. Medir (5 rodadas da suíte do portal em série, --maxWorkers=2), achar a dependência de relógio ou de carga e corrigir o teste sem afrouxar a prova (padrão QA-03; nenhuma mudança no session.ts sem a causa medida). Se não reproduzir em 5, registrar no BACKLOG e seguir.

ETAPA 3: F1-OPS-02, o lote de dependências (Nível Amarelo, só se a triagem mandar) [APPSEC] + [DEV]
- Repetir pnpm audit --prod, pnpm audit e pnpm outdated -r (só leitura). Pela regra do ADR-001 §10.2: o cross-spawn >= 7.1.1 por overrides exato e comentado no pnpm-workspace.yaml (higiene da estação Windows; versão com mais de 2 semanas), e os patches de produção (fastify, jose, react/react-dom, @fastify/type-provider-zod) para a versão mais nova com mais de 2 semanas; o next 16.5 só com as notas lidas e um item próprio. Portão Híbrido em todos os pacotes afetados pelo lockfile (os que importam o pacote subido), lint:deps e prepush.sh; a triagem escrita no ADR-001 §10.2 antes do commit.

ETAPA 4: o fechamento do MVP no papel [ORCHESTRATOR] + [SCRIBE]
- Com o HITL-056 §B6 e o HITL-052 respondidos, escrever o checklist de "MVP fechado" no STATE.md (o que está no ar, o que foi provado no real, o que falta) e decidir a próxima frente: o bloco E do HITL-046 (deploy-real.md §7) ou a operação em nuvem (alertas da B4, HITL-059). Sem código novo se nada estiver destravado; sem tocar em painel.

Restrições da sessão:
- Custo zero estrito: nada gasta cota de LLM nem toca em infraestrutura real (Supabase real, Cloud Run, Vercel, GCP, GitHub Settings/Rulesets/Environments).
- Portão Híbrido (AGENTS.md §4.5): na estação, testes só nos pacotes alterados, sem supabase start, sem test:db local e sem turbo test do monorepo inteiro. O CI do PR do 32º ciclo faz a regressão completa.
- Repositório público: zero caminhos locais, hosts reais (*.run.app, *.vercel.app, chromiumapp), e-mails ou segredos. Push sempre condicionado a prepush.sh com "PORTAO: ok", sem --force.
- Freio de contexto (AGENTS.md §4.4): avaliar antes das Etapas 2, 3 e 4; se >= 75%, encerrar novas etapas e executar o Portão Final + Fase 4.

PORTÃO FINAL E FASE 4 [SCRIBE]
- Portão Híbrido nos pacotes alterados + pnpm lint:deps + prepush.sh (PORTAO: ok).
- STATE.md e SESSION-LOG.md (append-only) sempre; HITL-QUEUE.md (037 no 32º ciclo com os números esperados), BACKLOG.md e TRILHAS.md.
- DoD Proporcional: check_map.py, publish_docs.py (+ gitleaks dir docs + scan_public.py) e README.md só se houver arquivo novo em src/, ADR/emenda relevante ou mudança no número de testes; reescrever o next-step.md.
```
