# Próximo passo: o PR do 15º ciclo, a sincronização fora do repositório, a S-5a e a S-5b para o Cloud Run, a F1-EXT-10 e o histórico no portal

> **Última entrega, sessão 35 (2026-11-28):** o 14º ciclo fechou (PR #32). A F1-SEC-03 subiu o Next.js para o 16.4.5 e fixou o `fast-uri` por `overrides`, com a triagem escrita. A F1-API-06 fechou no código com a fatia 6 (o consentimento do histórico):
>
> - 6a, o banco: `test:db` 231 na estação, D6- 28/28;
> - 6b, a API e a ligação no `composeApp`: 4.289 testes a 100%, C6- 27/27;
> - 6c, o portal: E2E no Edge 3 × 33/33, U-/I-/Q- 20/20.
>
> Detalhes no `SESSION-LOG`; trilhas e cuidados em `../base/00-orquestracao/TRILHAS.md` (cuidado 41 novo).

## Pendências do humano

- **HITL-051 (antes da próxima sessão):** tirar a pasta `Repos` da sincronização em nuvem (OneDrive ou Google Drive). Há cópias de conflito ` (1)` até dentro do `.git`, e essa é a causa provável dos mutantes "presos". Runbook `../base/03-infra-runbook/sincronizacao-repos.md`.
- **HITL-037, 15º ciclo:** abrir o PR do `spike/s1-extraction` para o `master`, conferir os 4 checks e mergear com merge commit. O job `db` roda o `consent.db.test.ts` pela 1ª vez (esperado: 231 passed). Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§4 a §6).
- **HITL-050 (depois do job `db` verde):** a migration do consentimento no projeto real, com o §5 do HITL-049 junto e a 1ª opção ligada e desligada numa conta de teste. Runbook `../base/03-infra-runbook/consentimento-historico.md`. **Nenhum deploy da API com o gravador antes dele.**
- **HITL-046, bloco E (depois do deploy real):** runbook `../base/03-infra-runbook/spike-s3.md`.
- **HITL-047, parte 3 (depois da S-5b):** a sonda no Cloud Run. Runbook `../base/03-infra-runbook/hospedagem-s5.md` §6.

Responda só com sim/não, conforme/diverge, avisos, números e as escolhas pedidas.

## Próximo prompt

```text
HITL-051: <o programa que sincronizava; a pasta fora da sincronização (sim/não); as cópias (1) apagadas (sim/não, quantas); git status limpo e git fsck sem erro (sim/não)>.
HITL-037 (15º ciclo): <o número do PR, se abriu; os 4 checks; o job db (passed); o merge commit; ou "ainda não abri">.
HITL-050: <o §6 do runbook, ou "ainda não">.

Push do spike/s1-extraction: <autorizado no fim de cada etapa / não autorizado>.

Equipe, sigam em ciclo estrito de DevSecOps (AGENTS.md), em batelada de etapas com checkpoint no STATE.md entre elas e um commit atômico por etapa (ou por fatia). Trilhas, nesta ordem:
(0) o HITL-051 (conferir antes de qualquer mutação), o PR do 15º ciclo, se existir, e o HITL-050, se vier neste prompt;
(1) a S-5a para o Cloud Run (ADR-030 §8.2 D2 e D8, §8.3 e §8.4), inteira;
(2) a S-5b (o Dockerfile, a varredura da imagem no CI, a imagem da sonda e o resumo de telemetria no fim do pedido);
(3) a F1-EXT-10 no código (o "concordo/discordo" no Side Panel, ao lado do "Código da análise"), com o desenho antes;
(4) se a janela permitir, o histórico no portal (/conta/analises): o desenho e a rota de listagem na API;
(5) se ainda sobrar janela, o desenho da F1-AUTH-01 (o AuthCodeSchema como UUID).

Restrições da sessão:
- Nada gasta cota de LLM nem chama o Supabase real. A API é provada contra o PostgREST e o Redis simulados, em socket real; o portal, contra o GoTrue e a API simulados; a extensão, no Edge com o IdP e o BFF falsos (que imitam a API real: o id do servidor em todo ApiError, cuidado 40); o banco, contra a pilha local (Docker com a CLI 2.120.0 conferida pelo checksums.txt e o psql 17.11 do scratchpad da sessão 35; se ele não existir mais, perguntem antes de baixar). A prova que vale é o job db do PR. Tudo que tocar o projeto real ou o Google Cloud é HITL.
- Push só se este prompt ou o humano no chat autorizar; quando autorizado, no fim de cada etapa, depois do git fetch e do portão (prepush.sh: gitleaks 8.30.1 conferido e a varredura pública), lendo os achados da varredura ANTES do push.
- O repositório é PÚBLICO: nenhum caminho local, e-mail, host real (inclusive o host chromiumapp da extensão) ou ID de scratchpad em arquivo rastreado nem em mensagem de commit (cuidado 35). Fixture com cara de token nasce em tempo de execução desde o 1º commit (cuidados 14 e 38). Não commitem o next-step.md editado pelo humano antes de reescrevê-lo.
- **Sincronização (HITL-051, cuidado 41):** antes de tudo, procurem cópias com " (1)" no nome dentro do repositório e do cofre (sem node_modules). Se ainda houver, ou se o HITL-051 não veio, parem antes de qualquer mutação e perguntem: a sincronização regrava arquivos vivos. Nunca commitem um arquivo " (1)"; confiram o docs/ por conteúdo antes do commit de docs.
- **Mutação (cuidados 40 e 41):** antes de toda rodada, anchors_check.py <raiz> <scripts de mutação> e tree_check.py <repo> save; depois, tree_check.py <repo> check e anchors_check.py de novo. Nenhuma rodada em paralelo com outra; rodada com mutante preso não vale e se refaz. Teste que falha com o sintoma de um mutante: confiram a âncora primeiro.
- Se a janela de contexto apertar, parem no fim de uma etapa, gravem o STATE e gerem o next-step com o que falta (AGENTS §4.4).

FASE 1 [ORCHESTRATOR]
- Leiam o STATE.md (bloco da sessão 35), o HITL-QUEUE.md (037 no 15º ciclo, 046, 047, 050 e 051) e o TRILHAS.md (tabela e os cuidados 7, 14, 26, 33, 35, 37, 38, 39, 40 e 41). Rodem git fetch, gh pr list --state all --limit 3 e gh pr view <n> --json state,mergeCommit,headRefOid,statusCheckRollup do PR do 15º ciclo, e o log do job db (as contagens). Registrem a divergência se o prompt e o GitHub discordarem: nunca fechem um ciclo pela declaração.
- Copiem as ferramentas do scratchpad da sessão 35 e confiram o zip do gitleaks e o da CLI pelo checksums.txt: mutlib.py, tree_check.py, anchors_check.py, apply_blocks.py, edit_repo2.py, prepush.sh, scan_public.py, publish_docs.py, regen_contratos.py, check_map.py, dbenv.sh (corrijam o caminho do psql para o scratchpad novo), mut_consent_db.py, mut_consent_api.py, mut_portal06.py, mut_api06.py, mut_analyses_db.py, mut_account_api.py, mut_portal03.py, mut_portal03_edge.py, o gitleaks, o supacli e o dl-pg. Os scripts de mutação recebem a raiz por --root=.
- Leiam os ADRs: o ADR-030 inteiro (em especial o §8: D1, D2, D5, D6, D7 e D8, as condições 2, 3 e 15 a 18 do §8.3 e a partição do §8.4); o ADR-007 (D3 a D6 e as emendas); o ADR-014 (D4, D10 e as emendas da sessão 34); o ADR-004 (D8 item 4, o limitador antes do JWT); o ADR-010 (D5, D6 e a emenda da sessão 35); o ADR-031 (§7.2 a §7.6, para o histórico no portal e o feedback); o ADR-025 (D10 e as emendas, para o Side Panel) e o ADR-017 (o analysisId e a emenda da sessão 34).
- Do threat-model, leiam T38, T43, T46, T53, T54, T55, SR-12, SR-17, SR-26 e a §9.
- Leiam o código antes de propor: apps/api/src/presentation (build-app.ts, edge/client-address.ts, edge/behind-proxy-env.ts, edge/edge-env.ts, edge/pre-auth-limit.ts, edge/rate-limit.ts, edge/timeouts.ts, edge/cors.ts, routes/analysis-feedback.ts), apps/api/src/composition (compose-app.ts e production-app.ts), apps/api/src/main.ts, apps/api/src/application/telemetry e a InMemoryTelemetry, o .env.example; apps/extension/src (o painel, a porta trampo/sidepanel/v1, o api-client e a lista ROUTES, o background) e os testes vizinhos (edge-socket, pre-auth-limit, rate-limit, behind-proxy-env, compose-app, cors-routes, feedback-cors).

ETAPA 0: HITL-051, o PR do 15º ciclo e o HITL-050 [ORCHESTRATOR] + [QA_EVALS]
- A busca das cópias " (1)" (repositório e cofre, sem node_modules) e o git fsck. Com o HITL-051 conforme e nenhuma cópia, sigam; senão, parem e perguntem.
- gh pr checks <n> --watch. Verde: registrem no STATE e no HITL-037. Vermelho no db: gh run view --log-failed e corrijam só o teste (nunca afrouxando a asserção). Ponto frágil: os 4 casos do lock no consent.db.test.ts medem tempo (≥ 2 s com o lock de 4 s; < 2 s sem a opção); se o runner for lento demais, aumentem o lock, nunca a faixa.
- Com o §6 do HITL-050 no prompt: registrem no ADR-031 (§7.7), no threat-model (a residual "nada gravado em produção antes do HITL da migration" fecha) e no HITL-050.

ETAPA 1: S-5a, a borda para o Cloud Run [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS] (ADR-030 §8.2 D2 e D8, §8.3, §8.4)
- Desenho antes do código, como emenda do ADR-007 D5 e do ADR-014 D10, decidindo:
  (a) a ordem dos boots: hoje o readApiBehindProxy exige que API_BEHIND_PROXY=true venha com saltos no TRUST_PROXY; o modo ultimo-xff pede API_BEHIND_PROXY=true com TRUST_PROXY=false. Uma função só (o "modo de IP") lê API_CLIENT_IP_SOURCE (socket | ultimo-xff; ausente = socket só em NODE_ENV=test exato, como o API_BEHIND_PROXY), API_BEHIND_PROXY e TRUST_PROXY juntos e recusa toda combinação incoerente sem ecoar valor: ultimo-xff sem API_BEHIND_PROXY=true, ultimo-xff com TRUST_PROXY, socket com API_BEHIND_PROXY=true sem saltos, e qualquer EDGE_AUTH_KEYS presente (mesmo vazio);
  (b) o ponto único do IP: um decorator ou uma função do buildApp (clientIp(request)) usada pelo limitador antes do JWT (pre-auth-limit), pelo rate limit por IP (rate-limit, com o clientAddressBucket) e por qualquer outro lugar que use request.ip (procurem com grep: request.ip, request.ips, x-forwarded-for, x-real-ip, forwarded). No modo ultimo-xff: a última entrada do X-Forwarded-For depois do split por vírgula e do trim (o Node junta cabeçalhos repetidos com ", "), conferida por net.isIP; vazia, ausente, com porta, com colchetes ou fora da forma: o balde único do ADR-014 D4 (INVALID_ADDRESS_BUCKET), nunca outra posição, nunca o socket;
  (c) o SIGTERM: uma função testável de encerramento (fora do main.ts, com o relógio injetado) que fecha o servidor, encerra os streams SSE abertos (o cliente recebe o fim, nunca um result pela metade) e força o exit antes de 10 s (um prazo de 8 s com o timer unref); o main.ts só a liga;
  (d) a recusa da SUPABASE_SECRET_KEY presente no boot (mensagem fixa), fora do .env.example.
- Testes antes do código: unidade do modo de IP (a tabela inteira de combinações e de cabeçalhos: IPv4, IPv6, IPv4 mapeado, com porta, com espaços, vazio, várias entradas, cabeçalho repetido, 200 entradas, 8 KiB, caracteres de controle), o boot recusando cada combinação sem eco (o valor-canário nunca na mensagem nem no log), o encerramento com o relógio (o SSE aberto termina, o exit forçado aos 8 s, nada depois), e o socket real por um proxy reverso local em Node em test/support (o GFE simulado: acrescenta ", <IP do socket>" ao X-Forwarded-For que o cliente mandou): o cliente forja X-Forwarded-For: 203.0.113.7 e a API conta pelo 127.0.0.1 (o limitador antes do JWT e o rate limit por IP no mesmo balde), com o controle positivo (sem o proxy, no modo ultimo-xff, todo pedido cai no balde único). Os testes de socket real seguem o QA-02 (socket-deadlines.ts).
- 100% nas 4 métricas; o threat-model com o T53 verificado no código (a sonda ainda decide no Cloud Run); a §9 se algo ficar aceito.
- Mutação dirigida (mut_s5a.py): a primeira entrada em vez da última; sem o net.isIP; o socket como fallback; o boot aceitando ultimo-xff com TRUST_PROXY; o boot aceitando EDGE_AUTH_KEYS vazio; a SECRET_KEY aceita; o rate limit usando request.ip direto; o encerramento sem o exit forçado; o SSE não fechado no encerramento.

ETAPA 2: S-5b [DEV] + [APPSEC] + [QA_EVALS] (ADR-030 §8.4, D6 e D7)
- Dockerfile da API: o node na versão exata do CI, por digest; pnpm deploy --prod do @trampo/api; usuário sem privilégio; só o dist e o node_modules de produção; PORT e 0.0.0.0 (o contrato do Cloud Run, F17); sem .env* (o .dockerignore com lista positiva). A imagem não leva o minimatch nem o lint (provem pela lista de pacotes da imagem).
- A varredura do sistema de arquivos da imagem no CI (um job novo sem segredo, a ferramenta por versão e sha256 conferidos, a política no @trampo/ci-policy com teste): nenhum segredo, nenhum .env, nenhum arquivo de teste, o usuário não-root.
- A imagem da sonda (fora do apps/api, sem nenhuma variável do projeto): /health, o eco da última entrada do X-Forwarded-For e do número de entradas (nunca o IP inteiro em log), e um SSE sintético de 45 s. Os comandos exatos da sonda (gcloud e PowerShell) no runbook hospedagem-s5 §6.
- O resumo de telemetria no fim do pedido (F1-OBS-03, D6): a linha telemetria_resumo sai no onResponse quando passaram 15 min desde a última, pelo relógio injetado; nenhum timer novo no processo (um teste conta os timers); a linha só com contadores (SR-12).
- Mutação dirigida do resumo e da política da imagem.

ETAPA 3: F1-EXT-10, o "concordo/discordo" no Side Panel [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS] (emenda do ADR-025; ADR-031 D4)
- Desenho antes, como emenda do ADR-025: a mensagem nova na porta trampo/sidepanel/v1 (Zod nas duas pontas; o painel manda só o analysisId do relatório que ele mesmo mostra, o agreement e o reason do contrato, nunca um id digitado), a rota de feedback na lista ROUTES do api-client da extensão (POST /v1/analyses/:analysisId/feedback, pelo analysisFeedbackPath do contrato, que lança fora do UUID), os textos de 204 ("avaliação registrada"), 404 PROIBIDO ("esta análise não foi guardada": o histórico desligado é o caso normal, e o texto convida a ligar a opção no portal, sem link clicável fora da lista), 429 e 503 ("não confirmado"), e as barreiras B1 a B5 do ADR-004 D10 intactas (o painel não ganha rede).
- O botão só aparece com um relatório na tela; um clique por análise (o painel guarda o estado em memória, nunca em storage); o motivo só com "discordo".
- Testes antes; E2E no Edge em 3 rodadas com o BFF falso imitando a API real (o 204, o 404 da análise não guardada, o 429 e o 503; o id do servidor em todo ApiError); o M-15 e o F- do mut_api06.py de novo se o cors.ts mudar; mutação nova da extensão (mut_ext10.py, com o tree_check e o anchors_check).

ETAPA 4 (se a janela permitir): o histórico no portal (/conta/analises) [ARCHITECT] + [APPSEC] (+ [DEV] se sobrar)
- Desenho como emenda do ADR-031 (ou ADR novo): GET /v1/account/analyses na API (a classe de limite: conta é estrita demais para paginar, proponham uma), paginado pelo mesmo cursor cru do §7.3, até 50 por página, o cursor opaco e assinado ou só o par (created_at cru, id) validado; a página sem JS próprio (a data, a nota, o veredito e o caminho; nunca o texto da vaga), com "próxima página" por link; o feedback pelo portal servidor a servidor (o mesmo POST da extensão, sem Origin); e o que a página mostra com a opção desligada (nada, e o convite para ligar). Condições do [APPSEC] numeradas; nenhum código antes do desenho.

ETAPA 5 (se ainda sobrar janela): o desenho da F1-AUTH-01 (o AuthCodeSchema como UUID nos dois provedores, HITL-046), sem código.

PORTÃO E FASE 4 [SCRIBE]
- O portão: o turbo build typecheck lint test em série, sem cache (com --continue para ver todos os pacotes); o depcruise; o test:db inteiro na estação (o build do @trampo/contracts antes; cuidado 39); o E2E do portal em 3 rodadas depois do build, se o portal mudar; o E2E da extensão no Edge em 3 rodadas, se a extensão mudar. O caso chunked do edge-socket.test.ts falha às vezes sob carga (QA-02): rodem de novo e registrem, nunca o afrouxem.
- Antes de cada push, o prepush.sh, lendo os achados. Push sem force. Achado do gitleaks em commit ainda local se corrige refazendo o commit.
- STATE a cada etapa. No fim: SESSION-LOG (só acréscimo); BACKLOG (S-5a, S-5b, F1-OBS-03, F1-EXT-10 e o histórico no portal); TRILHAS.md (tabela e o cuidado novo); as emendas dos ADRs 007, 014, 030, 025 e 031; o threat-model (T53 no código, as linhas da §9); o contratos-zod regerado pelo regen_contratos.py com a linha da §9, se o contrato mudar; o mapa do guia (check_map.py) e o 02 do guia (a borda do Cloud Run); o docs/ pelo publish_docs.py, com o gitleaks dir docs e a busca de " (1)" antes do commit; o HITL-037 com o ciclo; o runbook hospedagem-s5 §6 com os comandos da sonda; o next-step (status, pendências e o prompt).
- O cofre ../base não é versionado. Backup no scratchpad antes de editar. O ADR-004, o ADR-008 e o golden-dataset-spec são CRLF (o ADR-008 tem 57 linhas LF antigas: não as "corrijam"), e o resto é LF, conferido por bytes. Editem o cofre pelo apply_blocks.py, com --check antes. Scripts e patches com barra invertida vão pela ferramenta Write ou Edit, nunca por heredoc (cuidados 33 e 40); arquivos do repositório pelo edit_repo2.py (pares num .py escrito pela ferramenta Write), que preserva o CRLF; nada de sed -i em arquivo CRLF.

AO FINAL: o próximo prompt gerado deve ser tão completo quanto este, com as funcionalidades complexas que vierem a seguir, porque será rodado num modelo mais poderoso. Exemplos:
- o deploy real no Cloud Run e no Vercel por HITL (com a sonda antes), e o bloco E do spike S-3;
- o histórico no portal no código;
- a F1-AUTH-01 no código;
- a F1-EVL-01 (golden dataset com gate de CI por provedor e modelo);
- o build de produção da extensão (PRE-LOJA-01).
```
