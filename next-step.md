# Próximo passo: fechar o 34º ciclo pelo CI (a 1ª migration da identificação no job `db`), o `jose` 6.3.1 e a fatia 3 do ADR-037 (a API grava e lê o histórico novo), com o HITL da migration no projeto real

> **Última entrega, sessão 57 (2026-12-21):** o 33º ciclo fechado pelo GitHub (o PR #51, a 1ª ociosidade do painel no CI, o deploy verde na 1ª tentativa); o `AGENTS.md` com o Fastify 5.12.9 (`555f371`); o ADR-037 aceito, com a T73 e o SR-35 no threat model; a fatia 1, o contrato da identificação (`e0bfbec`); a fatia 2, a migration com os `check` e o aceite versionado (`bbef531`), provada num Postgres isolado e a provar no job `db` do PR. O detalhe está no `SESSION-LOG.md`.

## Pendências do humano

- **HITL-037, 34º ciclo:** abra o PR do `spike/s1-extraction` (runbook `publicar-branch-pr.md`). Confira os **6** checks: o `test` com **9.770** (contratos **901**, sonda 30, ci-policy 563, API 4.864, evals 111, extensão 2.497, portal 804), o `db` com **269** (a 1ª execução da migration nova e dos 17 testes da identificação), o `e2e-csp` com 12 e o `image` igual. No run do `master`, o `deploy` fica em *Waiting*: a API não muda de comportamento (aprovar ou rejeitar dá no mesmo). **Não aplique a migration nova no projeto real ainda:** ela vira um HITL próprio na próxima sessão.
- **HITL-056 (opcional, sim/não):** o vínculo antigo do WIF removido. Runbook `secret-manager-wif.md` (§B3 e a nota do §B6).
- **HITL-059:** o §2 dos alertas, destravado desde o deploy de 2026-12-16 (há outros dois desde então). Runbook `alertas-observabilidade.md` §2.
- **HITL-046 (E1):** os demais itens do bloco E. Runbook `spike-s3.md`.
- **HITL-054:** o rascunho da Chrome Web Store (a taxa), quando você sair do modo portfólio. Runbook `loja-extensao.md` §1.
- **HITL-058:** as variáveis do contato no portal e o D-B0a-1 depois da revisão jurídica. Runbook `privacidade-provedores.md` §3 e §4.
- **Lembrete 2027-03 (HITL-065 B):** as três taxas de câmbio (números, data e fonte). Runbook `cambio-ao-vivo.md` §6.

Responda só com sim/não, conforme/diverge, números, letras e códigos de achado.

## Próximo prompt

```text
HITL-037 (34º ciclo): <PR aberto e mergeado com os 6 checks verdes | PR aberto, check X caiu | PR não aberto>; deploy do master <aprovado | rejeitado | não rodou>.
HITL-056 vínculo antigo removido: <sim | depois>.
HITL-059: linha_alerta <sim | sem_deploy>, metricas <0/1/2>, politicas <0/1/2>.
HITL-058: contato_configurado <sim | não>.
HITL-054: <rascunho do Chrome criado | pendente>.
Modo portfólio: <mantido | encerrado>.
Estação: compartilhada (padrão: Portão Híbrido, AGENTS.md §4.5).
Modo batelada prolongada (Nível Verde/Amarelo): autorizado encadear as Etapas 1 a 4 abaixo em custo zero estrito, sem tocar painéis externos e sem gastar cota de LLM, respeitando o freio de contexto (~75%) para garantir o Portão Final e a Fase 4 completos.
Push do spike/s1-extraction: autorizado no fim de cada etapa (depois de git fetch e do prepush.sh com "PORTAO: ok").

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]), sigam o AGENTS.md (Lean DevSecOps, Portão Híbrido §4.5) com checkpoint no STATE.md e commit atômico + push por etapa. O último bloco do STATE.md (sessão 57) e os cuidados 60 a 62 do TRILHAS.md são leitura obrigatória antes da Etapa 1.

ETAPA 0 (curta): sincronização [ORCHESTRATOR] + [SCRIBE]
- Busca de " (" e `.tmp.drive*`, `git fsck`, `git fetch`, `gh pr list --state all --limit 3` e o PR do 34º ciclo. Pelos logs, com o `ci_counts.py`: o `test` com 9.770 (contratos 901), o `db` com **269** (o `job-identity.db.test.ts` com 17 e o `consent.db.test.ts` com o pino novo da `user_settings`), o `e2e-csp` com 12 e o `image` verde. Se o `deploy` do master rodou: o nome e a conclusão de cada passo e o número de tentativas.
- Registrar no cofre, antes do código, as respostas acima e qualquer divergência entre o prompt e o GitHub (nunca fechar um HITL pela declaração). Conferir a data da sessão para a Etapa 2.

ETAPA 1: qualquer queda do CI do 34º ciclo [DEV] + [QA_EVALS] + [APPSEC]
- Se um job caiu, é a 1ª tarefa (AGENTS §1.5). O candidato mais provável é o `db`: a 1ª execução da migration `20261221150000` no GoTrue de verdade (o `auth.uid()` de lá lê o `request.jwt.claims`), os 17 casos da identificação (o código do erro do PostgREST para o 23514, o 412 do `PT412`, o 401 do anon) e o pino da `user_settings`. Ler a asserção antes de mudar; nunca afrouxar um `check` sem a mesma mudança no contrato (o banco nunca mais estrito que o Zod, cuidado 62). Se a estação tiver RAM, reproduzir com Docker + CLI 2.120.0; senão, o Postgres isolado do cuidado 62.

ETAPA 2: o resto do F1-OPS-02 dentro da regra [APPSEC] + [DEV] + [QA_EVALS]
- A regra do ADR-001 §10.2 (emendas das sessões 53 a 57): a data pelo `npm view <pacote> time`; as notas **e as páginas dos avisos** lidas por um agente de busca web (só a conclusão volta); a triagem pelo alcance no código; o `npm view` de dependências, *peers*, *scripts* e proveniência.
- (a) `jose` 6.2.12 → 6.3.1 (elegível desde 2026-12-22): a função que resolve a chave passa a receber cópias por `structuredClone`; conferir o `createRemoteJWKSet` e o verificador da API e do portal; rodar a API e o portal inteiros.
- (b) o `semver` 7.8.6/6.3.2 por `overrides` exatos (rever a exceção do `semver@6.3.1` no `trustPolicyExclude`), só se (a) couber.
- (c) o `next` **16.5.2 ou mais nova** só se a data da sessão for depois de 2026-12-29 (as notas da 16.5.0 contra o `proxy.ts`, o `next.config.ts`, os Route Handlers, o *nonce* da CSP e as asserções de *header*; nunca `next upgrade`).
- Registro no ADR-001 §10.2; `pnpm audit --prod` antes e depois; portão nos pacotes afetados.

ETAPA 3: a fatia 3 do ADR-037 (a API), só com o `db` verde no PR do 34º ciclo [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- A ordem que o [APPSEC] exige (condição 9 do ADR-037 §4): a `/privacidade` do portal passa a dizer o que o histórico guarda (o resumo da nota, e, com o aceite novo, o cargo, a empresa e o link) **no mesmo ciclo** em que a API passa a gravar o `score_detail`; o `listing.json` `l2` só quando a extensão mandar a identificação (fatia 4).
- A API: o gravador do histórico grava o `score_detail` a partir do `breakdown` do relatório que ela compôs (nunca de um campo do pedido), o `job_title` a partir do `title` do relatório (D-37-1 A) e a `identificacao` do pedido (a empresa e a URL, já conferidas pelo Zod; o banco descarta sem o aceite); a leitura do histórico e a exportação devolvem os 4 campos; o contrato vira o passo 2 (os campos obrigatórios na saída, o `null` explícito); nenhum dos campos no log nem na telemetria (um teste da *allowlist*). TDD; Mutação Direcionada no gravador e na leitura; o teste do job `db` com o adapter real gravando e lendo as colunas, delegado ao PR (o número esperado no HITL-037).
- **O HITL novo da migration no projeto real** (Nível Vermelho): o runbook (o padrão do `supabase-migration-real.md`) com a ordem: aplicar a `20261221150000` **antes** de aprovar o `deploy` da API que grava as colunas (sem ela, o PostgREST recusa a coluna e o histórico para de gravar); a conferência pelo SQL Editor (as colunas, as restrições, as funções e a ACL, só leitura) e o *rollback*.

ETAPA 4 (só se o contexto estiver < 75% e a estação tiver RAM livre): os de dev do F1-OPS-02 [APPSEC] + [DEV]
- O `vitest` 5.1.2, o `turbo` 2.11.14, o `wxt` 0.21.5, o `playwright-core` 1.65.2 e o `tailwindcss` 4.3.5 (todos com mais de 2 semanas em 2026-12-21; conferir de novo), as notas lidas; o *lockfile* toca os 8 pacotes e os dois E2E: o portão completo no CI do PR (os números esperados no HITL-037).

Restrições:
- custo zero estrito; zero cota de LLM; zero acesso a painéis reais (nenhuma migration no Supabase real pela equipe);
- zero URLs, IDs, e-mails ou segredos em arquivos rastreados (literal com arroba em teste nasce em tempo de execução);
- push sempre depois do prepush.sh com PORTAO: ok;
- nunca editar um arquivo do repositório entre o `tree_check save` e o `tree_check check` de uma rodada de mutação;
- um mutante só conta como morto depois do controle do comando na árvore original e do log de um mutante nomeando o teste que caiu (cuidado 60); o sobrevivente por redundância sai do código e vira invariante (cuidado 61);
- texto com barra invertida vai pela ferramenta de edição, nunca por heredoc do Bash.

PORTÃO FINAL E FASE 4 [SCRIBE]
- Portão Híbrido nos pacotes alterados + pnpm lint:deps + prepush.sh (PORTAO: ok).
- Atualizar STATE.md, SESSION-LOG.md (só acréscimo, no fim), HITL-QUEUE.md (037 no ciclo seguinte; o HITL novo da migration), BACKLOG.md (F1-OPS-02, F1-UX-02) e TRILHAS.md.
- O espelho `docs/` (`publish_docs.py ../base .`, depois o gitleaks `dir docs` e o `scan_public.py`), o README e o mapa (`check_map.py`) se algum arquivo de src/ ou de supabase/ nascer.
- Reescrever o next-step.md no mesmo padrão.
```
