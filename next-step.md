# Próximo passo: o PR do 28º ciclo como portão oficial do monorepo, a 1ª leitura do `e2e-csp`, o desenho do câmbio ao vivo e, quando os HITLs deixarem, a B4 no real, a Parte B do deploy e a B2 das lojas

> **Última entrega, sessão 50 (2026-12-14, fechada em 2026-12-15):** o 27º ciclo fechado (PR #45 em `da1e639`; o `deploy` do `master` rejeitado, sem passo executado); o HITL-061 **B** (a trilha W2 encerrada no `p3`, o ADR-035 rejeitado, `30e873e`); o E2E da CSP no CI (o job `e2e-csp`, `a39936a`); a higiene das mutações antigas; e o **Portão Híbrido (Modo Estação Compartilhada)** instituído no `AGENTS.md` (§2 Fase 3 e §4.5): a estação roda só os pacotes mexidos, e o CI do PR é o portão oficial do monorepo. Detalhes no `SESSION-LOG`; cuidados no `TRILHAS.md` (cuidado 56 novo).

## Pendências do humano

- **HITL-037, 28º ciclo:** os pushes `c06d173..30e873e..a39936a` e o commit de docs da sessão 50 já estão no `spike/s1-extraction`. Abra o PR para o `master`, confira os 5 checks e mergeie com merge commit; no run do `master`, **rejeite** o `deploy` em *Waiting*. **Este PR é o portão oficial do monorepo** (o Portão Híbrido): esperado o `test` com **9.610** (o `ci-policy` 529, o `evals` 111, a soma 555 igual) e o `db` com **252**; o `e2e-csp` roda pela 1ª vez, fora do ruleset (a linha da versão do Edge e `Tests 10 passed`). Se um job cair, cole só o nome do job, do passo e a linha do erro. Runbook `../base/03-infra-runbook/publicar-branch-pr.md` (§4 a §6).
- **HITL-063 (opcional, depois de 3 PRs com o `e2e-csp` verde):** torná-lo obrigatório no ruleset `CI Check`. Hoje: 0 de 3 (o 1º é o PR do 28º ciclo). Runbook `publicar-branch-pr.md` §5.
- **HITL-059 (o resto):** as duas métricas e as duas políticas de alerta, depois de um deploy da API com a B4. Runbook `alertas-observabilidade.md` §2.
- **HITL-058 (o resto):** as duas variáveis do contato no portal e o D-B0a-1 depois da revisão jurídica. Runbook `privacidade-provedores.md` §3 e §4.
- **HITL-056 (quando quiser):** a Parte A do `secret-manager-wif.md` e, depois dela, a Parte B (o Environment já está protegido: não crie as variáveis antes do §B1 a §B3a).
- **HITL-054 (quando quiser, sem publicar):** o rascunho da extensão nas duas lojas. Runbook `loja-extensao.md` (§1, §4 e §5).
- **HITL-052 (o resto):** a 1ª análise real, a avaliação e o E1. Runbook `deploy-real.md` §7. **A API hospedada gasta a cota real do LLM.**
- **Modo portfólio:** a cobrança (B1) e a revisão jurídica com o Supabase Pro (B0b) seguem paradas até você dizer o contrário (ADR-034 §6).
- **Branch `wai/w2-correcao` (opcional):** fica como registro do `p4` reprovado; apagá-lo do remoto é seu, quando quiser.

Responda só com sim/não, conforme/diverge, números, letras e códigos de achado.

## Próximo prompt

```text
HITL-037 (28º ciclo): PR aberto e mergeado com os 5 checks verdes, e o deploy do master rejeitado <sim/não; a equipe confere número, logs e SHA via gh na Etapa 0>.
HITL-063: check e2e-csp obrigatório <sim | não | ainda não: menos de 3 verdes>.
HITL-059: linha_alerta <sim | não | sem_deploy>, metricas <0-2>, politicas <0-2>; numeros_do_paragrafo_3 <pendente ou os números>.
HITL-058: contato_configurado <sim/não>, D-B0a-1 <revisão jurídica primeiro | a opção>.
HITL-056 Parte A: <pendente | feita>; Parte B: <pendente | feita>.
HITL-054: <pendente | os IDs lidos>.
Modo portfólio: <mantido | encerrado>.
HITL-052: <pendente | feito>.
Estação: <compartilhada (o padrão: Portão Híbrido) | livre (autoriza o test:db local e a Etapa 2B)>.
Modo batelada prolongada (Nível Verde/Amarelo): autorizado encadear as Etapas 1, 2A e 2B abaixo, em custo zero estrito e sem tocar painéis externos, respeitando o freio de contexto (~75%) para sempre garantir o Portão Final e a Fase 4 completos.
Push do spike/s1-extraction: autorizado no fim de cada etapa (depois do git fetch e do prepush.sh com "PORTAO: ok").

Documentação Pública (`./docs/` e `./README.md` — Portfólio GitHub):
- Regenerem `./docs/` via `publish_docs.py` sempre que houver alteração em ADRs, guia, contratos ou threat model, rodando `gitleaks dir docs` e `scan_public.py` sobre o resultado, e atualizem o índice `docs/README.md` (a contagem de ADRs e os estados).
- Mantenham o `./README.md` como a vitrine de portfólio (o problema e o valor primeiro; a jornada com um Mermaid; os diferenciais em linguagem de impacto com links para os ADRs e o threat model; a tabela do monorepo com a infraestrutura real; a qualidade com números reais; os detalhes em `<details>`), atualizando só o que mudou: os números de testes (os do CI do PR, que é o portão oficial), o status do roadmap (a Fase 2 por trilha, o modo portfólio, o `e2e-csp` e a contagem do HITL-063) e os diferenciais novos. Zero URLs reais de produção (`*.run.app`, `*.vercel.app`), zero caminhos locais, zero IDs reais de extensão, de projeto ou de repositório, zero credenciais.

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]), sigam em ciclo estrito de DevSecOps (AGENTS.md), em batelada de etapas atômicas, com checkpoint no STATE.md e um commit atômico + push por etapa, sob o Portão Híbrido (AGENTS.md §4.5; TRILHAS, cuidado 56). Etapas, nesta ordem, avançando o máximo que a janela de contexto permitir:

ETAPA 0: sincronização, o PR do 28º ciclo como portão oficial e as respostas [ORCHESTRATOR] + [QA_EVALS]
- A busca de " (" no repositório e no cofre (sem node_modules) e o git fsck; git fetch; gh pr list --state all --limit 3; o ruleset do master pela API (rules/branches/master, os 5 checks e, se o HITL-063 vier "sim", o e2e-csp); o Environment production pela API (o revisor, sem bypass, só o master, as variáveis: nunca alterem nada, Nível Vermelho).
- Com o PR mergeado: gh pr view <n> --json state,mergeCommit,headRefOid,statusCheckRollup e os logs, lidos pelo tail das linhas Test Files/Tests de cada pacote: o test com 9.610 (contratos 820, sonda 30, ci-policy 529, API 4.864, evals 111, extensão 2.455, portal 801) e a soma 555 no telemetry-catalog-cardinality.test.ts; o db com 252 passed; o e2e-csp com a linha da versão do Edge (>= 155) e "Tests 10 passed" (o 1º verde da contagem do HITL-063, ou o motivo da queda); o run do push no master com o deploy em "waiting" e rejeitado (gh api .../actions/runs/<id>/approvals e gh run view --json jobs: nenhum passo do deploy executado), a menos que a Parte B já esteja feita. O Renovate (gh, só leitura): a issue do Dependency Dashboard existe? algum PR dele foi aberto ou mergeado sozinho (não pode)?
- Cada resposta vira registro no cofre antes de qualquer código: o HITL-063 no ADR-019 (emenda) e no publicar-branch-pr §5; o HITL-059 no ADR-010 (emenda) e no alertas-observabilidade; o HITL-058 no threat model §8 item 2 e no ADR-031 §7.12; o HITL-056 no ADR-033 (§10); o HITL-054 no ADR-004 e no loja-extensao §2; o modo portfólio no ADR-034 §6 e no threat model §8; a resposta "Estação" no STATE.

ETAPA 1 (Prioritária e condicional): a correção do que o CI do 28º ciclo derrubar [QA_EVALS] + [DEV] + [APPSEC]
- Só se algum job do PR (secrets, quality, test, db, image ou e2e-csp) cair. Pelo cuidado 56, uma queda num pacote que não rodou na estação vem antes de qualquer código novo.
- Reproduzam só o pacote do job caído na estação (Portão Híbrido: pnpm --filter <pacote> test --maxWorkers=2, sem cache); a causa medida antes da correção; TDD; 100% de cobertura; mutante novo se a correção criar uma condição. O db só se reproduz localmente com "Estação: livre"; senão, a correção se prova no próximo PR (gh pr checks <n> --watch).
- Se o e2e-csp cair: corrijam só o teste ou o job, nunca afrouxem a regra navegador nem a versão mínima (E-1 a E-7 do ADR-019, emenda da sessão 50); a contagem do HITL-063 volta a 0.
- Checkpoint no STATE.md, commit atômico e push (PORTAO: ok).

ETAPA 2A (Autônoma — Custo Zero, baixa RAM, só no papel): F1-FX-01 — o desenho do câmbio ao vivo opcional [ARCHITECT] + [APPSEC]
- Avaliem o consumo de contexto antes de começar; se estiver >= 75%, parem e vão direto para o Portão Final e Fase 4.
- Leiam antes: o ADR-002 §4.2.3 (a tabela fxToBrl como fallback, o HITL-018), a ScoringPolicy e o se1 (apps/api/src/domain), o ADR-015 (o cache e a chave versionada), o ADR-014 (os limites e a cota no Upstash), o threat-model (§7 a §9) e o BACKLOG F1-FX-01.
- Escrevam um ADR novo (proposto) antes de qualquer código: a porta FxRateSource na aplicação (o domínio recebe a taxa pela política e continua puro, SR-13), o cliente por fetch com prazo explícito, teto de corpo, redirect fechado e lista fechada de cabeçalhos, o cache no Upstash com TTL e chave versionada, a faixa de sanidade por moeda (fora dela, a tabela fixa), o fallback para a tabela da ScoringPolicy em toda falha (falha fechada para a tabela, nunca para uma taxa sem conferência), o registro da taxa e da data usadas no ScoreResult (e o que isso muda no contrato, no rc1 e na versão do se1), a telemetria só com rótulos da lista fechada e a versão de peça que muda.
- O [APPSEC] audita com condições numeradas (a fonte como dependência hostil: resposta gigante, taxa absurda, fora do ar, redirect; nenhum dado do usuário sai na chamada; T e SR do threat model que se aplicam) e o residual vira linha da §9.
- A escolha da fonte gratuita é do humano (human_input do F1-FX-01): um agente de leitura confere na fonte, no dia, de 2 a 3 opções gratuitas (termos de uso, cota, exigência de chave, uso comercial) e o [SCRIBE] abre um HITL de decisão com a tabela e um runbook, sem nenhuma chamada à fonte pela equipe. Nenhum código nesta etapa.
- Checkpoint no STATE.md; commit de docs só no fim da sessão (o ADR vive no cofre e sai pelo publish_docs.py).

ETAPA 2B (Autônoma — Custo Zero, só com "Estação: livre"): QA-03 e QA-04 em observação [QA_EVALS]
- Só se o humano responder "Estação: livre" e sobrar contexto; senão, pulem e registrem no STATE. Sem mudar nenhum prazo de produção nem o orçamento de 200 ms do SR-09: o edge-socket com o compose-app sob a carga sintética do qa03_load.mjs (12 workers) e a suíte E2E da extensão, 3 rodadas cada, uma por comando, com a pilha parada; se algo cair, registrem a mensagem e a rodada no BACKLOG antes de qualquer mudança (só com prova empírica de ganho, 3 rodadas limpas em sequência). Com a estação livre, rodem também o D-01 do mut_auth01.py com a pilha (dispensado na sessão 50).

ETAPAS 3 a 7 (Condicionadas a HITLs pendentes / Modo portfólio):
- ETAPA 3 (a B4 no real e o critério de rollback pelo alerta do fallback, com a 2ª posição da cadeia no resumo da telemetria), ETAPA 4 (a Parte B do deploy), ETAPA 5 (a Parte 2 da loja / B2), ETAPA 6 (a cobrança B1) e ETAPA 7 (a B0b): ficam puladas enquanto o HITL-059 (deploy), o HITL-056 (Partes A e B), o HITL-054 e o modo portfólio seguirem pendentes/mantido (preservem as definições no próximo next-step.md). A operação da F1-SEC-02 (retirar a chave antiga do anel pelo criteria_rewrap_total) espera um deploy com a recifragem.

Restrições da sessão:
- Nada gasta cota de LLM. Nada toca no Supabase real, no Cloud Run, no Vercel, no Google Cloud (Secret Manager, IAM, WIF, Logging, Monitoring, Billing), no GitHub (Environments, rulesets, aprovação de deploy, apps, apagar branch), num painel de loja ou de gateway, nem numa fonte de câmbio real. A API é provada contra o PostgREST, o GoTrue, o Upstash, o Groq e a Workers AI simulados em socket real.
- Portão Híbrido (AGENTS.md §4.5, cuidado 56): na estação, só os pacotes modificados na sessão, sem cache e em série, com o Vitest em --maxWorkers=2 (pnpm --filter <pacote> test --maxWorkers=2, sem "--" antes) e NODE_OPTIONS=--max-old-space-size=2048 se preciso; nada de supabase start nem test:db sem mudança em supabase/ ou num *.db.test.ts (e, com mudança, só com "Estação: livre"; senão, a prova é o job db do PR). Nenhum turbo test do monorepo inteiro na estação.
- O gate de evals (ADR-032): nenhuma nota muda sem a regeneração local com EVAL_GATE_UPDATE=1 e a explicação no commit (queda acima de 2 pp só com EVAL_GATE_ACEITAR); nunca editem um cassete à mão.
- Memória da estação: rodadas em primeiro plano, uma por comando; mutantes de E2E em lotes de 3 ou 4; se o sistema parar um processo por memória, registrem no STATE e sigam para a Fase 4 com o que já passou, delegando o resto ao CI do PR.
- Repositório público e log do CI público: nenhum caminho local, e-mail, host real (run.app, vercel.app, chromiumapp), número de projeto, id de repositório ou ID de scratchpad em arquivo rastreado ou mensagem de commit; host de teste só em .test, .invalid ou exemplo.test; IDs de extensão de teste só os falsos públicos. Todo literal com cara de chave, JWT, sb_secret_/sb_publishable_ ou e-mail nasce em tempo de execução, também dentro de test.each (cuidado 48). O nome e o e-mail do controlador nunca no repositório nem no cofre. A varredura acusa qualquer UUID como "id de scratchpad" e o formato regra@onde dos testes da política como e-mail: confiram cada achado.
- Push: a saída do prepush.sh numa variável e o push só se ela tiver "PORTAO: ok" (nunca com ";"); sem --force. Não commitem o next-step.md editado pelo humano antes de reescrevê-lo (guardem a cópia no scratchpad).
- Lint de cada pacote mexido antes do commit da etapa (cuidado 48), e o lint:deps quando mexerem em import entre pacotes ou camadas (cuidado 50).
- Sincronização e mutação (cuidados 40 a 43, 46, 50 e 53 a 55): " (" antes de começar; antes de toda rodada, anchors_check.py, o git add da fatia, tree_check.py save e a limpeza do out/; depois, tree_check.py check, o git diff e o anchors_check de novo. Nenhuma rodada em paralelo. Todo comando de mutação ganha o controle positivo; "MUTANTE PRESENTE" com texto comum se resolve tornando o mutante único.
- Script com barra invertida (\n, \r, \., \d, \b) só pela ferramenta Write ou Edit, nunca por heredoc (cuidados 33 e 54). No cofre, CRLF só no ADR-004, no ADR-008 (sem alterar linhas LF antigas) e no golden-dataset-spec; o resto LF, conferido por bytes; no repositório, o AGENTS.md e o README.md são CRLF. Resultado de teste se lê pelo tail das linhas Test Files/Tests (cuidado 52).
- Freio de contexto (AGENTS §4.4): avaliem o consumo antes da Etapa 2A e da 2B; com a janela pesada (~75%+), parem imediatamente de iniciar novas etapas, façam o Portão Final e a Fase 4 completos e gerem o next-step.md.

FASE 1 [ORCHESTRATOR]
- Leiam o STATE.md (bloco da sessão 50, com a retomada de 2026-12-15), o HITL-QUEUE.md (037, 052, 054, 056, 058, 059, 063), o BACKLOG.md (F1-OPS-01, F1-FX-01, F1-SEC-02, QA-03, QA-04, F2-OPS-01, F2-BETA-00) e o TRILHAS.md (tabela e cuidados 7, 14, 33, 35, 40 a 56).
- Copiem as ferramentas do scratchpad da sessão 50 (o da retomada tem as de fecho; o de 2026-12-14 tem as de mutação) e confiram o zip do gitleaks pelo checksums.txt: mutlib.py, tree_check.py, anchors_check.py, control.py, vins.py, apply_blocks.py, edit_lib.py, append_file.py, patch_lib.py, prepush.sh, scan_public.py, publish_docs.py, regen_contratos.py, check_map.py, qa03_load.mjs e os mut_*.py; o supacli, o dbenv.sh e o env.sh só com "Estação: livre".
- Leiam o ADR-019 (as emendas das sessões 49 e 50), o ADR-002 §4.2.3, o ADR-015, o ADR-010 (as emendas das sessões 47 a 49), o ADR-033 §8 a §10 e o ADR-034 §5 e §6; do threat-model, a §7, a §8, a §9 e a §10.
- Leiam o código antes de propor: o .github/workflows/ci.yml (o job e2e-csp), packages/ci-policy/src/workflow-policy.ts e o check-browser.ts; para a 2A, a ScoringPolicy, o ScoringEngine e o ScoreResult (apps/api/src/domain/scoring e packages/contracts).

PORTÃO FINAL E FASE 4 [SCRIBE]
- O portão é o Portão Híbrido (AGENTS.md §4.5): na estação, build, typecheck, lint e test só dos pacotes modificados na sessão, sem cache e em série (pnpm turbo run build typecheck lint --filter=<pacote> --concurrency=1 --force e pnpm --filter <pacote> test --maxWorkers=2, lidos pelo tail), o lint:deps e o prepush.sh com "PORTAO: ok"; o test:db local só com mudança em supabase/ ou num *.db.test.ts e "Estação: livre"; o E2E do portal ou da extensão em 3 rodadas só se o pacote mudar. Sessão só de docs: só o lint:deps e o prepush.sh. O portão completo do monorepo é o CI do PR do 29º ciclo (secrets, quality, test, db, image, e2e-csp): escrevam no HITL-037 os números esperados de cada pacote e do db antes do push.
- STATE a cada etapa. No fim: SESSION-LOG (só acréscimo, com o que ficou delegado ao CI e o que foi dispensado localmente); BACKLOG (F1-OPS-01, F1-FX-01, F1-SEC-02, QA-03, QA-04, F2-OPS-01, F2-BETA-00, PRE-LOJA-01); TRILHAS (tabela e cuidado novo); HITL-QUEUE (037, 063 e os que mudarem, com o HITL novo da fonte de câmbio); as emendas dos ADRs; o threat-model; o contratos-zod se o contrato mudar; o mapa do guia (check_map.py), o 01 e o 02; o docs/ pelo publish_docs.py com o gitleaks dir docs, o scan_public.py e a busca de " ("; o README; o next-step (status, pendências e o prompt completo, mantendo as etapas futuras pendentes e o que eventualmente não couber nesta sessão pelo freio de contexto), seguindo o mesmo padrão deste prompt.
```
