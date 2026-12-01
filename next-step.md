# Próximo passo: o PR do 19º ciclo, o resto do deploy real e a F1-EVL-01 com o build de loja da extensão

> **Última entrega, sessão 40 (2026-11-30):** o 18º ciclo fechou (PR #36 em `6ac070c`, 239 passed no `db`). O HITL-052 andou: a API e o portal estão no ar, e as condições 18 e 6 vieram conformes. O login do portal hospedado caía na Site URL porque o GoTrue compara a Redirect URL exata com a URL inteira, query incluída, e o portal mandava `?st=`. **`dc044cc`:** o `redirect_to` agora é igual à Redirect URL exata, o `state` saiu do fluxo, o retorno aceita só o `code`, e o job `db` prende a regra do GoTrue (ADR-027 §13; E2E 3 × 39/39, mutação 14/14). Detalhes no `SESSION-LOG`; cuidados no `TRILHAS.md` (cuidado 45 novo).

## Pendências do humano

- **HITL-037, 19º ciclo:** os commits `dc044cc` e o de docs estão **só no local** (o prompt da sessão 40 não autorizou push). Autorize o push ("push autorizado") ou faça você mesmo, depois abra o PR do `spike/s1-extraction` para o `master`, confira os 5 checks e faça o merge com merge commit. O job `db` roda pela 1ª vez o `redirect-allowlist.db.test.ts`: **esperado 245 passed**. Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§3 a §6).
- **HITL-052, continuação (depois do merge):** confira se o Vercel reimplantou o portal com o merge novo (runbook `deploy-real.md` §5.1: no DevTools, o `redirect_to` **sem** `?st=`). Depois faça os §4.2, §4.3, os *previews* (§5 passo 3), o §7 e responda pelo §9. O `curl.exe` do §4.1 já leva `-H "Content-Length: 0"`. O aviso do Turborepo no build do Vercel é esperado: não mexa no `turbo.json`. **A API hospedada gasta a cota real do LLM.**
- **HITL-049 (opcional, sem ação no banco):** se quiser, confira no histórico do SQL Editor a data em que aplicou a migration da retenção (313 execuções contra cerca de 55 esperadas).

Responda só com sim/não, conforme/diverge, avisos, números e as escolhas pedidas.

## Próximo prompt

```text
HITL-037 (19º ciclo): <push feito e PR mergeado / ainda não>; checks: <5 verdes / qual caiu e a linha do expect>
HITL-052 (deploy real, continuação): <ainda não / as respostas do §9 do runbook deploy-real>
- portal_reimplantado: <sim/não>; redirect_to_sem_query: <sim/não>
- respostas_nao_200_espacadas: <N>; exclusao_logs: <sim/não>; previews_desligados: <sim/não>
- §7: login_portal <conforme/diverge>; ligar <conforme/diverge>; recarregar <conforme/diverge>; analisar <conforme/diverge>; avaliar <conforme/diverge>; desligar <conforme/diverge>; contagem final <N>
- bloco E do HITL-046: E1 <pelo "Como responder" do spike-s3>; E2 <o login do portal chegou à /conta: sim/não>
- custo_do_mes: <R$>

Push do spike/s1-extraction: autorizado no fim de cada etapa.

Lembrem sempre de atualizar o docs/ e o README com o estado do projeto, para tudo ficar alinhado.

Equipe, sigam em ciclo estrito de DevSecOps (AGENTS.md), em batelada de etapas com checkpoint no STATE.md entre elas e um commit atômico por etapa (ou por fatia). Trilhas, nesta ordem:
(0) a sincronização, o PR do 19º ciclo (conferido no GitHub, nunca pela declaração; os logs do job db: 245 passed, com o redirect-allowlist.db.test.ts) e o HITL-052, se vier neste prompt;
(1) se o HITL-052 vier com respostas_nao_200_espacadas maior que 0: a emenda do keepAliveTimeout pela medida;
(2) a QA-03: os dois testes que oscilam sob carga (a janela de 60 ms do teste SSE da sonda e o invariante do panel-session.test.ts da extensão), sem afrouxar o que cada um prova;
(3) a F1-EVL-01: o gate de evals no CI, sem gastar cota e sem segredo no CI;
(4) a PRE-LOJA-01 e o build de produção da extensão, no papel e no código que não depende de chave (com o invariante do Site URL e a F1-AUTH-02);
(5) a F1-OBS-04 (o sinal de "discordo" por plataforma e por versão do prompt), só o desenho.

Restrições da sessão:
- Nada gasta cota de LLM nem chama o Supabase real ou a API hospedada. A API é provada contra o PostgREST e o Redis simulados, em socket real; o portal, contra o GoTrue e a API simulados (o GoTrue simulado segue a regra real do redirect_to, sem a do loopback, cuidado 45); a extensão, no Edge com o IdP e o BFF falsos (que imitam a API real: o id do servidor em todo ApiError, cuidado 40); o banco, contra a pilha local (Docker com a CLI 2.120.0 conferida pelo sha256 do checksums.txt e o psql 17.11 do scratchpad da sessão 39; se ele não existir mais, perguntem antes de baixar). A prova que vale é o job db do PR. Tudo que tocar o projeto real, o Google Cloud ou o Vercel é HITL.
- Memória e carga da estação (cuidados 44 e QA-03): parem a pilha do Supabase antes dos E2E e rodem as rodadas em primeiro plano, uma por comando; subam a pilha só para o test:db e os mutantes que dependem dela. Na sessão 40, com outros programas pesados abertos, dois testes de tempo passaram do prazo só na rodada do pacote inteiro: rodem de novo e registrem antes de qualquer mudança.
- Push só se este prompt ou o humano no chat autorizar; quando autorizado, no fim de cada etapa, depois do git fetch e do portão (prepush.sh: gitleaks 8.30.1 conferido e a varredura pública), lendo os achados da varredura ANTES do push. Achado do gitleaks em commit ainda local se corrige refazendo o commit.
- O repositório é PÚBLICO: nenhum caminho local, e-mail, host real (inclusive a URL run.app, a do Vercel e o host chromiumapp da extensão) ou ID de scratchpad em arquivo rastreado nem em mensagem de commit (cuidado 35). Fixture com cara de token, chave ou código de login nasce em tempo de execução desde o 1º commit (cuidados 14, 38 e 44). Host de teste só em `.test`, `.invalid` ou `exemplo.test`. Não commitem o next-step.md editado pelo humano antes de reescrevê-lo.
- Sincronização (cuidado 41): antes de tudo, procurem " (" no repositório e no cofre (sem node_modules); com cópia nova, parem e perguntem.
- Mutação (cuidados 40 a 43): antes de toda rodada, anchors_check.py <raiz> <scripts>, o git add dos arquivos da fatia e tree_check.py <repo> save; depois, tree_check.py check, o git diff e o anchors_check de novo. Nenhuma rodada em paralelo. Os mutantes do E2E em lotes de 3 ou 4, em primeiro plano. Confiram que cada mutante morre pelo comportamento, não só por um teste que compara texto. O anchors_check acusa um mutante cujo texto novo já existe noutra linha do arquivo: mudem o texto do mutante, nunca o código.
- Script com barra invertida (\n, \., \d, \b) só pela ferramenta Write ou Edit, nunca por heredoc (cuidados 33 e 43; a sessão 40 caiu nisso de novo num teste novo).
- Se a janela de contexto apertar, parem no fim de uma etapa, gravem o STATE e gerem o next-step com o que falta (AGENTS §4.4).

FASE 1 [ORCHESTRATOR]
- Leiam o STATE.md (bloco da sessão 40), o HITL-QUEUE.md (037 no 19º ciclo, 046, 052) e o TRILHAS.md (tabela e os cuidados 7, 14, 33, 35, 36, 39, 40, 41, 42, 43, 44 e 45). Rodem git fetch, gh pr list --state all --limit 3 e gh pr view <n> --json state,mergeCommit,headRefOid,statusCheckRollup do PR do 19º ciclo, os logs do job db (a contagem, e que o redirect-allowlist.db.test.ts e o auth-code.db.test.ts rodaram) e do image, e o ruleset do master pela API. Registrem a divergência se o prompt e o GitHub discordarem.
- Copiem as ferramentas do scratchpad da sessão 40 e confiram o zip do gitleaks e o da CLI pelo checksums.txt: mutlib.py, tree_check.py, anchors_check.py, apply_blocks.py, edit_lib.py, prepush.sh, scan_public.py, publish_docs.py, regen_contratos.py, check_map.py, dbenv.sh (corrijam o caminho do psql: ele aponta para o scratchpad da sessão 40, que copiou o dl-pg da 39), mut_portal08.py, mut_portal07.py, mut_auth01.py, mut05a1.py, mut_hist.py, mut_ext10.py, mut_portal06.py, mut_s5a.py, mut_s5b_image.py, o gitleaks, o supacli e o dl-pg (os que faltarem no 40 estão no scratchpad da sessão 39 ou da 38).
- Leiam os ADRs: o ADR-027 (§13, as condições C13.1 a C13.7), o ADR-030 (§8.2 D2 e D8, §8.6, §8.7 e as condições 4, 6, 18 e 19), o ADR-007 (D4, os prazos da borda), o ADR-004 (D7, D13, D15, §3, a implementação da F1-AUTH-01 e a emenda da sessão 40), o ADR-008 e o ADR-009 (o guard e a cadeia de provedores), o ADR-022 e o ADR-020 (os adapters do Groq e do Workers AI), o ADR-019 (o CI sem segredo) e o ADR-031 (D7, D8 e §7.10).
- Do threat-model, leiam T1, T2, T25, T28, T29, T41, T48, T53, T54, SR-04 e a §9 (a linha nova da regra do loopback do GoTrue). Do golden-dataset-spec (CRLF, conferido por bytes), o §8 (o aceite por efeito na nota e o ruído).
- Leiam o código antes de propor: evals/ (o gd1, os runners do S-1 e do S-4, o score.ts e o s1-effect.json), apps/api/src/infrastructure/llm (os adapters) e o application/llm/llm-output-guard.ts, apps/api/src/main.ts e o presentation/build-app.ts (o keepAliveTimeout e o headersTimeout de hoje), apps/probe/test/probe-server.test.ts e apps/extension/test/panel-session.test.ts (a QA-03), apps/extension/wxt.config.ts, o build-env.ts, o manifest, o src/auth (authorize-url.ts e redirect.ts: o ?st= e o invariante do Site URL) e o .env.example da extensão, e o .github/workflows/ci.yml com o @trampo/ci-policy.

ETAPA 0: sincronização e HITL [ORCHESTRATOR] + [QA_EVALS]
- A busca das cópias " (" e o git fsck. O PR do 19º ciclo: gh pr checks <n> --watch. Vermelho no db: gh run view --log-failed; só o teste, nunca a asserção. Se o redirect-allowlist.db.test.ts cair, confiram antes de tudo a entrada exata do additional_redirect_urls no supabase/config.toml e a versão do GoTrue da CLI (a regra é a do IsRedirectURLValid; se a CLI mudou, releiam a fonte). Vermelho no image: a linha "VIOLAÇÃO <regra> <caminho>". Depois do merge, a branch avança por fast-forward até o merge commit do master.
- Com o HITL-052 no prompt: registrem os números no ADR-030 (§8.7), no spike-metrics §6 e no HITL-052. A exclusão de logs fecha a condição 19 e a linha da §9; os previews fecham a condição 4; o redirect_to sem query e o login do portal até a /conta fecham o bloqueio do §7 e o E2 do bloco E (diverge: o [ARCHITECT] reabre o ADR-027 §13 com o que o DevTools mostrou, só nomes de parâmetro e status, nunca a URL); o §5 do HITL-050 conforme fecha a divergência do "não lida" (diverge: o [ARCHITECT] reabre o diagnóstico com o log da API); o bloco E1 do HITL-046 decide o aceite do ADR-004 (CA-12 e CA-15).

ETAPA 1 (só com respostas_nao_200_espacadas > 0): o keepAliveTimeout pela medida [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- Emenda do ADR-007 D4 e do ADR-030 D8: o keepAliveTimeout acima da ociosidade do GFE (decidam o valor pela medida e pela documentação oficial, com URL no SESSION-LOG), o headersTimeout acima dele, e o encerramento no SIGTERM ainda abaixo de 10 s com as conexões ociosas fechadas. Teste que trava os valores no boot e um teste de socket real com uma conexão ociosa reusada depois de 6 s. O mut_s5a.py de novo. O runbook deploy-real ganha a reimplantação da API.

ETAPA 2: QA-03, os testes que oscilam sob carga [QA_EVALS] + [DEV]
- Para cada um, primeiro a medida: rodem o pacote inteiro 3 vezes com a cobertura e anotem o tempo do caso; leiam o histórico dos runs do CI (gh run view --log) para ver se ele já oscilou lá.
- O teste SSE da sonda: a propriedade é "um evento por tique, numerado de 1 em 1, e o fim". Sem mudar o código da sonda, deem uma janela que não dependa do agendador (por exemplo, o fim por número de tiques, ou a duração maior com o mínimo de tiques calculado pela razão), e um controle negativo (o teste cai se o servidor pular um número).
- O invariante do panel-session.test.ts: o que leva o tempo (o número de execuções do fast-check, o tamanho das sequências ou a cobertura)? Decidam pelo dado: um prazo explícito para o caso, com a justificativa, ou menos trabalho por execução com o mesmo espaço de busca. Nunca menos execuções sem justificar o que deixa de ser coberto. A mutação de um passo do redutor (a geração que muda sem o Reconectar) tem de continuar morrendo.

ETAPA 3: F1-EVL-01, o gate de evals no CI sem cota [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS] (SR-04; ADR novo, o ADR-032)
- Desenho antes, num ADR novo, com as condições do [APPSEC] numeradas, decidindo:
  (a) o que o CI prova sem segredo e sem rede: as camadas determinísticas (n1, sel1, pf1, td1, rt1, fr1, se1, rc1) contra o gd1 inteiro, com os gabaritos do golden-dataset-spec, e o funil inteiro com a saída do LLM gravada (um "cassete" por caso, por provedor e por modelo, versionado com o p3 e o g4), para que uma mudança de código que mude a nota apareça como diferença no PR;
  (b) o formato do cassete (só a saída que o g4 aceitou, já higienizada, nunca o texto da vaga em claro além do que o gd1 sintético já traz; o hash do texto normalizado e as versões de cada peça como chave; o que acontece quando a chave muda: o gate falha e pede regravação por HITL, porque regravar gasta cota);
  (c) o subconjunto de injection e os controles negativos (casos que têm de falhar, para provar que o gate acharia: cada "0 achados" com controle positivo);
  (d) o limiar: o efeito na nota do §8.1 do golden-dataset-spec (a queda de mais de 2 pp que pede o modo de ruído), e o que é bloqueio e o que é aviso;
  (e) o job novo no ci.yml (ou o passo no test) pela política do @trampo/ci-policy (sem secrets, versões exatas, actions por SHA), e o que vira check obrigatório no ruleset (HITL).
- A regravação dos cassetes com os provedores reais é HITL (gasta cota): o runbook novo e o HITL, com o comando exato e a resposta só em números.
- Testes antes: o runner com o cassete simulado, o cassete adulterado (recusado), a chave de versão que muda (o gate falha com a mensagem certa), o caso de injection; e a mutação de um runner (mut_evl01.py): o limiar afrouxado, o cassete sem conferir a versão, o caso negativo ignorado.

ETAPA 4: PRE-LOJA-01 e o build de produção da extensão [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS] (ADR-004 D13, D15 e §3)
- Desenho antes, como emenda do ADR-004 (ou ADR novo), decidindo: o par RSA novo em armazenamento frio fora de pasta sincronizada (HITL: a equipe nunca gera nem vê a privada; só a chave pública entra no build), a troca coordenada do ID (Redirect URL da extensão, **Site URL na raiz do host do ID novo, junto**, pelo invariante da emenda da sessão 40, ou a F1-AUTH-02 antes), CORS_ALLOWED_ORIGINS, TRAMPO_EXTENSION_KEY), o build de produção sem as permissões e as origens de desenvolvimento (o manifest conferido por teste: só activeTab, scripting, sidePanel, storage e identity, nenhum host amplo), o zip reprodutível com o sha256 no SESSION-LOG, a varredura do artefato (B5) e o texto de privacidade da loja (o que sai do navegador, para onde e por quanto tempo, pelo ADR-031).
- Código só do que não depende da chave: o script de build de produção, o teste do manifest de produção e a varredura do zip, com a mutação.

ETAPA 5: F1-OBS-04, o sinal de "discordo" (só o desenho) [ARCHITECT] + [APPSEC]
- Emenda do ADR-031 (D8) decidindo se a linha de analyses guarda a plataforma e a versão do prompt (dados comportamentais, sob o consentimento do HITL-048) ou se o sinal sai da telemetria no momento do feedback (sem identificador), e como o feedback declarado pelo usuário (T55) entra no agregado sem virar vetor de envenenamento. Nenhum código.

PORTÃO E FASE 4 [SCRIBE]
- O portão: o turbo build typecheck lint test em série, sem cache, com --continue (em duas ou três chamadas, para caber nos 10 min e na memória); o depcruise; o test:db inteiro na estação com a pilha de pé (o build do @trampo/contracts antes; o email_sent é 2 por hora: no máximo 2 rodadas do auth-code.db.test.ts por hora numa pilha); a pilha parada antes dos E2E; o E2E do portal e o da extensão em 3 rodadas se o pacote mudar. Um vermelho de tempo fora da mudança se roda de novo e se registra (QA-03).
- Antes de cada push, o prepush.sh, lendo os achados. Push sem force.
- STATE a cada etapa. No fim: SESSION-LOG (só acréscimo); BACKLOG (QA-03, F1-EVL-01, PRE-LOJA-01, F1-AUTH-02, F1-OBS-04); TRILHAS.md (tabela e o cuidado novo); os ADRs novos e as emendas; o threat-model (as linhas da §9); o contratos-zod regerado pelo regen_contratos.py, se o contrato mudar; o mapa do guia (check_map.py, com a lista do git ls-files na entrada), o 01 e o 02 do guia; o docs/ pelo publish_docs.py, com o gitleaks dir docs e a busca de " (" antes do commit; o README com o status do dia; o HITL-037 com o ciclo; o next-step (status, pendências e o prompt).
- O cofre ../base não é versionado. Backup no scratchpad antes de editar. O ADR-004, o ADR-008 e o golden-dataset-spec são CRLF (o ADR-008 tem linhas LF antigas: não as "corrijam"), e o resto é LF, conferido por bytes (o ADR-027 e o ADR-030 são LF). Editem o cofre pelo edit_lib.py ou pelo apply_blocks.py, com --check antes.

AO FINAL: o próximo prompt gerado deve ser tão completo quanto este, com as funcionalidades complexas que vierem a seguir, porque será rodado num modelo mais poderoso. Exemplos:
- a regravação dos cassetes do gate de evals com os provedores reais, por HITL, e o aceite de um p4;
- a F1-AUTH-02 (a Q6 na extensão), se a PRE-LOJA-01 decidir mexer no Site URL;
- o Secret Manager e o Workload Identity Federation da Fase 2 (deploy sem chave guardada);
- o ADR da Fase 2 (F2-EXP-00) e o Threat Model v3, se o humano abrir a Fase 2;
- a F1-PORTAL-05 (o e-mail e o provedor na exportação, e um prazo de carência na exclusão).
```
