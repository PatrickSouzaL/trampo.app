# Próximo passo: o PR do 17º ciclo, a página do histórico no portal e a F1-AUTH-01 no código

> **Última entrega, sessão 38 (2026-11-29):** o 16º ciclo fechou (PR #34, 231 passed no `db`, o `image` verde na 1ª execução). Três entregas no código e no papel:
>
> - **F1-EXT-10:** o "concordo/discordo" no Side Panel (E2E 3 × 159/159, mutação 52/52);
> - **o histórico no portal, a rota da API:** `GET /v1/account/analyses` (API 4.509 testes, mutação 22/23, o 23º equivalente);
> - **o desenho da F1-AUTH-01**, na emenda da sessão 38 do ADR-004 D7.
>
> A página `/conta/analises` ficou para a próxima sessão (AGENTS §4.4). Detalhes no `SESSION-LOG`; cuidados no `TRILHAS.md` (cuidado 43 novo).

## Pendências do humano

- **HITL-037, 17º ciclo:** abrir o PR do `spike/s1-extraction` para o `master`, conferir os 5 checks e mergear com merge commit. Nenhuma migration mudou: o `db` deve repetir os **231 passed**. Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§4 a §6).
- **HITL-037, o check `image`:** ele ainda **não** é obrigatório. O ruleset `CI Check` do `master` exige só `secrets`, `quality`, `test` e `db`. Marque o `image` uma vez: runbook `publicar-branch-pr.md` §5 (Settings → Rules → Rulesets → `CI Check`).
- **HITL-047, parte 3:** a sonda no Cloud Run, comando a comando. Runbook `../base/03-infra-runbook/hospedagem-s5.md` §7 (a resposta no §7.8).
- **HITL-050 (antes de qualquer deploy da API):** a migration do consentimento no projeto real. Runbook `../base/03-infra-runbook/consentimento-historico.md`.
- **HITL-046, bloco E (depois do deploy real):** runbook `../base/03-infra-runbook/spike-s3.md`.

Responda só com sim/não, conforme/diverge, avisos, números e as escolhas pedidas.

## Próximo prompt

```text
HITL-037 (17º ciclo): <o número do PR, se abriu; os 5 checks (secrets, quality, test, db, image); o job db (passed); o merge commit; ou "ainda não abri">.
Check image obrigatório no ruleset CI Check: <sim/não>.
HITL-047 parte 3: <as linhas do §7.8 do runbook hospedagem-s5, ou "ainda não">.
HITL-050: <o §6 do runbook consentimento-historico, ou "ainda não">.

Push do spike/s1-extraction: <autorizado no fim de cada etapa / não autorizado>.

Lembrem sempre de atualizar o docs/ e o README com o estado do projeto, para tudo ficar alinhado.

Equipe, sigam em ciclo estrito de DevSecOps (AGENTS.md), em batelada de etapas com checkpoint no STATE.md entre elas e um commit atômico por etapa (ou por fatia). Trilhas, nesta ordem:
(0) a sincronização, o PR do 17º ciclo (conferido no GitHub, nunca pela declaração), o check image no ruleset (pela API: gh api repos/<dono>/<repo>/rules/branches/master), o HITL-047 parte 3 e o HITL-050, se vierem neste prompt;
(1) a F1-PORTAL-06, a página /conta/analises inteira, com a avaliação pelo portal e o caso do test:db da página;
(2) a F1-AUTH-01 no código (o AuthCodeSchema na forma exata do UUID v4 em minúsculas), com o caso do job db;
(3) se a parte 3 do HITL-047 vier conforme: o keepAliveTimeout pela medida, a decisão do modo ultimo-xff e o runbook do deploy real.

Restrições da sessão:
- Nada gasta cota de LLM nem chama o Supabase real. A API é provada contra o PostgREST e o Redis simulados, em socket real; o portal, contra o GoTrue e a API simulados; a extensão, no Edge com o IdP e o BFF falsos (que imitam a API real: o id do servidor em todo ApiError, cuidado 40); o banco, contra a pilha local (Docker com a CLI 2.120.0 conferida pelo checksums.txt e o psql 17.11 do scratchpad da sessão 38; se ele não existir mais, perguntem antes de baixar). A prova que vale é o job db do PR. Tudo que tocar o projeto real ou o Google Cloud é HITL.
- Push só se este prompt ou o humano no chat autorizar; quando autorizado, no fim de cada etapa, depois do git fetch e do portão (prepush.sh: gitleaks 8.30.1 conferido e a varredura pública), lendo os achados da varredura ANTES do push.
- O repositório é PÚBLICO: nenhum caminho local, e-mail, host real (inclusive o host chromiumapp da extensão e a URL run.app da sonda) ou ID de scratchpad em arquivo rastreado nem em mensagem de commit (cuidado 35). Fixture com cara de token ou chave nasce em tempo de execução desde o 1º commit (cuidados 14 e 38). Não commitem o next-step.md editado pelo humano antes de reescrevê-lo.
- Sincronização (cuidado 41): antes de tudo, procurem " (" no repositório e no cofre (sem node_modules); com cópia nova, parem e perguntem.
- Mutação (cuidados 40 a 43): antes de toda rodada, anchors_check.py <raiz> <scripts>, o git add dos arquivos da fatia e tree_check.py <repo> save; depois, tree_check.py check, o git diff e o anchors_check de novo. Nenhuma rodada em paralelo. Os mutantes do E2E em lotes de 3 ou 4, em primeiro plano.
- Script com barra invertida (\n, \., \d) só pela ferramenta Write ou Edit, nunca por heredoc (cuidados 33 e 43: mais um quebrou na sessão 38).
- Se a janela de contexto apertar, parem no fim de uma etapa, gravem o STATE e gerem o next-step com o que falta (AGENTS §4.4).

FASE 1 [ORCHESTRATOR]
- Leiam o STATE.md (bloco da sessão 38), o HITL-QUEUE.md (037 no 17º ciclo, 046, 047, 050) e o TRILHAS.md (tabela e os cuidados 7, 14, 33, 35, 36, 37, 38, 39, 40, 41, 42 e 43). Rodem git fetch, gh pr list --state all --limit 3 e gh pr view <n> --json state,mergeCommit,headRefOid,statusCheckRollup do PR do 17º ciclo, os logs do job db (as contagens) e do image (a linha "imagem conforme: N entradas"), e o ruleset do master pela API. Registrem a divergência se o prompt e o GitHub discordarem.
- Copiem as ferramentas do scratchpad da sessão 38 e confiram o zip do gitleaks e o da CLI pelo checksums.txt: mutlib.py, tree_check.py, anchors_check.py, apply_blocks.py, edit_repo2.py, prepush.sh, scan_public.py, publish_docs.py, regen_contratos.py, check_map.py, dbenv.sh (corrijam o caminho do psql), mut_ext10.py, mut_hist.py, mut_portal06.py, mut_portal03.py, mut_portal03_edge.py, mut_consent_api.py, mut_api06.py, o gitleaks, o supacli e o dl-pg.
- Leiam os ADRs: o ADR-031 (D4, §7.2 a §7.9, em especial a §7.9 D9.5 e as condições H1 a H10), o ADR-027 (o login do portal, a CSP com nonce, o logout por POST com Origin exato e Sec-Fetch-Site), o ADR-028 (os critérios: o cliente da API do portal, o formulário sem JS e o 303), o ADR-029 (exportar e excluir: o formulário protegido e os avisos), o ADR-004 (D7 e a emenda da sessão 38, condições A1 a A5) e o ADR-014 (as classes, com a emenda da sessão 38).
- Do threat-model, leiam T33, T38, T41, T48, T50, T51, SR-25 a SR-28 e a §9.
- Leiam o código antes de propor: apps/web-portal/src (a página /conta/dados e o server/account.ts, o server/api-client.ts e o server/notices.ts, o proxy.ts, a sessão e o selo, os testes de integração com o next start e o E2E do portal), apps/api/src/presentation/routes/account.ts e feedback.ts, o application/account/analyses-cursor.ts; para a F1-AUTH-01, o packages/contracts/src/auth.ts, o apps/extension/src/auth/redirect.ts, o apps/api/src/infrastructure/supabase/gotrue-token-client.ts, o apps/web-portal/src/server/gotrue.ts, os testes de contrato do GoTrue do job db e o supabase/config.toml (o Mailpit da pilha).

ETAPA 0: sincronização e HITL [ORCHESTRATOR] + [QA_EVALS]
- A busca das cópias " (" e o git fsck. O PR do 17º ciclo: gh pr checks <n> --watch. Vermelho no image: gh run view --log-failed; a linha "VIOLAÇÃO <regra> <caminho>" diz o que corrigir (nunca afrouxando a regra). Vermelho no db: só o teste, nunca a asserção. Depois do merge, a branch avança por fast-forward até o merge commit do master.
- Com a parte 3 do HITL-047 no prompt: registrem os números no ADR-030 (§8.6), no spike-metrics §6 e no HITL-047; "ultima_e_forjada: nao" com 2 entradas libera o modo ultimo-xff para o deploy real; "sim" ou 1 entrada o proíbe. Os caminhos crus decidem se a regex do caminho cru do cors.ts continua valendo depois do GFE (condição 18).
- Com o §6 do HITL-050 no prompt: o ADR-031 (§7.7), o threat-model e o HITL-050.

ETAPA 1: F1-PORTAL-06, a página /conta/analises [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS] (ADR-031 §7.9 D9.5)
- Desenho antes, como emenda do ADR-031 (§7.10), com as condições do [APPSEC] numeradas, decidindo:
  (a) a página como Server Component sem JS próprio: a sessão pelo cookie selado (sem sessão, o redirecionamento de sempre ao login), a chamada servidor a servidor ao GET /v1/account/analyses pelo cliente da API do portal (o Bearer da sessão, destino fixo, prazo, teto da resposta, a página revalidada pelo AccountAnalysesPageSchema), e o mapa de cada desfecho (200, a lista vazia com a opção desligada mostrando só o convite para ligar a opção em /conta/dados, 400 do cursor adulterado, 401 pela renovação de sempre, 429 e 503 como "indisponível agora", sem nunca mostrar o message do servidor);
  (b) a "próxima página" por link com o cursor opaco, conferido no portal pelo AccountAnalysesCursorSchema antes da chamada (o cursor fora da forma não sai do portal); "voltar ao começo" por link sem cursor; nenhum outro parâmetro aceito;
  (c) a tabela: a data no fuso de Brasília, a nota, o veredito e o caminho pelos rótulos (um catálogo do portal, exaustivo por enum), e a avaliação já dada; nunca o id completo na tela além do "código da análise" (decidam se mostra o id para o suporte);
  (d) a avaliação pelo portal: um formulário por linha (POST para uma rota de servidor do portal, com o Origin exato e o Sec-Fetch-Site same-origin, como o logout, e o id da análise vindo de um campo oculto conferido pelo UUID e pela página que o portal acabou de servir, decidindo como provar que o id é de uma linha mostrada sem estado no servidor: por exemplo, um selo curto com os ids da página, com o anel próprio, ou só a RLS e o 404 sem oráculo do ADR-031 D4), que chama o mesmo POST /v1/analyses/:analysisId/feedback da extensão servidor a servidor (sem Origin) e volta com 303 e o aviso; o motivo só com "discordo", da lista fechada;
  (e) os cabeçalhos e a CSP de sempre (SR-26), o no-store na página e o limite da classe historico (10 por minuto: a página não pode chamar a API mais de uma vez por visita).
- Testes antes: a unidade da lógica da página (o mapa dos desfechos, o cursor conferido antes da rede, um pedido por visita), a integração com o next start (a API simulada com datas e cursor; o 303 da avaliação com e sem Origin; o cursor adulterado nunca sai do portal) e o E2E do portal no Edge em 3 rodadas; o mut_portal07.py (U-, I-, Q-).
- O caso do test:db da página (só se prova no PR): o analysesPage contra o PostgREST real da pilha local (a ordem, o or cru com empates de microssegundo plantados como postgres em lotes de até 100, o in.(…) das avaliações e a RLS: B não vê as linhas de A). Lembrem que nada grava sem a opção ligada (cuidado 41).

ETAPA 2: F1-AUTH-01 no código [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS] (emenda da sessão 38 do ADR-004 D7, A1 a A5)
- O AuthCodeSchema na forma exata do UUID v4 em minúsculas no contrato; a extensão (parseAuthRedirect), a API (a troca e o gotrue-token-client) e o portal (o server/gotrue.ts, pelo contrato ou com o teste que prende a igualdade) passam a recusá-lo fora da forma antes de qualquer rede. As fixtures que mudam: o newCodeCanary do E2E (UUID v4 único por chamada), o codigo-1234 do api-client.test.ts da extensão, os casos de forma larga do auth.test.ts dos contratos, os testes da troca na API e no portal. O DOC-01 (a §4.8 e a §9 do contratos-zod pelo regen_contratos.py).
- O caso do job db: um código real da pilha local pelo fluxo de e-mail com PKCE (POST /auth/v1/otp com code_challenge e code_challenge_method=s256, o link lido no Mailpit da pilha, o GET /auth/v1/verify que redireciona com ?code=), o AuthCodeSchema.parse(code) e a troca grant_type=pkce com ele. Conferir antes, no supabase/config.toml, que o Mailpit está ligado no CI.
- Testes antes, 100% nos pacotes, o E2E da extensão em 3 rodadas (o login muda de fixture) e o do portal em 3 rodadas; a mutação: o mut05a1.py de novo e os mutantes novos (a maiúscula aceita, a versão 1 aceita, 35 e 37 caracteres, o espaço nas pontas, o z.uuid() frouxo, a cópia do portal divergente).

ETAPA 3 (só com a parte 3 do HITL-047 conforme): o deploy real no papel
- O keepAliveTimeout e o headersTimeout pela taxa medida (emenda do ADR-007 D4, com o teste que trava os padrões); o runbook do deploy real (Cloud Run com a imagem da API do commit do master, as variáveis do serviço pelo ADR-030 D5 com API_CLIENT_IP_SOURCE=ultimo-xff e API_BEHIND_PROXY=true, o Vercel com o portal, a Redirect URL do portal hospedado, a extensão com a URL run.app, o rollback) e o HITL novo; nenhum deploy pela equipe.

PORTÃO E FASE 4 [SCRIBE]
- O portão: o turbo build typecheck lint test em série, sem cache, com --continue; o depcruise; o test:db inteiro na estação (o build do @trampo/contracts antes; o caso do md5 com CRLF do auth-hook é o conhecido, cuidado 38); o E2E do portal em 3 rodadas depois do build (o portal muda nas duas etapas); o E2E da extensão em 3 rodadas (a Etapa 2 muda as fixtures do login). O caso chunked do edge-socket.test.ts falha às vezes sob carga (QA-02): rodem de novo e registrem.
- Antes de cada push, o prepush.sh, lendo os achados. Push sem force. Achado do gitleaks em commit ainda local se corrige refazendo o commit.
- STATE a cada etapa. No fim: SESSION-LOG (só acréscimo); BACKLOG (F1-PORTAL-06, F1-AUTH-01); TRILHAS.md (tabela e o cuidado novo); as emendas dos ADRs 031 e 004; o threat-model (as linhas da §9, se houver residual novo); o contratos-zod regerado pelo regen_contratos.py com a linha da §9; o mapa do guia (check_map.py), o 01 e o 02 do guia; o docs/ pelo publish_docs.py, com o gitleaks dir docs e a busca de " (" antes do commit; o README com o status do dia; o HITL-037 com o ciclo; o next-step (status, pendências e o prompt).
- O cofre ../base não é versionado. Backup no scratchpad antes de editar. O ADR-004, o ADR-008 e o golden-dataset-spec são CRLF (o ADR-008 tem linhas LF antigas: não as "corrijam"), e o resto é LF, conferido por bytes. Editem o cofre pelo apply_blocks.py, com --check antes.

AO FINAL: o próximo prompt gerado deve ser tão completo quanto este, com as funcionalidades complexas que vierem a seguir, porque será rodado num modelo mais poderoso. Exemplos:
- o deploy real no Cloud Run e no Vercel por HITL (com a sonda antes) e o bloco E do spike S-3;
- a F1-EVL-01 (golden dataset com gate de CI por provedor e modelo);
- o build de produção da extensão (PRE-LOJA-01);
- o Secret Manager e o Workload Identity Federation da Fase 2;
- o ADR da Fase 2 (F2-EXP-00) e o Threat Model v3, se o humano abrir a Fase 2.
```
