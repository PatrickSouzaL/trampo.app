# Próximo passo: o PR do 21º ciclo, a W1 da F1-LLM-WAI-01, o fim do artefato CRLF da estação e a preparação dos HITL com cota

> **Última entrega, sessão 43 (2026-12-07):** o fecho da F1-AUTH-02 (`mut_auth01.py` 36/36, `test:db` 249 na pilha local), a F1-OBS-04 no código (`0eb21c5`), a `/privacidade` e os ícones da extensão (`5cf0db3`), os desenhos da Parte 2 da loja, da F1-PORTAL-05, da F1-LLM-WAI-01 (com o diagnóstico offline) e da F1-OBS-02 (`f3e5889`), e a F1-PORTAL-05 no código (`d3d8132`, com a correção `2025b2c` de uma fixture que o gitleaks pegou depois do push). Detalhes no `SESSION-LOG`; cuidados no `TRILHAS.md` (cuidado 48 novo).

## Pendências do humano

- **HITL-037, 21º ciclo:** os pushes já foram feitos (de `21796f5` até o commit de docs da sessão 43). Abra o PR do `spike/s1-extraction` para o `master`, confira os 5 checks e faça o merge com merge commit. O `db` deve dar **249 passed** (com a 1ª execução do `export.db.test.ts` lendo a identidade no GoTrue da CLI e os 4 casos novos do `redirect-allowlist.db.test.ts`); o `secrets` deve ficar verde com a liberação de valor exato do `2025b2c`. Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§4 a §6).
- **Depois do merge:** reconstrua a extensão a partir do `master` (o login sai pela Redirect URL exata do ID de desenvolvimento, que já está na lista) e reimplante o portal pelo Vercel (a página `/privacidade` entra no ar). O E1 do bloco E (`HITL-046`, runbook `spike-s3`) confere o login real.
- **HITL-054 (quando quiser, sem publicar):** o rascunho da extensão nas duas lojas, para saber se o ID do Edge é o mesmo e guardar a chave pública do item. Runbook `../base/03-infra-runbook/loja-extensao.md` (§1 e §5). A Parte 2 (a troca do ID, agora na ordem exata do §2) vem depois.
- **HITL-052 (o resto, quando configurar os critérios numa conta de teste):** a 1ª análise real, a avaliação e o E1. Runbook `deploy-real.md` §7. **A API hospedada gasta a cota real do LLM.**
- **Decisões que a equipe vai pedir (sem pressa):** (a) a F1-OBS-02 no código (a invalidação do cache por "discordo" recorrente guarda por 24 h a ligação análise → vaga e por 10 dias um HMAC do usuário; ADR-015, emenda da sessão 43); (b) o prazo de carência na exclusão (ADR-029 §7 P5: não recomendado na Fase 1); (c) a rodada W2 da F1-LLM-WAI-01 (gasta cota da Workers AI, cerca de 50 chamadas), depois da W1.

Responda só com sim/não, conforme/diverge, números, códigos de achado e as escolhas pedidas.

## Próximo prompt

```text
HITL-037 (21º ciclo): <PR #N aberto e mergeado com os 5 checks verdes | pendente>.
HITL-054: <pendente | respondido pelo §5 do runbook loja-extensao>.
HITL-052: pendente.
Decisões: F1-OBS-02 no código <sim | não | depois>; carência na exclusão <não | sim>; W2 da Workers AI <autorizada | depois>.
Push do spike/s1-extraction: autorizado no fim de cada etapa (depois do git fetch e do prepush.sh com "PORTAO: ok").

Lembrem sempre de atualizar o docs/ (publish_docs.py) e o README com o estado real do projeto.

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]), sigam em ciclo estrito de DevSecOps (AGENTS.md), em batelada de etapas atômicas, com checkpoint no STATE.md e um commit atômico + push por etapa. Etapas, nesta ordem, avançando o máximo que a janela de contexto permitir:

ETAPA 0: sincronização e o PR do 21º ciclo [ORCHESTRATOR] + [QA_EVALS]
- A busca de " (" no repositório e no cofre (sem node_modules) e o git fsck; git fetch; gh pr list --state all --limit 3; o ruleset do master pela API (rules/branches/master, os 5 checks).
- Com o PR aberto: gh pr view <n> --json state,mergeCommit,headRefOid,statusCheckRollup e os logs: o db com 249 passed (o export.db.test.ts com o GoTrue da CLI: a identidade com o provedor "outro" para o usuário de e-mail; o redirect-allowlist.db.test.ts com 10 casos), o test (o eval-gate.test.ts com 5 casos), o secrets verde (a liberação exata do 2025b2c). Vermelho no db pelo export: leia a fonte do GoTrue da CLI fixada (o handler do GET /user e o formato do created_at e do app_metadata) antes de mexer. Merge: a branch só avança por fast-forward se o master não tiver commit fora dela.
- HITL-054 respondido: a emenda no ADR-004 (o ID do Edge igual ou não; a loja aceitou o zip sem a key) e, com ID diferente, a segunda Redirect URL e a segunda origem do CORS no §2 do loja-extensao.

ETAPA 1: a W1 da F1-LLM-WAI-01, sem cota [ARCHITECT] + [QA_EVALS] + [APPSEC]
- O desenho está no ADR-020 §11 (sessão 43) e o diagnóstico offline no spike-metrics §2.12 (o mesmo payload: o Groq preenche o título em 83 de 83 e a Workers AI em 0; descartados o teto de 600 tokens e a forma do schema; restam o g3 tirando valores fora do enum e a decodificação guiada).
- O cassete ganha uma versão nova (cassetteSchemaVersion 2) com, por entrada, os três contadores da guarda (offEnumItemsRemoved, absentValuesNormalized, stackOverlapsResolved) e os tokens de saída, só inteiros, nenhum texto; o gate lê a versão 1 (as gravações atuais, sem os contadores) e a 2; o gravador (S1_MODE=cassette) passa a escrever a 2; a política do CI e o Zod estrito do cassete conferem as duas. Decisão em aberto para o [ARCHITECT]: os contadores entram no factsSha256 ou ao lado dele (o [APPSEC] confere que um cassete adulterado continua acusado, T56).
- Um teste do corpo que o adapter da Workers AI envia (o response_format com o schema direto em json_schema, como a documentação da Cloudflare pede, o max_tokens 600, a lista fechada de chaves), sem rede.
- Um script de diagnóstico versionado (evals/spikes, fora do CI) que faz o cruzamento do §2.12 (forma do campo × omissão × tamanho do texto) para qualquer cassete, só com nomes de campo e números, com o controle positivo; a linha de base não muda (nenhuma nota muda).
- O runbook novo da W2 (../base/03-infra-runbook/wai-diagnostico.md) e um HITL novo: as variantes V0 a V4 do ADR-020 §11 em 10 casos, o que responder (só taxas por campo e contadores), o custo em neurônios e o rollback; nada roda sem a autorização do humano.
- Testes antes; um mut_wai01.py (os contadores fora do cassete, a versão 1 recusada, o hash sem os contadores, o corpo da Workers AI com outra chave); o gate de evals igual (nenhuma regeneração da linha de base).

ETAPA 2: o fim do artefato CRLF da estação (QA-03 item 2) [QA_EVALS] + [DEV]
- A causa foi medida na sessão 43 (TRILHAS cuidado 48): com o core.autocrlf, as migrations ficam em CRLF na cópia de trabalho, a CLI grava a função do hook com o CR e o restauro do auth-hook.db.test.ts pelo psql do Windows grava sem ele, e o caso "falha fechada" cai na 1ª rodada depois de um supabase start limpo.
- Proposta: um .gitattributes com supabase/migrations/*.sql text eol=lf (e o que mais o [ARCHITECT] achar necessário: os .sql de teste); a renormalização da cópia de trabalho por bytes (nunca git checkout); o ci-policy prendendo a regra; o mut_consent_db.py e o mut_analyses_db.py conferidos (eles reaplicam migrations e tratam CRLF).
- A prova: um supabase start limpo seguido do test:db inteiro passando na 1ª rodada, sem a reaplicação manual da função; o job db do PR igual.

ETAPA 3: a F1-OBS-02 no código, só se o humano disser sim neste prompt [DEV] + [APPSEC] + [QA_EVALS]
- O desenho do ADR-015 (emenda da sessão 43), condições I-1 a I-6: o fb:cache:{analysisId} com a chave do cache (24 h, só com o histórico ligado e só nos caminhos extracao_llm e cache_jobfacts), o SADD do HMAC do sub (o pepper do rate limit) no fb:ruim:{chave} no 1º voto com discordo e fato_extraido_errado, o DEL da entrada e do conjunto com 3 usuários distintos, o evento analysis_cache_invalidated no resumo; tudo melhor esforço (a falha do Upstash não muda nada).
- Provas: a unidade, o compose-app com o Upstash e o PostgREST simulados (3 usuários distintos derrubam a entrada; um usuário com 3 análises da mesma vaga não; sem consentimento, nada vai ao Upstash; o SR-17 com o sub nunca cru), o canário no resumo; o mut_obs02.py (I-, um por condição); o mut_obs04.py de novo.
- Sem o sim do humano: só o desenho fica, e a etapa vira a parte passiva (o passo h3 do deploy-real: o aviso das contas e a análise de teste semanal enquanto não houver uso real).

ETAPA 4: o limitado no evento account e a revisão do resumo [DEV] + [APPSEC]
- O evento account só conta o que chega ao serviço; o 429 da classe conta não aparece. Desenho: um gancho da borda que conta o limitado por classe (sem rótulo de rota crua, só a classe), emenda ao ADR-010; o teto de 256 séries do resumo revisto com a soma das séries possíveis de todo o catálogo (um teste que soma as cardinalidades e falha se passar do teto).

ETAPA 5 (só no papel, se houver folga): o Secret Manager e o Workload Identity Federation da Fase 2 [ARCHITECT] + [APPSEC]
- O deploy sem chave guardada: o Cloud Run lendo os segredos do Secret Manager, o GitHub Actions publicando a imagem por WIF (sem chave de conta de serviço), o que muda no deploy-real e no ci.yml (nada roda: é HITL), e os riscos novos no threat-model (TB novas, T novas).

Restrições da sessão:
- Nada gasta cota de LLM nem toca no Supabase real, no Cloud Run, no Vercel ou num painel de loja. A API é provada contra o PostgREST, o GoTrue e o Upstash simulados em socket real; o portal contra o GoTrue e a API simulados (sem a regra do loopback, cuidado 45); a extensão no Edge com o IdP e o BFF falsos (cuidado 47); o banco contra a pilha local (Docker, CLI 2.120.0 conferida pelo checksums.txt, psql 17.11 do scratchpad da sessão 43). Se o supabase start falhar por porta reservada pelo WinNAT, registrem e sigam com o job db do PR (cuidado 46).
- O gate de evals (ADR-032): nenhuma nota muda nesta batelada; se mudar, a regeneração local com EVAL_GATE_UPDATE=1 e a explicação no commit (queda acima de 2 pp só com EVAL_GATE_ACEITAR). A lista dos avisos aceitos está presa no eval-gate.test.ts (condição 15). Nunca editem um cassete à mão.
- Memória da estação (cuidados 44 e 46): parem a pilha antes dos E2E; rodadas em primeiro plano, uma por comando.
- Repositório público: nenhum caminho local, e-mail, host real (run.app, vercel.app, chromiumapp) ou ID de scratchpad em arquivo rastreado ou mensagem de commit; host de teste só em .test, .invalid ou exemplo.test; IDs de extensão de teste só os dois falsos públicos. Todo literal com cara de chave, JWT, sb_secret_/sb_publishable_ ou e-mail nasce em tempo de execução, também dentro de test.each (cuidado 48).
- Push: a saída do prepush.sh numa variável e o push só se ela tiver "PORTAO: ok" (nunca com ";"); sem --force. Não commitem o next-step.md editado pelo humano antes de reescrevê-lo.
- Lint de cada pacote mexido antes do commit da etapa (cuidado 48), não só no portão.
- Sincronização e mutação (cuidados 40 a 43 e 46): " (" antes de começar; antes de toda rodada, anchors_check.py, o git add da fatia e tree_check.py save; depois, tree_check.py check, o git diff e o anchors_check de novo. O "MUTANTE PRESENTE" do E5-R-09 no redirect.ts é falso positivo conhecido. Nenhuma rodada em paralelo; mutantes de E2E em lotes de 3 ou 4.
- Script com barra invertida (\n, \., \d, \b) só pela ferramenta Write ou Edit, nunca por heredoc (cuidado 33). No cofre, CRLF só no ADR-004, no ADR-008 (sem alterar linhas LF antigas) e no golden-dataset-spec; o resto LF, conferido pelo apply_blocks.py --check.
- Freio de contexto (AGENTS §4.4): antes da Etapa 3 e antes da Etapa 5, avaliem o consumo; com a janela pesada (~75%+), parem, façam o portão e a Fase 4 e gerem o next-step.

FASE 1 [ORCHESTRATOR]
- Leiam o STATE.md (bloco da sessão 43), o HITL-QUEUE.md (037, 046, 052, 053, 054) e o TRILHAS.md (tabela e cuidados 7, 14, 33, 35, 40 a 48).
- Copiem as ferramentas do scratchpad da sessão 43 (ou 42 se faltar alguma) e confiram os zips do gitleaks e da CLI pelo checksums.txt: mutlib.py, tree_check.py, anchors_check.py, apply_blocks.py, patch_lib.py, append_file.py, prepush.sh, scan_public.py, publish_docs.py, regen_contratos.py, check_map.py, dbenv.sh (corrijam o caminho do psql), wai_diag.mjs, groq_diag.mjs, mut_obs04.py, mut_portal05.py, mut_loja01.py, mut_auth01.py, mut_auth02.py, mut05a1.py, mut_consent_api.py, mut_s5b_summary.py, mut_evl01.py, mut_hitl053.py, o gitleaks, o supacli e o dl-pg.
- Leiam o ADR-020 §11, o ADR-032 (§7 e a nota da sessão 43), o ADR-015 (emenda da sessão 43), o ADR-010 (emendas das sessões 36 e 43), o ADR-029 §7 e o ADR-031 §7.11; do threat-model, T11, T30, T52, T55, T56 e a §9.
- Leiam o código antes de propor: evals/src (o cassete, o gate e o gravador), evals/spikes/s1-extraction (cassette.spike.ts e o modo diag), apps/api/src/infrastructure/llm/cloudflare-workers-ai-extractor.ts, apps/api/src/application/llm/llm-output-guard.ts (os contadores), packages/ci-policy (a regra dos cassetes) e, para a Etapa 3, o gravador, o serviço de avaliação e o redis-feedback-signal-store.ts.

PORTÃO FINAL E FASE 4 [SCRIBE]
- O portão: turbo build typecheck lint test em série, sem cache, com --continue (em blocos); o lint:deps (com o evals); o test:db inteiro na estação se as portas deixarem (o build do @trampo/contracts antes); a pilha parada antes dos E2E; o E2E do portal e o da extensão em 3 rodadas se o pacote mudar.
- STATE a cada etapa. No fim: SESSION-LOG (só acréscimo); BACKLOG (F1-LLM-WAI-01, QA-03, F1-OBS-02, F1-PORTAL-05, PRE-LOJA-01); TRILHAS (tabela e cuidado novo); HITL-QUEUE (037 e o HITL novo da W2); as emendas dos ADRs; o threat-model; o contratos-zod se o contrato mudar; o mapa do guia (check_map.py), o 01 e o 02; o docs/ pelo publish_docs.py com o gitleaks dir docs e a busca de " ("; o README; o next-step (status, pendências e o prompt completo, com as funcionalidades complexas seguintes: a W2 e a regravação da Workers AI por HITL, a Parte 2 da loja depois do HITL-054, o Secret Manager e o WIF, o ADR da Fase 2 e o Threat Model v3 se o humano abrir a Fase 2).
```
