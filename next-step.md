# Próximo passo: o PR do 22º ciclo, o modo de variantes da Workers AI (sem cota), o Secret Manager e o WIF no papel, e a Parte 2 da loja quando o humano liberar

> **Última entrega, sessão 44 (2026-12-07):** o 21º ciclo fechado (PR #39 em `9792829`), a W1 da F1-LLM-WAI-01 (o cassete v2 com os contadores da guarda e o diagnóstico offline, `1de3bb1`), o fim do artefato CRLF da estação (`.gitattributes` e a política, `54b8ae9`), a F1-OBS-02 no código (a invalidação do cache por 3 usuários distintos, `7aa7330`), o limitado por classe e o teto do resumo (`fe310ba`), e o README reescrito como vitrine. A Etapa 5 (Secret Manager e WIF) não começou. Detalhes no `SESSION-LOG`; cuidados no `TRILHAS.md` (cuidado 49 novo).

## Pendências do humano

- **HITL-037, 22º ciclo:** os pushes já foram feitos (de `1de3bb1` até o commit de docs da sessão 44). Abra o PR do `spike/s1-extraction` para o `master`, confira os 5 checks e faça o merge com merge commit. O `db` deve dar **249 passed** (nenhum teste novo do banco); o `test` traz o `gitattributes-policy.test.ts` e o gate de evals igual (os cassetes v1 seguem lidos). Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§4 a §6).
- **Depois do merge:** reimplante a API no Cloud Run (a invalidação do cache e o `rate_limited_total` entram no ar; nada muda no `.env`). Runbook `deploy-real.md`.
- **HITL-055 (quando quiser, depois do merge; gasta cota gratuita da Workers AI):** o Passo A do runbook `../base/03-infra-runbook/wai-diagnostico.md` (§0 e §1): a gravação diagnóstica v2 dos 83 casos, o `cassette-diag` e o `git restore` do cassete. Responda com a tabela do §3 (só nomes de campo e números).
- **HITL-054 (quando quiser, sem publicar):** o rascunho da extensão nas duas lojas. Runbook `loja-extensao.md` (§1 e §5). A Parte 2 (a troca do ID) vem depois.
- **HITL-052 (o resto):** a 1ª análise real, a avaliação e o E1, quando configurar os critérios. Runbook `deploy-real.md` §7. **A API hospedada gasta a cota real do LLM.**
- **Decisão que a equipe vai pedir (sem pressa):** abrir a Fase 2 (o ADR da Fase 2 e o Threat Model v3) ou seguir fechando a Fase 1.

Responda só com sim/não, conforme/diverge, números, códigos de achado e as escolhas pedidas.

## Próximo prompt

```text
HITL-037 (22º ciclo): <PR #N aberto e mergeado com os 5 checks verdes | pendente>.
HITL-055: <pendente | Passo A respondido: cole a tabela do §3 do wai-diagnostico>.
HITL-054: <pendente | respondido pelo §5 do runbook loja-extensao>.
HITL-052: pendente.
Decisões: abrir a Fase 2 <sim | depois>.
Push do spike/s1-extraction: autorizado no fim de cada etapa (depois do git fetch e do prepush.sh com "PORTAO: ok").

Documentação Pública (`./docs/` e `./README.md` — Portfólio GitHub):
- Regenerem `./docs/` via `publish_docs.py` sempre que houver alteração em ADRs, guia, contratos ou threat model, rodando `gitleaks` e `scan_public.py` sobre o resultado.
- Mantenham o `./README.md` como a vitrine de portfólio reescrita na sessão 44 (o problema e o valor primeiro; a jornada do usuário com um Mermaid; os diferenciais em linguagem de impacto com links para os ADRs e o threat model; a tabela do monorepo com a infraestrutura real; a qualidade com números reais; os detalhes técnicos em blocos `<details>`), atualizando só o que mudou: os números de testes, o status do roadmap e os diferenciais novos. Zero URLs reais de produção (`*.run.app`, `*.vercel.app`), zero caminhos locais, zero IDs reais de extensão ou credenciais.

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]), sigam em ciclo estrito de DevSecOps (AGENTS.md), em batelada de etapas atômicas, com checkpoint no STATE.md e um commit atômico + push por etapa. Etapas, nesta ordem, avançando o máximo que a janela de contexto permitir:

ETAPA 0: sincronização e o PR do 22º ciclo [ORCHESTRATOR] + [QA_EVALS]
- A busca de " (" no repositório e no cofre (sem node_modules) e o git fsck; git fetch; gh pr list --state all --limit 3; o ruleset do master pela API (rules/branches/master, os 5 checks).
- Com o PR aberto: gh pr view <n> --json state,mergeCommit,headRefOid,statusCheckRollup e os logs: o db com 249 passed; o test com o gitattributes-policy.test.ts, o telemetry-catalog-cardinality.test.ts (a soma 529) e o eval-gate.test.ts (5 casos, os cassetes v1); o secrets verde. Merge: a branch só avança por fast-forward se o master não tiver commit fora dela.
- HITL-055 respondido: os números no spike-metrics §2.12 (a coluna "omitido com fora do enum" e os tokens) e a conclusão no ADR-020 §11 (H1 confirmada ou descartada; se a senioridade e o modelo vazios vierem com fora do enum > 0, H1; se o título seguir vazio sem nada removido, H2 ou H3). HITL-054 respondido: a emenda no ADR-004 (o ID do Edge igual ou não) e o §2 do loja-extensao com a segunda Redirect URL e a segunda origem do CORS se o ID diferir.

ETAPA 1: o modo de variantes da Workers AI, sem cota (F1-LLM-WAI-01 W2, preparação) [ARCHITECT] + [QA_EVALS] + [APPSEC]
- O desenho está no ADR-020 §11 e no runbook wai-diagnostico §2. Um modo novo S1_MODE=wai-variants no evals/spikes/s1-extraction (fora do CI), que roda os mesmos 10 casos do gd1 (escolhidos por um critério versionado: os de maior omissão no cassete e um controle sem omissão) com as variantes, uma por rodada: V1 o title movido para depois da stack no schema enviado; V2 o json_object sem schema, com a guarda como portão; V3 os enums de senioridade e modelo descritos no prompt com as grafias aceitas (um p4 de diagnóstico, nunca ligado em produção); V4 outro modelo da Workers AI com saída estruturada (pela variável CLOUDFLARE_WORKERS_AI_MODEL, conferida contra uma lista fechada).
- As variantes não entram no adapter de produção: o modo monta o corpo pelas mesmas funções puras (buildExtractionMessages e o schema) com uma transformação declarada por variante, e o adapter de produção segue com o teste do corpo exato (o B-01 a B-04 do mut_wai01.py continuam valendo).
- A saída é só a tabela do cassette-diag por variante (taxas por campo, contadores da guarda, tokens) e nunca grava em evals/gate/cassettes. Prova sem rede: a Workers AI simulada em socket real (o fake-workers-ai da API) responde por variante, e o teste confere o corpo enviado de cada uma, a lista fechada de chaves e que nenhum texto de vaga sai no console (o canário).
- O runbook wai-diagnostico §2 ganha o comando, o custo (cerca de 40 chamadas, cerca de 4.000 neurônios; o V4 pode custar mais) e o que responder; o HITL-055 ganha o Passo B. Nada roda com cota.
- Testes antes; um mut_wai02.py (a variante que vaza para o adapter de produção, a saída com texto, o cassete escrito, a lista de modelos aberta).

ETAPA 2 (só no papel): o Secret Manager e o Workload Identity Federation da Fase 2 [ARCHITECT] + [APPSEC]
- Um ADR novo (ADR-033) para o deploy sem chave guardada: o Cloud Run lendo os segredos (as chaves de selo, o pepper, as chaves do Groq e da Cloudflare, o token do Upstash) do Secret Manager por referência de versão, com a conta de serviço de execução só com secretAccessor nos segredos dela; o GitHub Actions publicando a imagem e o deploy por WIF (o provedor OIDC do GitHub restrito ao repositório, ao ramo master e ao workflow; nenhuma chave de conta de serviço).
- O que muda no deploy-real (os passos do humano, em ordem, com o rollback) e no ci.yml (um job novo de deploy só no master, com permissions id-token: write só nele; a política do @trampo/ci-policy precisa aceitar isso só nesse job e continuar recusando secrets e id-token nos outros: o desenho da regra, o código fica para depois do aval).
- Os riscos novos no threat-model: as TB novas (GitHub OIDC → Google STS, a conta de serviço de deploy, o Secret Manager) e as T novas (o workflow de PR forjando o token OIDC, a rotação de segredo sem reimplantar, a conta de deploy com papel amplo), cada uma com mitigação, verificação e residual na §9.
- Nada roda: a execução vira um HITL novo com runbook novo (../base/03-infra-runbook/secret-manager-wif.md).

ETAPA 3: a Parte 2 da loja no código, só se o HITL-054 estiver respondido [DEV] + [APPSEC]
- O que o loja-extensao §2 pede do código (o ID da loja no .env de build, a segunda Redirect URL e a segunda origem do CORS se o ID do Edge diferir), com os testes do manifesto, do pacote de loja e do E2E (a regra real do GoTrue no IdP falso), mais o mut_loja01.py e o mut_auth02.py de novo. Sem o HITL-054: a etapa não começa.

ETAPA 4: o ADR da Fase 2 e o Threat Model v3, só se o humano disser sim à Fase 2 [ARCHITECT] + [APPSEC] + [SCRIBE]
- O roadmap-fase2-expansao vira o ADR de abertura da Fase 2 (o escopo, a ordem das trilhas, o que muda na hospedagem e nos custos) e o threat-model ganha a versão 3 (as fronteiras novas de cobrança, de loja e de multi-navegador), só no papel.

Restrições da sessão:
- Nada gasta cota de LLM nem toca no Supabase real, no Cloud Run, no Vercel, no Google Cloud (Secret Manager, IAM, WIF) ou num painel de loja. A API é provada contra o PostgREST, o GoTrue, o Upstash e a Workers AI simulados em socket real; o banco contra a pilha local (Docker, CLI 2.120.0 conferida pelo checksums.txt, psql 17.11 do scratchpad da sessão 44). Se o supabase start falhar por porta reservada pelo WinNAT, registrem e sigam com o job db do PR.
- O gate de evals (ADR-032): nenhuma nota muda nesta batelada; se mudar, a regeneração local com EVAL_GATE_UPDATE=1 e a explicação no commit (queda acima de 2 pp só com EVAL_GATE_ACEITAR). Nunca editem um cassete à mão; o modo wai-variants nunca escreve em evals/gate/cassettes.
- Memória da estação: parem a pilha antes dos E2E; rodadas em primeiro plano, uma por comando.
- Repositório público: nenhum caminho local, e-mail, host real (run.app, vercel.app, chromiumapp) ou ID de scratchpad em arquivo rastreado ou mensagem de commit; host de teste só em .test, .invalid ou exemplo.test; IDs de extensão de teste só os dois falsos públicos. Todo literal com cara de chave, JWT, sb_secret_/sb_publishable_ ou e-mail nasce em tempo de execução, também dentro de test.each (cuidado 48).
- Push: a saída do prepush.sh numa variável e o push só se ela tiver "PORTAO: ok" (nunca com ";"); sem --force. Não commitem o next-step.md editado pelo humano antes de reescrevê-lo.
- Lint de cada pacote mexido antes do commit da etapa (cuidado 48), não só no portão.
- Sincronização e mutação (cuidados 40 a 43 e 46): " (" antes de começar; antes de toda rodada, anchors_check.py, o git add da fatia e tree_check.py save; depois, tree_check.py check, o git diff e o anchors_check de novo. Nenhuma rodada em paralelo; mutantes de E2E em lotes de 3 ou 4.
- Script com barra invertida (\n, \., \d, \b) só pela ferramenta Write ou Edit, nunca por heredoc (cuidados 33 e 49); âncora de patch que também aparece num trecho mais indentado precisa da linha vizinha. No cofre, CRLF só no ADR-004, no ADR-008 (sem alterar linhas LF antigas) e no golden-dataset-spec; o resto LF, conferido pelo apply_blocks.py --check.
- Freio de contexto (AGENTS §4.4): antes da Etapa 2 e antes da Etapa 4, avaliem o consumo; com a janela pesada (~75%+), parem, façam o portão e a Fase 4 e gerem o next-step.

FASE 1 [ORCHESTRATOR]
- Leiam o STATE.md (bloco da sessão 44), o HITL-QUEUE.md (037, 052, 054, 055) e o TRILHAS.md (tabela e cuidados 7, 14, 33, 35, 40 a 49).
- Copiem as ferramentas do scratchpad da sessão 44 (ou 43 se faltar alguma) e confiram os zips do gitleaks e da CLI pelo checksums.txt: mutlib.py, tree_check.py, anchors_check.py, apply_blocks.py, edit_lib.py, append_file.py, prepush.sh, scan_public.py, publish_docs.py, regen_contratos.py, check_map.py, dbenv.sh e env.sh (corrijam o caminho), mut_wai01.py, mut_eol.py, mut_obs02.py, mut_obs04.py, mut_limited.py, mut_s5b_summary.py, mut_loja01.py, mut_auth01.py, mut_auth02.py, mut05a1.py, mut_portal05.py, mut_consent_api.py, mut_evl01.py, mut_hitl053.py, o gitleaks, o supacli e o dl-pg.
- Leiam o ADR-020 §11 (com a implementação da W1), o ADR-032 §7 e as notas, o ADR-019 (a política do CI), o ADR-030 (hospedagem), o deploy-real e o loja-extensao; do threat-model, T28, T30, T56 e a §9.
- Leiam o código antes de propor: evals/spikes/s1-extraction (cassette.spike.ts, cassette-diag.spike.ts, providers.ts e o modo diag), evals/src/gate/cassette.ts, apps/api/src/infrastructure/llm/cloudflare-workers-ai-extractor.ts e o fake-workers-ai dos testes, apps/api/src/application/llm/extraction-prompt.ts, packages/ci-policy/src/workflow-policy.ts e o .github/workflows/ci.yml.

PORTÃO FINAL E FASE 4 [SCRIBE]
- O portão: turbo build typecheck lint test em série, sem cache, com --continue (em blocos); o lint:deps; o test:db inteiro na estação se as portas deixarem (o build do @trampo/contracts antes; deve passar na 1ª rodada desde o .gitattributes); a pilha parada antes dos E2E; o E2E do portal e o da extensão em 3 rodadas se o pacote mudar.
- STATE a cada etapa. No fim: SESSION-LOG (só acréscimo); BACKLOG (F1-LLM-WAI-01, PRE-LOJA-01, a trilha nova do Secret Manager e WIF); TRILHAS (tabela e cuidado novo); HITL-QUEUE (037, 055 e o HITL novo do Secret Manager e WIF); as emendas dos ADRs e o ADR-033; o threat-model; o contratos-zod se o contrato mudar; o mapa do guia (check_map.py), o 01 e o 02; o docs/ pelo publish_docs.py com o gitleaks dir docs e a busca de " ("; o README; o next-step (status, pendências e o prompt completo, com as funcionalidades complexas seguintes: a W2 com cota e a regravação da Workers AI pelo aceite do gate, a execução do Secret Manager e do WIF por HITL, a Parte 2 da loja e a publicação, e a Fase 2 se o humano abrir).
```
