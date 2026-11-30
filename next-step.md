# Próximo passo: o PR do 18º ciclo, o deploy real e a F1-EVL-01 com o build de loja da extensão

> **Última entrega, sessão 39 (2026-11-29):** o 17º ciclo fechou (PR #35, 231 passed no `db`, o `image` agora obrigatório no ruleset). A sonda do Cloud Run liberou o modo `ultimo-xff`, e o HITL-050 foi aplicado no projeto real. Três commits de código:
>
> - **`d89c4b8`:** a leitura da opção do histórico saiu da classe `conta`, a causa provável do "não lida" no §5 do HITL-050;
> - **`88b59c7`, F1-PORTAL-06:** a página `/conta/analises`, com a avaliação pelo portal (E2E 3 × 39/39, mutação 40/40);
> - **`f99694a`, F1-AUTH-01:** o código do login como UUID v4 em minúsculas, com o Mailpit ligado no job `db` (E2E da extensão 3 × 159/159, mutação 41/41).
>
> O deploy real ficou no papel: o runbook `deploy-real` e o HITL-052. Detalhes no `SESSION-LOG`; cuidados no `TRILHAS.md` (cuidado 44 novo).

## Pendências do humano

- **HITL-037, 18º ciclo:** abrir o PR do `spike/s1-extraction` para o `master`, conferir os 5 checks e mergear com merge commit. O job `db` roda pela 1ª vez o `history.db.test.ts` e o `auth-code.db.test.ts` (com o Mailpit): **esperado 239 passed**. Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§4 a §6).
- **HITL-052, o deploy real (depois do merge):** a API no Cloud Run, o portal no Vercel, a extensão com a URL da API, as conferências que a sonda deixou, o §5 do HITL-050 e o bloco E do HITL-046. Runbook `../base/03-infra-runbook/deploy-real.md` (a resposta no §9). **A API hospedada gasta a cota real do LLM.**
- **HITL-049 (opcional, sem ação no banco):** o §2.1 deu 313 execuções da retenção, contra cerca de 55 esperadas desde 2026-11-27. Se quiser, confira no histórico do SQL Editor a data em que aplicou a migration.

Responda só com sim/não, conforme/diverge, avisos, números e as escolhas pedidas.

## Próximo prompt

```text
HITL-037 (18º ciclo): <mergeado / ainda não>; checks: <5 verdes / qual caiu e a linha do expect>
HITL-052 (deploy real): <ainda não / as respostas do §9 do runbook deploy-real>
- commit_master: <SHA curto>; health: <ok/não>
- feedback_caminhos: <três status>; respostas_nao_200_espacadas: <N>; exclusao_logs: <sim/não>
- portal_hsts: <N>; portal_csp: <N>; previews_desligados: <sim/não>; redirect_url_portal: <sim/não>; extensao_build: <sim/não>
- §7: ligar <conforme/diverge>; recarregar <conforme/diverge>; analisar <conforme/diverge>; avaliar <conforme/diverge>; desligar <conforme/diverge>; contagem final <N>
- bloco E do HITL-046: <pelo "Como responder" do spike-s3>
- custo_do_mes: <R$>

Push do spike/s1-extraction: autorizado no fim de cada etapa.

Lembrem sempre de atualizar o docs/ e o README com o estado do projeto, para tudo ficar alinhado.

Equipe, sigam em ciclo estrito de DevSecOps (AGENTS.md), em batelada de etapas com checkpoint no STATE.md entre elas e um commit atômico por etapa (ou por fatia). Trilhas, nesta ordem:
(0) a sincronização, o PR do 18º ciclo (conferido no GitHub, nunca pela declaração; os logs do job db: 239 passed, com o history.db.test.ts e o auth-code.db.test.ts) e o HITL-052, se vier neste prompt;
(1) se o HITL-052 vier com respostas_nao_200_espacadas maior que 0: a emenda do keepAliveTimeout pela medida;
(2) a F1-EVL-01: o gate de evals no CI, sem gastar cota e sem segredo no CI;
(3) a PRE-LOJA-01 e o build de produção da extensão, no papel e no código que não depende de chave;
(4) a F1-OBS-04 (o sinal de "discordo" por plataforma e por versão do prompt), só o desenho.

Restrições da sessão:
- Nada gasta cota de LLM nem chama o Supabase real ou a API hospedada. A API é provada contra o PostgREST e o Redis simulados, em socket real; o portal, contra o GoTrue e a API simulados; a extensão, no Edge com o IdP e o BFF falsos (que imitam a API real: o id do servidor em todo ApiError, cuidado 40); o banco, contra a pilha local (Docker com a CLI 2.120.0 conferida pelo checksums.txt e o psql 17.11 do scratchpad da sessão 39; se ele não existir mais, perguntem antes de baixar). A prova que vale é o job db do PR. Tudo que tocar o projeto real, o Google Cloud ou o Vercel é HITL.
- Memória da estação (cuidado 44): parem a pilha do Supabase antes dos E2E e rodem as rodadas em primeiro plano, uma por comando; subam a pilha só para o test:db e os mutantes que dependem dela. Uma corrida longa em segundo plano foi encerrada pelo sistema por falta de memória na sessão 39.
- Push só se este prompt ou o humano no chat autorizar; quando autorizado, no fim de cada etapa, depois do git fetch e do portão (prepush.sh: gitleaks 8.30.1 conferido e a varredura pública), lendo os achados da varredura ANTES do push. Achado do gitleaks em commit ainda local se corrige refazendo o commit (a sessão 39 pegou um UUID ao lado de authCode: assim).
- O repositório é PÚBLICO: nenhum caminho local, e-mail, host real (inclusive a URL run.app, a do Vercel e o host chromiumapp da extensão) ou ID de scratchpad em arquivo rastreado nem em mensagem de commit (cuidado 35). Fixture com cara de token, chave ou código de login nasce em tempo de execução desde o 1º commit (cuidados 14, 38 e 44). Não commitem o next-step.md editado pelo humano antes de reescrevê-lo.
- Sincronização (cuidado 41): antes de tudo, procurem " (" no repositório e no cofre (sem node_modules); com cópia nova, parem e perguntem.
- Mutação (cuidados 40 a 43): antes de toda rodada, anchors_check.py <raiz> <scripts>, o git add dos arquivos da fatia e tree_check.py <repo> save; depois, tree_check.py check, o git diff e o anchors_check de novo. Nenhuma rodada em paralelo. Os mutantes do E2E em lotes de 3 ou 4, em primeiro plano. Confiram que cada mutante morre pelo comportamento, não só por um teste que compara texto (o C-03 da sessão 39).
- Script com barra invertida (\n, \., \d) só pela ferramenta Write ou Edit, nunca por heredoc (cuidados 33 e 43).
- Se a janela de contexto apertar, parem no fim de uma etapa, gravem o STATE e gerem o next-step com o que falta (AGENTS §4.4).

FASE 1 [ORCHESTRATOR]
- Leiam o STATE.md (bloco da sessão 39), o HITL-QUEUE.md (037 no 18º ciclo, 046, 052) e o TRILHAS.md (tabela e os cuidados 7, 14, 33, 35, 36, 39, 40, 41, 42, 43 e 44). Rodem git fetch, gh pr list --state all --limit 3 e gh pr view <n> --json state,mergeCommit,headRefOid,statusCheckRollup do PR do 18º ciclo, os logs do job db (as contagens, e que o auth-code.db.test.ts rodou com o Mailpit) e do image, e o ruleset do master pela API. Registrem a divergência se o prompt e o GitHub discordarem.
- Copiem as ferramentas do scratchpad da sessão 39 e confiram o zip do gitleaks e o da CLI pelo checksums.txt: mutlib.py, tree_check.py, anchors_check.py, apply_blocks.py, prepush.sh, scan_public.py, publish_docs.py, regen_contratos.py, check_map.py, dbenv.sh (corrijam o caminho do psql), mut_portal07.py, mut_auth01.py, mut05a1.py, mut_hist.py, mut_ext10.py, mut_portal06.py, mut_s5a.py, mut_s5b_image.py, o gitleaks, o supacli e o dl-pg (os que faltarem no 39 estão no scratchpad da sessão 38).
- Leiam os ADRs: o ADR-030 (§8.2 D2 e D8, §8.6 e as condições 15 a 19), o ADR-007 (D4, os prazos da borda), o ADR-004 (D7, D13, §3 e a implementação da F1-AUTH-01), o ADR-008 e o ADR-009 (o guard e a cadeia de provedores), o ADR-022 e o ADR-020 (os adapters do Groq e do Workers AI), o ADR-019 (o CI sem segredo) e o ADR-031 (D7, D8 e §7.10).
- Do threat-model, leiam T1, T2, T25, T28, T29, T53, T54, SR-04 e a §9. Do golden-dataset-spec (CRLF, conferido por bytes), o §8 (o aceite por efeito na nota e o ruído).
- Leiam o código antes de propor: evals/ (o gd1, os runners do S-1 e do S-4, o score.ts e o s1-effect.json), apps/api/src/infrastructure/llm (os adapters) e o application/llm/llm-output-guard.ts, apps/api/src/main.ts e o presentation/build-app.ts (o keepAliveTimeout e o headersTimeout de hoje), apps/extension/wxt.config.ts, o build-env.ts, o manifest e o .env.example da extensão, e o .github/workflows/ci.yml com o @trampo/ci-policy.

ETAPA 0: sincronização e HITL [ORCHESTRATOR] + [QA_EVALS]
- A busca das cópias " (" e o git fsck. O PR do 18º ciclo: gh pr checks <n> --watch. Vermelho no db: gh run view --log-failed; só o teste, nunca a asserção (o auth-code.db.test.ts depende do e-mail chegar ao Mailpit: se o link não chegar, confiram o [local_smtp] e o -x do ci.yml antes de qualquer outra coisa). Vermelho no image: a linha "VIOLAÇÃO <regra> <caminho>". Depois do merge, a branch avança por fast-forward até o merge commit do master.
- Com o HITL-052 no prompt: registrem os números no ADR-030 (§8.7), no spike-metrics §6 e no HITL-052. Os três status da rota de feedback crua decidem a condição 18 (2xx ou 401 reabre o cors.ts); a exclusão de logs fecha a condição 19 e a linha da §9; o HSTS e a CSP com 1 cada fecham a condição 6; o §5 do HITL-050 conforme fecha a divergência do "não lida" (diverge: o [ARCHITECT] reabre o diagnóstico com o log da API); o bloco E do HITL-046 decide o aceite do ADR-004 (CA-12 e CA-15).

ETAPA 1 (só com respostas_nao_200_espacadas > 0): o keepAliveTimeout pela medida [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- Emenda do ADR-007 D4 e do ADR-030 D8: o keepAliveTimeout acima da ociosidade do GFE (decidam o valor pela medida e pela documentação oficial, com URL no SESSION-LOG), o headersTimeout acima dele, e o encerramento no SIGTERM ainda abaixo de 10 s com as conexões ociosas fechadas. Teste que trava os valores no boot e um teste de socket real com uma conexão ociosa reusada depois de 6 s. O mut_s5a.py de novo. O runbook deploy-real ganha a reimplantação.

ETAPA 2: F1-EVL-01, o gate de evals no CI sem cota [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS] (SR-04; ADR novo, o ADR-032)
- Desenho antes, num ADR novo, com as condições do [APPSEC] numeradas, decidindo:
  (a) o que o CI prova sem segredo e sem rede: as camadas determinísticas (n1, sel1, pf1, td1, rt1, fr1, se1, rc1) contra o gd1 inteiro, com os gabaritos do golden-dataset-spec, e o funil inteiro com a saída do LLM gravada (um "cassete" por caso, por provedor e por modelo, versionado com o p3 e o g4), para que uma mudança de código que mude a nota apareça como diferença no PR;
  (b) o formato do cassete (só a saída que o g4 aceitou, já higienizada, nunca o texto da vaga em claro além do que o gd1 sintético já traz; o hash do texto normalizado e as versões de cada peça como chave; o que acontece quando a chave muda: o gate falha e pede regravação por HITL, porque regravar gasta cota);
  (c) o subconjunto de injection e os controles negativos (casos que têm de falhar, para provar que o gate acharia: cada "0 achados" com controle positivo);
  (d) o limiar: o efeito na nota do §8.1 do golden-dataset-spec (a queda de mais de 2 pp que pede o modo de ruído), e o que é bloqueio e o que é aviso;
  (e) o job novo no ci.yml (ou o passo no test) pela política do @trampo/ci-policy (sem secrets, versões exatas, actions por SHA), e o que vira check obrigatório no ruleset (HITL).
- A regravação dos cassetes com os provedores reais é HITL (gasta cota): o runbook novo e o HITL, com o comando exato e a resposta só em números.
- Testes antes: o runner com o cassete simulado, o cassete adulterado (recusado), a chave de versão que muda (o gate falha com a mensagem certa), o caso de injection; e a mutação de um runner (mut_evl01.py): o limiar afrouxado, o cassete sem conferir a versão, o caso negativo ignorado.

ETAPA 3: PRE-LOJA-01 e o build de produção da extensão [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS] (ADR-004 D13 e §3)
- Desenho antes, como emenda do ADR-004 (ou ADR novo), decidindo: o par RSA novo em armazenamento frio fora de pasta sincronizada (HITL: a equipe nunca gera nem vê a privada; só a chave pública entra no build), a troca coordenada do ID (Redirect URL, Site URL, CORS_ALLOWED_ORIGINS, TRAMPO_EXTENSION_KEY), o build de produção sem as permissões e as origens de desenvolvimento (o manifest conferido por teste: só activeTab, scripting, sidePanel, storage e identity, nenhum host amplo), o zip reprodutível com o sha256 no SESSION-LOG, a varredura do artefato (B5) e o texto de privacidade da loja (o que sai do navegador, para onde e por quanto tempo, pelo ADR-031).
- Código só do que não depende da chave: o script de build de produção, o teste do manifest de produção e a varredura do zip, com a mutação.

ETAPA 4: F1-OBS-04, o sinal de "discordo" (só o desenho) [ARCHITECT] + [APPSEC]
- Emenda do ADR-031 (D8) decidindo se a linha de analyses guarda a plataforma e a versão do prompt (dados comportamentais, sob o consentimento do HITL-048) ou se o sinal sai da telemetria no momento do feedback (sem identificador), e como o feedback declarado pelo usuário (T55) entra no agregado sem virar vetor de envenenamento. Nenhum código.

PORTÃO E FASE 4 [SCRIBE]
- O portão: o turbo build typecheck lint test em série, sem cache, com --continue (em duas ou três chamadas, para caber nos 10 min e na memória); o depcruise; o test:db inteiro na estação com a pilha de pé (o build do @trampo/contracts antes; o caso do md5 com CRLF do auth-hook é o conhecido, cuidado 38); a pilha parada antes dos E2E; o E2E do portal e o da extensão em 3 rodadas se o pacote mudar. O caso chunked do edge-socket.test.ts falha às vezes sob carga (QA-02): rodem de novo e registrem.
- Antes de cada push, o prepush.sh, lendo os achados. Push sem force.
- STATE a cada etapa. No fim: SESSION-LOG (só acréscimo); BACKLOG (F1-EVL-01, PRE-LOJA-01, F1-OBS-04); TRILHAS.md (tabela e o cuidado novo); os ADRs novos e as emendas; o threat-model (as linhas da §9); o contratos-zod regerado pelo regen_contratos.py, se o contrato mudar; o mapa do guia (check_map.py), o 01 e o 02 do guia; o docs/ pelo publish_docs.py, com o gitleaks dir docs e a busca de " (" antes do commit; o README com o status do dia; o HITL-037 com o ciclo; o next-step (status, pendências e o prompt).
- O cofre ../base não é versionado. Backup no scratchpad antes de editar. O ADR-004, o ADR-008 e o golden-dataset-spec são CRLF (o ADR-008 tem linhas LF antigas: não as "corrijam"), e o resto é LF, conferido por bytes. Editem o cofre pelo apply_blocks.py, com --check antes.

AO FINAL: o próximo prompt gerado deve ser tão completo quanto este, com as funcionalidades complexas que vierem a seguir, porque será rodado num modelo mais poderoso. Exemplos:
- a regravação dos cassetes do gate de evals com os provedores reais, por HITL, e o aceite de um p4;
- o Secret Manager e o Workload Identity Federation da Fase 2 (deploy sem chave guardada);
- o ADR da Fase 2 (F2-EXP-00) e o Threat Model v3, se o humano abrir a Fase 2;
- a F1-PORTAL-05 (o e-mail e o provedor na exportação, e um prazo de carência na exclusão).
```
