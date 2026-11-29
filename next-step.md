# Próximo passo: o PR do 16º ciclo, a sonda no Cloud Run, a F1-EXT-10, o histórico no portal e a F1-AUTH-01

> **Última entrega, sessão 36 (2026-11-28/29):** o 15º ciclo fechou (PR #33, 231 passed no `db`) e o HITL-051 também (as 28 cópias ` (1)` que sobraram foram apagadas com a sua autorização). A S-5a e a S-5b ficaram prontas no código:
>
> - S-5a: o modo de IP para o Cloud Run, o encerramento no `SIGTERM` e a recusa da chave *secret* (S5- 42/42);
> - S-5b: a imagem da API com a varredura no CI (I-/W- 25/25), a sonda (P- 10/10) e o resumo de telemetria (T- 21/21).
>
> A F1-EXT-10 ficou para a próxima sessão (AGENTS §4.4). Detalhes no `SESSION-LOG`; cuidados no `TRILHAS.md` (cuidado 42 novo).

## Pendências do humano

- **HITL-037, 16º ciclo:** abrir o PR do `spike/s1-extraction` para o `master`, conferir os checks e mergear com merge commit. O PR tem um **5º job, `image`** (a 1ª execução); marque-o como check obrigatório uma vez. O job `db` deve dar 231 passed. Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§4 a §6; o check novo no §5).
- **HITL-047, parte 3 (depois do merge):** a sonda no Cloud Run, comando a comando. Runbook `../base/03-infra-runbook/hospedagem-s5.md` §7 (a resposta no §7.8).
- **HITL-050 (antes de qualquer deploy da API):** a migration do consentimento no projeto real. Runbook `../base/03-infra-runbook/consentimento-historico.md`.
- **HITL-046, bloco E (depois do deploy real):** runbook `../base/03-infra-runbook/spike-s3.md`.

Responda só com sim/não, conforme/diverge, avisos, números e as escolhas pedidas.

## Próximo prompt

```text
HITL-037 (16º ciclo): <o número do PR, se abriu; os 5 checks (secrets, quality, test, db, image); o job db (passed); "check image obrigatório: sim/não"; o merge commit; ou "ainda não abri">.
HITL-047 parte 3: <as linhas do §7.8 do runbook hospedagem-s5, ou "ainda não">.
HITL-050: <o §6 do runbook consentimento-historico, ou "ainda não">.

Push do spike/s1-extraction: <autorizado no fim de cada etapa / não autorizado>.

Equipe, sigam em ciclo estrito de DevSecOps (AGENTS.md), em batelada de etapas com checkpoint no STATE.md entre elas e um commit atômico por etapa (ou por fatia). Trilhas, nesta ordem:
(0) a sincronização, o PR do 16º ciclo (com a 1ª execução do job image), o HITL-047 parte 3 e o HITL-050, se vierem neste prompt;
(1) a F1-EXT-10 (o "concordo/discordo" no Side Panel), com o desenho antes, inteira;
(2) o histórico no portal (/conta/analises): o desenho e a rota de listagem na API, e a página se a janela permitir;
(3) o desenho da F1-AUTH-01 (o AuthCodeSchema como UUID nos dois provedores);
(4) se a parte 3 do HITL-047 vier conforme: o keepAliveTimeout pela medida, a decisão do modo ultimo-xff e o runbook do deploy real.

Restrições da sessão:
- Nada gasta cota de LLM nem chama o Supabase real. A API é provada contra o PostgREST e o Redis simulados, em socket real; o portal, contra o GoTrue e a API simulados; a extensão, no Edge com o IdP e o BFF falsos (que imitam a API real: o id do servidor em todo ApiError, cuidado 40); o banco, contra a pilha local (Docker com a CLI 2.120.0 conferida pelo checksums.txt e o psql 17.11 do scratchpad da sessão 36; se ele não existir mais, perguntem antes de baixar). A prova que vale é o job db do PR. Tudo que tocar o projeto real ou o Google Cloud é HITL.
- Push só se este prompt ou o humano no chat autorizar; quando autorizado, no fim de cada etapa, depois do git fetch e do portão (prepush.sh: gitleaks 8.30.1 conferido e a varredura pública), lendo os achados da varredura ANTES do push.
- O repositório é PÚBLICO: nenhum caminho local, e-mail, host real (inclusive o host chromiumapp da extensão e a URL run.app da sonda) ou ID de scratchpad em arquivo rastreado nem em mensagem de commit (cuidado 35). Fixture com cara de token ou chave nasce em tempo de execução desde o 1º commit (cuidados 14 e 38: dois canários ao lado de KEY foram pegos na sessão 36). Não commitem o next-step.md editado pelo humano antes de reescrevê-lo.
- Sincronização (cuidado 41): antes de tudo, procurem " (" no repositório e no cofre (sem node_modules); com cópia nova, parem e perguntem. O OneDrive e o Google Drive seguem em execução na estação.
- Mutação (cuidados 40 a 42): antes de toda rodada, anchors_check.py <raiz> <scripts>, o git add dos arquivos da fatia (o git diff contra o índice acusa mutante preso, inclusive em arquivo novo) e tree_check.py <repo> save; depois, tree_check.py check, o git diff e o anchors_check de novo. Nenhuma rodada em paralelo.
- Script com barra invertida (\n, \., \b) só pela ferramenta Write ou Edit, nunca por heredoc (cuidado 33; três quebraram na sessão 36).
- Se a janela de contexto apertar, parem no fim de uma etapa, gravem o STATE e gerem o next-step com o que falta (AGENTS §4.4).

FASE 1 [ORCHESTRATOR]
- Leiam o STATE.md (bloco da sessão 36), o HITL-QUEUE.md (037 no 16º ciclo, 046, 047, 050) e o TRILHAS.md (tabela e os cuidados 7, 14, 33, 35, 38, 39, 40, 41 e 42). Rodem git fetch, gh pr list --state all --limit 3 e gh pr view <n> --json state,mergeCommit,headRefOid,statusCheckRollup do PR do 16º ciclo, e os logs dos jobs db (as contagens) e image (a linha "imagem conforme: N entradas"). Registrem a divergência se o prompt e o GitHub discordarem.
- Copiem as ferramentas do scratchpad da sessão 36 e confiram o zip do gitleaks e o da CLI pelo checksums.txt: mutlib.py, tree_check.py, anchors_check.py, apply_blocks.py, edit_repo2.py, prepush.sh, scan_public.py, publish_docs.py, regen_contratos.py, check_map.py, dbenv.sh (corrijam o caminho do psql), mut_s5a.py, mut_s5b_image.py, mut_s5b_summary.py, mut_probe.py, mut_api06.py, mut_consent_api.py, mut_portal06.py, mut_portal03.py, mut_portal03_edge.py, o gitleaks, o supacli e o dl-pg.
- Leiam os ADRs: o ADR-025 inteiro (D10 e as emendas: a porta trampo/sidepanel/v1, o estado do painel e as barreiras do ADR-004 D10), o ADR-004 (D10, B1 a B5), o ADR-031 (D4, §7.2 a §7.6), o ADR-017 (o analysisId e a emenda da sessão 34), o ADR-007 (D6 e a emenda da sessão 34, o EXTENSION_PATTERN_ROUTES), o ADR-014 (as classes feedback e conta), o ADR-027 e o ADR-028 (para a página do histórico) e o ADR-030 §8.5.
- Do threat-model, leiam T22, T38, T46, T53, T55, SR-10, SR-12 e a §9.
- Leiam o código antes de propor: apps/extension/src (o painel em entrypoints/sidepanel, o panel-state, a porta e o messaging, o api-client e a lista ROUTES, o background, os ERROR_TEXTS e o analysis-service), os testes vizinhos (o E2E do painel e o BFF falso), apps/api/src/presentation/routes/feedback.ts, edge/cors.ts e o contrato analysisFeedbackPath; para o histórico, apps/web-portal/src/server (api-client, session.apiAccess e a página /conta/dados).

ETAPA 0: sincronização e HITL [ORCHESTRATOR] + [QA_EVALS]
- A busca das cópias " (" e o git fsck. O PR do 16º ciclo: gh pr checks <n> --watch. Vermelho no image: gh run view --log-failed; a linha "VIOLAÇÃO <regra> <caminho>" diz o que corrigir (no Dockerfile, no .dockerignore ou na política, com teste; nunca afrouxando a regra). Vermelho no db: só o teste, nunca a asserção.
- Com a parte 3 do HITL-047 no prompt: registrem os números no ADR-030 (§8.6), no spike-metrics §6 e no HITL-047; "ultima_e_forjada: nao" com 2 entradas libera o modo ultimo-xff para o deploy real; "sim" ou 1 entrada o proíbe (a API fica no balde único). Os caminhos crus decidem se a regex do caminho cru do cors.ts continua valendo depois do GFE (condição 18).
- Com o §6 do HITL-050 no prompt: o ADR-031 (§7.7), o threat-model e o HITL-050.

ETAPA 1: F1-EXT-10, o "concordo/discordo" no Side Panel [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS] (emenda do ADR-025; ADR-031 D4)
- Desenho antes, como emenda do ADR-025, decidindo:
  (a) a mensagem nova na porta trampo/sidepanel/v1, com Zod nas duas pontas: o painel manda só o analysisId do relatório que ele mesmo mostra (nunca um id digitado nem vindo de outra aba), o agreement e o reason do contrato (o reason só com "discordo", com o teto do contrato); o Service Worker confere de novo que o id é o do último relatório entregue àquele painel (um painel comprometido não avalia análise de outro);
  (b) a rota na lista ROUTES do api-client da extensão: POST /v1/analyses/:analysisId/feedback, pelo analysisFeedbackPath do contrato (que lança fora do UUID), com o Bearer pelo mesmo caminho do refresh em single-flight; o BFF não muda;
  (c) os textos de cada resposta: 204 "avaliação registrada"; 404 PROIBIDO "esta análise não foi guardada" (o histórico desligado é o caso normal) com o convite para ligar a opção no portal, sem link clicável fora da lista fechada; 429 e 503 "não confirmado, tente de novo"; 401 pela renovação; o requestId do servidor em todo ApiError (cuidado 40);
  (d) as barreiras B1 a B5 do ADR-004 D10 intactas: o painel não ganha rede, armazenamento nem import de auth/api; a avaliação passa pela porta;
  (e) o estado: o botão só aparece com um relatório na tela; um envio por análise (o painel guarda em memória, nunca em storage); um relatório novo zera o estado; o duplo clique não manda dois pedidos.
- Testes antes: unidade da mensagem (Zod nas duas pontas, o id que não é o do relatório recusado), do api-client (o caminho pelo contrato, o UUID, os códigos), do estado do painel (um envio por análise, o motivo só com "discordo"), o lint B1 e a varredura B5 de novo; E2E no Edge em 3 rodadas com o BFF falso imitando a API real (o 204, o 404 da análise não guardada, o 429, o 503 e o 401 com renovação; o id do servidor em todo ApiError). Se o cors.ts mudar: o M-15 e o F- do mut_api06.py de novo.
- Mutação nova da extensão (mut_ext10.py), com o anchors_check, o git add e o tree_check antes e depois, e os mutantes do E2E em lotes de 3 ou 4 em primeiro plano: o id digitado aceito, o id de outro relatório aceito no SW, o reason com "concordo", o segundo envio permitido, o estado em storage, o 404 com o texto do 503, o ApiError sem o id do servidor, a rota fora do contrato.

ETAPA 2: o histórico no portal (/conta/analises) [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- Desenho como emenda do ADR-031 (ou ADR novo), com as condições do [APPSEC] numeradas antes do código: GET /v1/account/analyses na API com uma classe de limite própria (a conta é estrita demais para paginar; proponham os números e prendam no limit-policy.test.ts), paginado pelo mesmo cursor cru do §7.3 (created_at com microssegundos e id; empates na fronteira), até 50 por página, o cursor opaco e assinado (anel próprio, nunca o da sessão) ou só o par validado (decidam pelo T38: o cursor não pode virar oráculo de análise alheia); a resposta com a data, a nota, o veredito e o caminho, nunca o texto da vaga; o 404 e a lista vazia iguais com a opção desligada.
- A página sem JS próprio (Server Component; a "próxima página" por link com o cursor; o feedback pelo portal servidor a servidor, o mesmo POST da extensão, sem Origin; a opção desligada mostra só o convite para ligar). Se a janela permitir, a página com unidade, integração com o next start e E2E no Edge em 3 rodadas, e o mut_portal07.py (U-, I-, Q-).
- A rota da API: testes antes (o PostgREST simulado com datas em microssegundos e empates, a RLS, o teto da página, o cursor adulterado), 100%, e mutação (H-).

ETAPA 3: o desenho da F1-AUTH-01 [ARCHITECT] + [APPSEC] (sem código)
- O AuthCodeSchema como UUID nos dois provedores (Google e GitHub pelo GoTrue): o que o GoTrue v2.197.0 emite (lido no código-fonte da versão da CLI do CI), o efeito na extensão e no portal, o teste que o job db precisa, a migração sem quebrar uma sessão em curso, e o HITL-046 (o bloco E do spike S-3).

ETAPA 4 (só com a parte 3 do HITL-047 conforme): o deploy real no papel
- O keepAliveTimeout e o headersTimeout pela taxa medida (emenda do ADR-007 D4, com o teste que trava os padrões); o runbook do deploy real (Cloud Run com a imagem da API do commit do master, as variáveis do serviço pelo ADR-030 D5 com API_CLIENT_IP_SOURCE=ultimo-xff e API_BEHIND_PROXY=true, o Vercel com o portal, a Redirect URL do portal hospedado, a extensão com a URL run.app, o rollback) e o HITL novo; nenhum deploy pela equipe.

PORTÃO E FASE 4 [SCRIBE]
- O portão: o turbo build typecheck lint test em série, sem cache, com --continue; o depcruise; o test:db inteiro na estação (o build do @trampo/contracts antes; o caso do md5 com CRLF do auth-hook é o conhecido, cuidado 38); o E2E da extensão no Edge em 3 rodadas (a extensão muda na Etapa 1); o E2E do portal em 3 rodadas depois do build, se o portal mudar. O caso chunked do edge-socket.test.ts falha às vezes sob carga (QA-02): rodem de novo e registrem.
- Antes de cada push, o prepush.sh, lendo os achados. Push sem force. Achado do gitleaks em commit ainda local se corrige refazendo o commit.
- STATE a cada etapa. No fim: SESSION-LOG (só acréscimo); BACKLOG (F1-EXT-10, o histórico no portal, F1-AUTH-01, S-5); TRILHAS.md (tabela e o cuidado novo); as emendas dos ADRs 025, 031 e 030; o threat-model (as linhas da §9); o contratos-zod regerado pelo regen_contratos.py com a linha da §9, se o contrato mudar; o mapa do guia (check_map.py) e o 01 do guia (a avaliação pelo painel); o docs/ pelo publish_docs.py, com o gitleaks dir docs e a busca de " (" antes do commit; o HITL-037 com o ciclo; o next-step (status, pendências e o prompt).
- O cofre ../base não é versionado. Backup no scratchpad antes de editar. O ADR-004, o ADR-008 e o golden-dataset-spec são CRLF (o ADR-008 tem linhas LF antigas: não as "corrijam"), e o resto é LF, conferido por bytes. Editem o cofre pelo apply_blocks.py, com --check antes.

AO FINAL: o próximo prompt gerado deve ser tão completo quanto este, com as funcionalidades complexas que vierem a seguir, porque será rodado num modelo mais poderoso. Exemplos:
- o deploy real no Cloud Run e no Vercel por HITL (com a sonda antes) e o bloco E do spike S-3;
- a F1-AUTH-01 no código;
- a F1-EVL-01 (golden dataset com gate de CI por provedor e modelo);
- o build de produção da extensão (PRE-LOJA-01);
- o Secret Manager e o Workload Identity Federation da Fase 2.
```
