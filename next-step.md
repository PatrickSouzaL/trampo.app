# Próximo passo: o PR do 20º ciclo, a F1-AUTH-02 (a Q6 na extensão), a F1-OBS-04 no código e a página de privacidade

> **Última entrega, sessão 41 (2026-12-01):** o 19º ciclo fechou (PR #37 em `7d990d8`, 245 passed no `db`) e o HITL-052 quase fechou (falta só a 1ª análise real e o E1). A QA-03 (`8d09518`), o gate de evals no job `test` (F1-EVL-01, ADR-032: `9c58fd4` e `87335f6`), o pacote da loja (PRE-LOJA-01: `2702d9b`) e o desenho da F1-OBS-04 (ADR-031 §7.11). Detalhes no `SESSION-LOG`; cuidados no `TRILHAS.md` (cuidado 46 novo).

## Pendências do humano

- **HITL-037, 20º ciclo:** os pushes já foram feitos. Abra o PR do `spike/s1-extraction` para o `master`, confira os 5 checks e faça o merge com merge commit. O `test` roda pela 1ª vez o gate de evals (cerca de 10 s); o `db` deve repetir os **245 passed**. Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§4 a §6).
- **HITL-053 (gasta cota, depois do merge):** gravar os cassetes do gate com o Groq e o Workers AI. Runbook `../base/03-infra-runbook/gate-evals.md`; resposta pelo §5.
- **HITL-054 (quando quiser, sem publicar):** o rascunho da extensão na Chrome Web Store e no Edge Add-ons, para saber se o ID do Edge é o mesmo e guardar a chave pública do item. Runbook `../base/03-infra-runbook/loja-extensao.md`; resposta pelo §5. O registro da Chrome Web Store tem uma taxa única.
- **HITL-052 (o resto, quando configurar os critérios numa conta de teste):** a 1ª análise real, a avaliação e o E1 do bloco E. Runbook `deploy-real.md` §7. **A API hospedada gasta a cota real do LLM.**
- **Estação:** o `test:db` não subiu porque o Windows reservou a faixa de portas 54306–54405. Se quiser a pilha local de volta, num PowerShell de administrador: `net stop winnat` e `net start winnat` (depois confira com `netsh int ipv4 show excludedportrange protocol=tcp`).

Responda só com sim/não, conforme/diverge, números, códigos de achado e as escolhas pedidas.

## Próximo prompt

```text
HITL-037 (20º ciclo): <PR aberto e mergeado com os 5 checks verdes? conferir o número e o SHA do merge via gh na Etapa 0>.
HITL-053: <se feito, o §5 do runbook gate-evals; senão "pendente">.
HITL-054: <se feito, o §5 do runbook loja-extensao; senão "pendente">.
HITL-052: <a 1ª análise real, a avaliação e o E1, se feitos; senão "pendente">.
Push do spike/s1-extraction: autorizado no fim de cada etapa.

Lembrem sempre de atualizar o docs/ e o README com o estado do projeto, para tudo ficar alinhado.

Equipe, sigam em ciclo estrito de DevSecOps (AGENTS.md), em batelada de etapas com checkpoint no STATE.md entre elas e um commit atômico por etapa (ou por fatia). Trilhas, nesta ordem:
(0) a sincronização, o PR do 20º ciclo (conferido no GitHub, nunca pela declaração: os logs do test com o eval-gate.test.ts e a contagem do db) e os HITL que vierem neste prompt (o 053 com o aceite dos cassetes; o 054 com o ID do Edge);
(1) a F1-AUTH-02: a Q6 do HITL-034 na extensão, desenho antes e código;
(2) a F1-OBS-04 no código: as 3 fatias do ADR-031 §7.11;
(3) a página /privacidade no portal e os ícones do manifesto da extensão;
(4) só no papel: o próximo passo da loja (a Parte 2 do runbook loja-extensao) e o desenho da F1-PORTAL-05.

Restrições da sessão:
- Nada gasta cota de LLM nem chama o Supabase real, a API hospedada, o Vercel ou um painel de loja. A API é provada contra o PostgREST e o Redis simulados, em socket real; o portal, contra o GoTrue e a API simulados (o GoTrue simulado segue a regra real do redirect_to, sem a do loopback, cuidado 45); a extensão, no Edge com o IdP e o BFF falsos (que imitam a API real, cuidado 40); o banco, contra a pilha local (Docker com a CLI 2.120.0 conferida pelo sha256 do checksums.txt e o psql 17.11 do scratchpad da sessão 41; se ele não existir mais, perguntem antes de baixar). Se o supabase start falhar com "acesso a um soquete [...] proibida", confiram a faixa reservada (netsh int ipv4 show excludedportrange protocol=tcp) e perguntem ao humano (cuidado 46). A prova que vale é o job db do PR. Tudo que tocar o projeto real, o Google Cloud, o Vercel ou uma loja é HITL.
- O gate de evals está no job test (ADR-032): qualquer mudança que mude a nota de um par muda a linha de base. Regenerem na estação com EVAL_GATE_UPDATE=1 e expliquem a diferença no commit; uma queda acima de 2 pp só entra com EVAL_GATE_ACEITAR=<fonte>:<campo>:HITL-NNN (cuidado 46). Nunca editem um cassete à mão.
- Memória e carga da estação (cuidados 44 e 46): parem a pilha do Supabase antes dos E2E e rodem as rodadas em primeiro plano, uma por comando; subam a pilha só para o test:db e os mutantes que dependem dela. Um vermelho de tempo fora da mudança se mede antes de mexer (QA-03): o tempo do caso em 3 rodadas e os logs do CI.
- Push só se este prompt ou o humano no chat autorizar; quando autorizado, no fim de cada etapa, depois do git fetch e do portão (prepush.sh: gitleaks 8.30.1 conferido e a varredura pública), lendo os achados da varredura ANTES do push. Achado do gitleaks em commit ainda local se corrige refazendo o commit.
- O repositório é PÚBLICO: nenhum caminho local, e-mail, host real (a URL run.app, a do Vercel, o host chromiumapp ou o Item ID de uma loja) ou ID de scratchpad em arquivo rastreado nem em mensagem de commit (cuidado 35). Fixture com cara de token, chave ou código de login nasce em tempo de execução desde o 1º commit (cuidados 14, 38 e 44). Host de teste só em .test, .invalid ou exemplo.test. Não commitem o next-step.md editado pelo humano antes de reescrevê-lo.
- Sincronização (cuidado 41): antes de tudo, procurem " (" no repositório e no cofre (sem node_modules); com cópia nova, parem e perguntem.
- Mutação (cuidados 40 a 43 e 46): antes de toda rodada, anchors_check.py <raiz> <scripts>, o git add dos arquivos da fatia e tree_check.py <repo> save; depois, tree_check.py check, o git diff e o anchors_check de novo. Nenhuma rodada em paralelo. Os mutantes do E2E em lotes de 3 ou 4, em primeiro plano. Confiram que cada mutante morre pelo comportamento, e que nenhum teste itera sobre a lista do próprio código que ele deveria provar (o M-03 da sessão 41).
- Script com barra invertida (\n, \., \d, \b) só pela ferramenta Write ou Edit, nunca por heredoc (cuidados 33 e 46: duas recaídas na sessão 41).
- Se a janela de contexto apertar, parem no fim de uma etapa, gravem o STATE e gerem o next-step com o que falta (AGENTS §4.4).

FASE 1 [ORCHESTRATOR]
- Leiam o STATE.md (bloco da sessão 41), o HITL-QUEUE.md (037 no 20º ciclo, 052, 053 e 054) e o TRILHAS.md (tabela e os cuidados 7, 14, 33, 35, 36, 39, 40, 41, 42, 43, 44, 45 e 46). Rodem git fetch, gh pr list --state all --limit 3 e gh pr view <n> --json state,mergeCommit,headRefOid,statusCheckRollup do PR do 20º ciclo, os logs do job test (o eval-gate.test.ts e os 5 casos dele; nenhum bloqueio; os dois avisos cassete_ausente se o HITL-053 não veio) e do db (245 passed), e o ruleset do master pela API. Registrem a divergência se o prompt e o GitHub discordarem.
- Copiem as ferramentas do scratchpad da sessão 41 e confiram o zip do gitleaks e o da CLI pelo checksums.txt: mutlib.py, tree_check.py, anchors_check.py, apply_blocks.py, edit_lib.py, prepush.sh, scan_public.py, publish_docs.py, regen_contratos.py, check_map.py, dbenv.sh (corrijam o caminho do psql para o scratchpad novo), mut_qa03.py, mut_evl01.py, mut_loja01.py, mut_auth01.py, mut05a1.py, mut_portal08.py, mut_portal07.py, mut_portal06.py, mut_ext10.py, mut_hist.py, mut_s5a.py, mut_s5b_image.py, o gitleaks, o supacli e o dl-pg (os que faltarem no 41 estão no scratchpad da sessão 40, 39 ou 38).
- Leiam os ADRs: o ADR-004 (D3, D7, D10, D12, D15, a emenda da sessão 40 com o invariante do Site URL e a da sessão 41 com a PRE-LOJA-01, D-L1 a D-L5 e L1 a L6), o ADR-027 §13 (a Q6 aplicada ao portal: o molde da F1-AUTH-02), o ADR-031 (§7.11, as condições O1 a O6, e o D2 e o D7), o ADR-010 (D5 e D6, o catálogo e o resumo de telemetria), o ADR-015 (o cliente do Upstash e o TTL), o ADR-032 (o gate de evals) e o ADR-028 (as páginas do portal sem JS e a CSP de nonce).
- Do threat-model, leiam T41, T48, T38, T55, T56, SR-04 e a §9 (as linhas da regra do loopback, do T55 e do T56).
- Leiam o código antes de propor: apps/extension/src/auth (authorize-url.ts, redirect.ts, web-auth-flow, auth-service, worker-auth e o parser do retorno), o IdP falso e o BFF falso do E2E (test/e2e/support), apps/api/src/application/analysis/analysis-recorder.ts, a rota e o serviço de feedback, o cliente do Upstash e o resumo de telemetria (application/telemetry e presentation/logging), apps/web-portal/src/app (as páginas da /conta e o layout) e o src/server do portal, e o apps/extension/store.

ETAPA 0: sincronização e HITL [ORCHESTRATOR] + [QA_EVALS]
- A busca das cópias " (" e o git fsck. O PR do 20º ciclo: gh pr checks <n> --watch. Vermelho no test pelo gate: o resumo "N relatórios mudaram" ou o código do achado; a causa antes de regenerar (a linha de base só muda com a explicação). Vermelho no db: gh run view --log-failed. Depois do merge, a branch avança por fast-forward até o merge commit do master.
- Com o HITL-053 no prompt: confiram no GitHub o commit dos cassetes (se o humano o fez) ou façam o commit dos arquivos que ele deixou (com "push autorizado"), passem o gitleaks e a varredura pelos cassetes, rodem o gate; um sr04_* num cassete gravado é achado de segurança do provedor: parem, registrem no threat-model e não regenerem. Com o gate verde: registrem por fonte as métricas, a troca de faixa contra o gabarito e os recusados pelo g4 no ADR-032 (emenda), no spike-metrics §2 e no HITL-053. A troca de faixa acima de 5% numa fonte gravada pede o S1_MODE=effect do S-1 para isolar a stack (golden-dataset-spec §8.1).
- Com o HITL-054 no prompt: registrem no ADR-004 (emenda) se a loja aceitou o zip sem a key e se o ID do Edge é igual ao do Chrome; com IDs diferentes, a Parte 2 do runbook loja-extensao ganha a segunda Redirect URL e a segunda origem do CORS.

ETAPA 1: F1-AUTH-02, a Q6 do HITL-034 na extensão [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS] (ADR-004, emenda nova)
- Desenho antes, como emenda do ADR-004 no molde do ADR-027 §13, decidindo: o redirect_to igual à Redirect URL exata (https://<id>.chromiumapp.org/auth, por igualdade de texto, sem query nem fragmento); o state fora do fluxo (a ligação passa a ser o verifier do PKCE, que só o SW tem, e o fluxo em memória do SW com o prazo atual do D3; o que muda no D3 passo 5 e no D11); o retorno aceita só a chave code, uma vez, na forma exata (o AUTH_CODE_PATTERN), e o resto vira auth_falhou sem rede; o que acontece com dois logins concorrentes (o segundo derruba o primeiro?) e com o retorno que chega depois do prazo; o Site URL deixa de precisar do host da extensão (o invariante da sessão 40 cai, com a remoção no runbook auth-extensao e no spike-s3); as condições do [APPSEC] numeradas (C-A1 em diante), inclusive o T48 (um código de um fluxo iniciado pelo atacante sem o verifier) e a regra do loopback do GoTrue.
- Testes antes: a unidade do authorize-url (o redirect_to exato para o ID dado) e do parser (a tabela de entradas hostis, com o ?st= antigo, a chave extra, o code repetido, o code fora da forma, o fragmento e o caminho diferente); o IdP falso do E2E com a regra real do GoTrue (a allow-list casada contra a URL inteira sem o fragmento, com a query; o host do Site URL; senão o Site URL), sem a do loopback; o E2E em 3 rodadas no Edge, com um caso negativo que prova que o ?st= de volta cairia no Site URL falso e falharia; e, se o config.toml ganhar uma entrada exata de um ID de extensão de teste, um caso novo no redirect-allowlist.db.test.ts (o ?st= no host chromiumapp cai no Site URL; sem query volta), provado só no job db do PR.
- Mutação: mut_auth02.py (U- pela unidade, X- pelo IdP falso, Q- pelo E2E em lotes de 3 ou 4): o ?st= de volta, a query extra aceita, o code repetido aceito, o state ainda conferido (o fluxo que recusa o retorno sem st), o IdP falso com a regra do loopback; e o mut_auth01.py de novo (o AUTH_CODE_PATTERN e o redirect.ts mudam).

ETAPA 2: F1-OBS-04 no código, as 3 fatias do ADR-031 §7.11 [DEV] + [APPSEC] + [QA_EVALS]
- Fatia 1: o contrato do evento analysis_feedback com platform, prompt e reason (listas fechadas, sem_meta), o contador feedback_total no catálogo do ADR-010 (os rótulos dentro de [A-Za-z0-9_]{1,40}, o teste de ida e volta do resumo), e a gravação do fb:meta:{analysisId} no gravador (SET NX com o TTL da retenção, só depois do insert aceito; a falha do Upstash não muda nada, O6).
- Fatia 2: a rota de feedback lê o fb:meta depois do upsert aceito (o dono já conferido) e emite o evento; um voto por análise pelo SET NX do fb:voto:{analysisId}; sem meta, sem_meta (O1 com a linha forjada direto no PostgREST simulado; O2 com um valor forjado no Upstash simulado; O3 com duas avaliações).
- Fatia 3: o resumo de telemetria com o contador novo e o canário de analysisId, sub e requestId (O5).
- Testes antes de cada fatia; o mut_obs04.py (O-); o mut_s5b_summary.py e o mut_consent_api.py de novo se o gravador e o resumo mudarem. Se o gravador mudar a ordem das chamadas, o gate de evals não muda (o funil dos evals não grava).

ETAPA 3: a página /privacidade no portal e os ícones da extensão [DEV] + [APPSEC] + [QA_EVALS]
- A página estática /privacidade (sem JS próprio, a CSP de nonce, o 404 dinâmico como as outras, cacheComponents desligado, cuidado 33), com o texto do runbook loja-extensao §4 revisado contra o código (nenhum número sem a fonte: a retenção de 90 dias do contrato, o TTL de 10 dias do cache, os 30 dias do Cloud Logging, a lista de provedores do composeProductionApp), o link no rodapé e na /conta/dados, e o teste de integração e o E2E do portal em 3 rodadas. A URL vira a política da loja (Parte 2).
- Os ícones do manifesto (16, 32, 48 e 128 px): gerados por um script determinístico sem dependência nova (PNG escrito à mão com o zlib do Node a partir de uma grade simples), versionados, com o manifest.test e o pacote da loja conferindo que existem e que o build continua reprodutível; o mut_loja01.py de novo. Se o [APPSEC] ou o humano preferirem arte própria, vira HITL.

ETAPA 4 (só no papel) [ARCHITECT] + [APPSEC]
- A Parte 2 da loja: a ordem exata da troca do ID (o .env, as Redirect URLs, o CORS, a reimplantação, o E1 com o ID da loja, a saída do ID antigo) revista depois da F1-AUTH-02, e o texto da listagem.
- O desenho da F1-PORTAL-05 (o e-mail e o provedor na exportação, e um prazo de carência na exclusão), como emenda do ADR-029.

PORTÃO E FASE 4 [SCRIBE]
- O portão: o turbo build typecheck lint test em série, sem cache, com --continue (em duas ou três chamadas, para caber nos 10 min e na memória); o depcruise (com o evals); o test:db inteiro na estação com a pilha de pé, se a faixa de portas deixar (o build do @trampo/contracts antes; o email_sent é 2 por hora); a pilha parada antes dos E2E; o E2E do portal e o da extensão em 3 rodadas se o pacote mudar. Um vermelho de tempo fora da mudança se mede e se registra (QA-03).
- Antes de cada push, o prepush.sh, lendo os achados. Push sem force.
- STATE a cada etapa. No fim: SESSION-LOG (só acréscimo); BACKLOG (F1-AUTH-02, F1-OBS-04, PRE-LOJA-01, F1-PORTAL-05, F1-EVL-01); TRILHAS.md (tabela e o cuidado novo); as emendas dos ADRs; o threat-model (as linhas da §9; o invariante do Site URL que cai); o contratos-zod regerado pelo regen_contratos.py, se o contrato mudar; o mapa do guia (check_map.py, com a lista do git ls-files na entrada pelo stdin), o 01 e o 02 do guia; o docs/ pelo publish_docs.py, com o gitleaks dir docs e a busca de " (" antes do commit; o README com o status do dia; o HITL-037 com o ciclo; o next-step (status, pendências e o prompt).
- O cofre ../base não é versionado. Backup no scratchpad antes de editar. O ADR-004, o ADR-008 e o golden-dataset-spec são CRLF (o ADR-008 tem linhas LF antigas: não as "corrijam"), e o resto é LF, conferido por bytes. Editem o cofre pelo edit_lib.py ou pelo apply_blocks.py, com --check antes.

AO FINAL: o próximo prompt gerado deve ser tão completo quanto este, com as funcionalidades complexas que vierem a seguir, porque será rodado num modelo mais poderoso. Exemplos:
- a Parte 2 da loja (a troca do ID e a publicação), por HITL, depois da F1-AUTH-02 e do HITL-054;
- a regravação dos cassetes quando o p4 vier, com o S1_MODE=noise e o aceite pelo gate;
- o Secret Manager e o Workload Identity Federation da Fase 2 (deploy sem chave guardada);
- o ADR da Fase 2 (F2-EXP-00) e o Threat Model v3, se o humano abrir a Fase 2;
- a F1-PORTAL-05 no código.
```
