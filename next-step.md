# Próximo passo: o PR do 21º ciclo, o fecho da F1-AUTH-02, a F1-OBS-04 no código e a página de privacidade

> **Última entrega, sessão 42 (2026-12-07, interrompida pelo humano no fim da Etapa 1):** o 20º ciclo fechou (PR #38 em `9de65bb`, 245 passed no `db`); o HITL-053 conferido (a lista dos 13 avisos de omissão presa no teste, a A3 sobre os cassetes: `21f590a`); a F1-AUTH-02 no código (`cff8620`: o `redirect_to` exato, sem `state`, o retorno só com `?code=`, o IdP falso com a regra real do GoTrue; E2E 3 × 160/160; `mut_auth02.py` 15/15). Detalhes no `SESSION-LOG`; cuidados no `TRILHAS.md` (cuidado 47 novo).

## Pendências do humano

- **HITL-037, 21º ciclo:** os pushes já foram feitos. Abra o PR do `spike/s1-extraction` para o `master`, confira os 5 checks e faça o merge com merge commit. O `db` deve dar **249 passed** (os 4 casos novos do `redirect-allowlist.db.test.ts`, a forma chromiumapp da extensão); o `test` roda o gate de evals com os cassetes gravados. Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§4 a §6).
- **Depois do merge (sem passo novo no Supabase):** reconstrua a extensão a partir do `master`. O login passa a sair pela Redirect URL exata do ID de desenvolvimento, que já está na allow-list; o Site URL deixa de importar para a extensão. O E1 do bloco E (`HITL-046`, runbook `spike-s3`) confere no real.
- **HITL-054 (quando quiser, sem publicar):** o rascunho da extensão na Chrome Web Store e no Edge Add-ons, para saber se o ID do Edge é o mesmo e guardar a chave pública do item. Runbook `../base/03-infra-runbook/loja-extensao.md`; resposta pelo §5. O registro da Chrome Web Store tem uma taxa única.
- **HITL-052 (o resto, quando configurar os critérios numa conta de teste):** a 1ª análise real, a avaliação e o E1 do bloco E. Runbook `deploy-real.md` §7. **A API hospedada gasta a cota real do LLM.**
- **Estação:** se o Windows ainda reservar a faixa 54306–54405, o `test:db` não sobe. Num PowerShell de administrador: `net stop winnat` e `net start winnat` (depois confira com `netsh int ipv4 show excludedportrange protocol=tcp`).

Responda só com sim/não, conforme/diverge, números, códigos de achado e as escolhas pedidas.

## Próximo prompt

```text
HITL-037 (21º ciclo): <PR #N aberto e mergeado com os 5 checks verdes | pendente>.
HITL-054: <pendente | respondido pelo §5 do runbook loja-extensao>.
HITL-052: pendente.
Push do spike/s1-extraction: autorizado no fim de cada etapa.

Lembrem sempre de atualizar o docs/ e o README com o estado do projeto, para tudo ficar alinhado.

Equipe, sigam em ciclo estrito de DevSecOps (AGENTS.md), em batelada de etapas com checkpoint no STATE.md entre elas e um commit atômico por etapa (ou por fatia). A sessão 42 parou no fim da Etapa 1 (F1-AUTH-02 no código, `cff8620`); retomem daqui, sem refazer o que está commitado. Trilhas, nesta ordem:
(0) a sincronização e o PR do 21º ciclo (conferido no GitHub, nunca pela declaração: os 5 checks, o `db` com 249 passed e os 4 casos novos do `redirect-allowlist.db.test.ts` no log; o `test` com o `eval-gate.test.ts` e a lista presa dos avisos) e os HITL que vierem neste prompt (o 054 com o ID do Edge);
(1) o fecho da F1-AUTH-02: o `mut_auth01.py` de novo e os runbooks sem o invariante do Site URL;
(2) a F1-OBS-04 no código: as 3 fatias do ADR-031 §7.11;
(3) a página /privacidade no portal e os ícones do manifesto da extensão;
(4) só no papel: a Parte 2 da loja revista depois da F1-AUTH-02, o desenho da F1-PORTAL-05 e o desenho da F1-LLM-WAI-01.

Restrições da sessão:
- Nada gasta cota de LLM nem chama o Supabase real, a API hospedada, o Vercel ou um painel de loja. A API é provada contra o PostgREST e o Redis simulados, em socket real; o portal, contra o GoTrue e a API simulados (o GoTrue simulado segue a regra real do redirect_to, sem a do loopback, cuidado 45); a extensão, no Edge com o IdP e o BFF falsos (o IdP falso segue a mesma regra real, com o Site URL na raiz do host de outro ID, cuidado 47); o banco, contra a pilha local (Docker com a CLI 2.120.0 conferida pelo sha256 do checksums.txt e o psql 17.11 do scratchpad da sessão 42; se ele não existir mais, perguntem antes de baixar). Se o supabase start falhar com "acesso a um soquete [...] proibida", confiram a faixa reservada e perguntem ao humano (cuidado 46). A prova que vale é o job db do PR. Tudo que tocar o projeto real, o Google Cloud, o Vercel ou uma loja é HITL.
- O gate de evals está no job test (ADR-032): qualquer mudança que mude a nota de um par muda a linha de base. Regenerem na estação com EVAL_GATE_UPDATE=1 e expliquem a diferença no commit; uma queda acima de 2 pp só entra com EVAL_GATE_ACEITAR=<fonte>:<campo>:HITL-NNN. A lista dos avisos aceitos (as 13 omissões da Workers AI e as duas trocas de faixa) está presa no eval-gate.test.ts (condição 15 do ADR-032): um aviso novo muda o teste, com a explicação no commit. Nunca editem um cassete à mão.
- Memória e carga da estação (cuidados 44 e 46): parem a pilha do Supabase antes dos E2E e rodem as rodadas em primeiro plano, uma por comando (o E2E da extensão leva cerca de 190 s por rodada); subam a pilha só para o test:db e os mutantes que dependem dela. Um vermelho de tempo fora da mudança se mede antes de mexer (QA-03).
- Push só se este prompt ou o humano no chat autorizar; quando autorizado, no fim de cada etapa, depois do git fetch e do portão (prepush.sh: gitleaks 8.30.1 conferido e a varredura pública, que desde a sessão 42 também procura os hosts run.app e vercel.app e o ID de extensão de 32 letras de a a p), lendo os achados da varredura ANTES do push.
- O repositório é PÚBLICO: nenhum caminho local, e-mail, host real (a URL run.app, a do Vercel, o host chromiumapp ou o Item ID de uma loja) ou ID de scratchpad em arquivo rastreado nem em mensagem de commit (cuidado 35). Fixture com cara de token, chave ou código de login nasce em tempo de execução desde o 1º commit (cuidados 14, 38 e 44). Host de teste só em .test, .invalid ou exemplo.test; ID de extensão de teste só os falsos já públicos (abcdefghijklmnopabcdefghijklmnop e ponmlkjihgfedcbaponmlkjihgfedcba). Não commitem o next-step.md editado pelo humano antes de reescrevê-lo.
- Sincronização (cuidado 41): antes de tudo, procurem " (" no repositório e no cofre (sem node_modules); com cópia nova, parem e perguntem.
- Mutação (cuidados 40 a 43 e 46): antes de toda rodada, anchors_check.py <raiz> <scripts>, o git add dos arquivos da fatia e tree_check.py <repo> save; depois, tree_check.py check, o git diff e o anchors_check de novo. O "MUTANTE PRESENTE" do E5-R-09 no redirect.ts é falso positivo (o `return RECUSADO;` existe noutras linhas): confiram a âncora original. Nenhuma rodada em paralelo. Os mutantes do E2E em lotes de 3 ou 4, em primeiro plano. Confiram que cada mutante morre pelo comportamento, e que nenhum teste itera sobre a lista do próprio código que ele deveria provar.
- Script com barra invertida (\n, \., \d, \b) só pela ferramenta Write ou Edit, nunca por heredoc (cuidado 33).
- Se a janela de contexto apertar, parem no fim de uma etapa, gravem o STATE e gerem o next-step com o que falta (AGENTS §4.4).

FASE 1 [ORCHESTRATOR]
- Leiam o STATE.md (bloco da sessão 42), o HITL-QUEUE.md (037 no 21º ciclo, 046, 052, 053 e 054) e o TRILHAS.md (tabela e os cuidados 7, 14, 33, 35, 40 a 47). Rodem git fetch, gh pr list --state all --limit 3, gh pr view <n> --json state,mergeCommit,headRefOid,statusCheckRollup do PR do 21º ciclo, os logs do job db (249 passed, o redirect-allowlist.db.test.ts com 10 casos) e do test (o eval-gate.test.ts com 5 casos e nenhum bloqueio), e o ruleset do master pela API (rules/branches/master, os 5 checks). Registrem a divergência se o prompt e o GitHub discordarem. A branch só avança por fast-forward se o master não tiver commit fora dela.
- Copiem as ferramentas do scratchpad da sessão 42 e confiram o zip do gitleaks e o da CLI pelo checksums.txt: mutlib.py, tree_check.py, anchors_check.py, apply_blocks.py, edit_lib.py, prepush.sh, scan_public.py (com os hosts novos), publish_docs.py, regen_contratos.py, check_map.py (o mapa vai como argumento, a lista do git ls-files pelo stdin), dbenv.sh (corrijam o caminho do psql para o scratchpad novo), omission_rates.py, mut_hitl053.py, mut_auth02.py, mut_auth01.py e o mut05a1.py (as âncoras já ajustadas ao parser novo), mut_qa03.py, mut_evl01.py, mut_loja01.py, mut_portal08.py, mut_s5b_summary.py, mut_consent_api.py, o gitleaks, o supacli e o dl-pg (os que faltarem no 42 estão no scratchpad da sessão 41, 40 ou 38).
- Leiam os ADRs: o ADR-004 (as emendas das sessões 40, 41 e 42: A1 a A8 e C-A1 a C-A9, e a nota de implementação da F1-AUTH-02), o ADR-031 (§7.11, as condições O1 a O6, e o D2 e o D7), o ADR-010 (D5 e D6, o catálogo e o resumo de telemetria), o ADR-015 (o cliente do Upstash e o TTL), o ADR-032 (§7 com a condição 15), o ADR-028 (as páginas do portal sem JS e a CSP de nonce) e o ADR-029 (para a F1-PORTAL-05).
- Do threat-model, leiam T41 (o item 2 riscado pela F1-AUTH-02), T48, T55, T56, SR-04 e a §9 (a linha nova da omissão no cassete, a do loopback e a do T55).
- Leiam o código antes de propor: apps/api/src/application/analysis/analysis-recorder.ts, a rota e o serviço de feedback, o cliente do Upstash e o resumo de telemetria (application/telemetry e presentation/logging), apps/web-portal/src/app (as páginas da /conta, o layout e o rodapé) e o src/server do portal, apps/extension/wxt.config.ts e o apps/extension/store.

ETAPA 0: sincronização e HITL [ORCHESTRATOR] + [QA_EVALS]
- A busca das cópias " (" e o git fsck. O PR do 21º ciclo: gh pr checks <n> --watch. Vermelho no db pelos casos novos do C-A8: gh run view --log-failed, e a causa lida na fonte do GoTrue da CLI fixada (a regra do glob contra a URL inteira, com a query) antes de mexer; o teste só muda com a explicação no ADR-004. Vermelho no test pelo gate: o código do achado e a causa antes de regenerar.
- Com o HITL-054 no prompt: registrem no ADR-004 (emenda) se a loja aceitou o zip sem a key e se o ID do Edge é igual ao do Chrome; com IDs diferentes, a Parte 2 do runbook loja-extensao ganha a segunda Redirect URL exata e a segunda origem do CORS (o Site URL não muda: desde a F1-AUTH-02 ele não serve ao login da extensão).

ETAPA 1: o fecho da F1-AUTH-02 [QA_EVALS] + [SCRIBE]
- O mut_auth01.py de novo, sem o D- se a pilha não subir (E5-, C-, X-, A-, P-): as âncoras do mut05a1.py já foram ajustadas na sessão 42 (saíram o P-05, o A-03, o M-02d, o R-05 e o R-06, cobertos pelo mut_auth02.py; o R-10 e o X-01 pegam a query crua). Com a pilha de pé, o D- e o redirect-allowlist.db.test.ts na estação (o build do @trampo/contracts antes).
- Os runbooks auth-extensao e spike-s3 sem o invariante do Site URL da sessão 40: cada ID com a sua Redirect URL exata; o Site URL fica num host que não resolve (a raiz de um host chromiumapp nosso), nunca o portal (A6 da emenda da sessão 42). O T48 da §9 revisto com a recomendação.
- Um commit de docs, sem código.

ETAPA 2: F1-OBS-04 no código, as 3 fatias do ADR-031 §7.11 [DEV] + [APPSEC] + [QA_EVALS]
- Fatia 1: o contrato do evento analysis_feedback com platform, prompt e reason (listas fechadas, sem_meta), o contador feedback_total no catálogo do ADR-010 (os rótulos dentro de [A-Za-z0-9_]{1,40}, o teste de ida e volta do resumo), e a gravação do fb:meta:{analysisId} no gravador (SET NX com o TTL da retenção de 90 dias, só depois do insert aceito; a falha do Upstash não muda nada, O6; a ordem das chamadas no gravador não muda o gate de evals, porque o funil dos evals não grava).
- Fatia 2: a rota de feedback lê o fb:meta depois do upsert aceito (o dono já conferido) e emite o evento; um voto por análise pelo SET NX do fb:voto:{analysisId} (o 2º voto não emite de novo, mas o upsert continua valendo para o dono); sem meta, sem_meta (O1 com a linha forjada direto no PostgREST simulado; O2 com um valor forjado no Upstash simulado, que o Zod estrito recusa como sem_meta; O3 com duas avaliações).
- Fatia 3: o resumo de telemetria com o contador novo e o canário de analysisId, sub e requestId (O5): nenhum identificador no resumo, provado com um canário plantado e o controle positivo.
- Testes antes de cada fatia; o mut_obs04.py (O-, um mutante por condição O1 a O6, cada um morto pelo caso certo); o mut_s5b_summary.py e o mut_consent_api.py de novo se o gravador e o resumo mudarem; contratos-zod regerado pelo regen_contratos.py se o contrato mudar.

ETAPA 3: a página /privacidade no portal e os ícones da extensão [DEV] + [APPSEC] + [QA_EVALS]
- A página estática /privacidade (sem JS próprio, a CSP de nonce, o 404 dinâmico como as outras, cacheComponents desligado, cuidado 33), com o texto do runbook loja-extensao §4 revisado contra o código (nenhum número sem a fonte: a retenção de 90 dias do contrato, o TTL de 10 dias do cache, os 30 dias do Cloud Logging, a lista de provedores do composeProductionApp, o perfil que nunca vai ao LLM), o link no rodapé e na /conta/dados, o teste de integração e o E2E do portal em 3 rodadas. A URL vira a política da loja (Parte 2).
- Os ícones do manifesto (16, 32, 48 e 128 px): gerados por um script determinístico sem dependência nova (PNG escrito com o zlib do Node a partir de uma grade simples, o CRC32 calculado no script), versionados, com o manifest.test e o pacote da loja conferindo que existem, que a lista fechada do manifesto de loja aceita a chave icons e que o build continua reprodutível (dois build:loja com o mesmo sha256); o mut_loja01.py de novo. Se o [APPSEC] ou o humano preferirem arte própria, vira HITL.

ETAPA 4 (só no papel) [ARCHITECT] + [APPSEC]
- A Parte 2 da loja depois da F1-AUTH-02: a ordem exata da troca do ID (a Redirect URL exata do ID da loja e, se diferente, a do Edge; o CORS; o .env com a chave pública do item; a reimplantação da API; o E1 com o ID da loja; a saída do ID de desenvolvimento só depois do login provado, L4), o Site URL movido para a raiz do host do ID de produção (A6), e o texto da listagem com a URL da /privacidade.
- O desenho da F1-PORTAL-05 (o e-mail e o provedor na exportação, e um prazo de carência na exclusão), como emenda do ADR-029.
- O desenho da F1-LLM-WAI-01 (a Workers AI omite o título em 83 de 83, a senioridade em 72 de 83 e o modelo de trabalho em 45 de 83 sob json_schema, spike-metrics §2.12): o que testar sem cota (o schema enviado, o max_tokens, o modelo), o que vira HITL com cota (uma regravação com outro modelo ou com o response_format alternativo) e o critério de aceite pelo gate (nenhuma queda acima de 2 pp; as omissões presas na lista caem).

PORTÃO E FASE 4 [SCRIBE]
- O portão: o turbo build typecheck lint test em série, sem cache, com --continue (em duas ou três chamadas, para caber nos 10 min e na memória); o depcruise (com o evals); o test:db inteiro na estação com a pilha de pé, se a faixa de portas deixar (o build do @trampo/contracts antes; o email_sent é 2 por hora); a pilha parada antes dos E2E; o E2E do portal e o da extensão em 3 rodadas se o pacote mudar.
- Antes de cada push, o prepush.sh, lendo os achados. Push sem force.
- STATE a cada etapa. No fim: SESSION-LOG (só acréscimo); BACKLOG (F1-AUTH-02, F1-OBS-04, PRE-LOJA-01, F1-PORTAL-05, F1-LLM-WAI-01); TRILHAS.md (tabela e o cuidado novo); as emendas dos ADRs; o threat-model; o contratos-zod, se o contrato mudar; o mapa do guia (check_map.py), o 01 e o 02 do guia; o docs/ pelo publish_docs.py, com o gitleaks dir docs e a busca de " (" antes do commit; o README com o status do dia; o HITL-037 com o ciclo; o next-step (status, pendências e o prompt).
- O cofre ../base não é versionado. Backup no scratchpad antes de editar. O ADR-004, o ADR-008 e o golden-dataset-spec são CRLF (o ADR-008 tem linhas LF antigas: não as "corrijam"), e o resto é LF, conferido por bytes. Editem o cofre pelo apply_blocks.py, com --check antes.

AO FINAL: o próximo prompt gerado deve ser tão completo quanto este, com as funcionalidades complexas que vierem a seguir, porque será rodado num modelo mais poderoso. Exemplos:
- a Parte 2 da loja (a troca do ID e a publicação), por HITL, depois do HITL-054 e da página /privacidade;
- a F1-LLM-WAI-01 com a regravação dos cassetes da Workers AI (HITL, gasta cota) e o aceite pelo gate;
- o Secret Manager e o Workload Identity Federation da Fase 2 (deploy sem chave guardada);
- o ADR da Fase 2 (F2-EXP-00) e o Threat Model v3, se o humano abrir a Fase 2;
- a F1-PORTAL-05 no código.
```
