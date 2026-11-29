---
tipo: adr
id: ADR-031
titulo: "Gravar as análises e o feedback (F1-API-06): a linha mínima gravada depois do relatório, sem atrasar o stream e sem derrubar a análise; o banco força o relógio e um teto por usuário; retenção de 90 dias por função agendada no pg_cron; a rota de feedback com o dono pelo principal e a FK composta; e a exportação paginada por dentro da API"
status: aceito
aprovacao: "Decisão técnica interna ([ARCHITECT] + [APPSEC], sem veto, 15 condições). O consentimento do histórico é do humano (HITL-048): o código se constrói, e a ligação no composeApp espera a resposta. A migration no projeto real é HITL."
data: 2026-11-16
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)"]
escopo: "supabase/migrations, packages/contracts (limits, api, account), apps/api (rota de análise, gravador, cliente do PostgREST, persistência, rota de feedback, CORS, limites, telemetria, exportação), apps/web-portal (o teto da exportação)"
substitui: null
relacionados: ["[ADR-017-analyze-job-and-stream](ADR-017-analyze-job-and-stream.md)", "[ADR-018-postgres-schema-rls-and-criteria](ADR-018-postgres-schema-rls-and-criteria.md)", "[ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md)", "[ADR-014-rate-limit-and-quota](ADR-014-rate-limit-and-quota.md)", "[ADR-010-log-allowlist-and-telemetry](ADR-010-log-allowlist-and-telemetry.md)", "[ADR-007-api-edge](ADR-007-api-edge.md)", "[ADR-021-criteria-routes](ADR-021-criteria-routes.md)", "[ADR-025-side-panel-ui](ADR-025-side-panel-ui.md)", "[threat-model](../threat-model.md)", "*BACKLOG §F1-API-06*", "*HITL-QUEUE §HITL-048*"]
---

# ADR-031: Gravar as análises e o feedback (F1-API-06)

## 1. Contexto

As tabelas `analyses` e `analysis_feedback` existem desde a F1-DB-01 ([ADR-018-postgres-schema-rls-and-criteria](ADR-018-postgres-schema-rls-and-criteria.md) D2), com RLS forçada, a FK composta do feedback e os grants de `insert` para `authenticated`. Nenhum código as grava; a exportação da conta já as lê, com corte em 500 linhas ([ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md) D4). O ADR-018 D2 promete a retenção de 90 dias "na mesma entrega que começar a gravar".

### 1.1 Fatos conferidos antes do desenho
**Pelo código (agente de leitura, sessão 33):**
- **A1.** O `AnalyzeJob` não recebe o `userId` (minimização, ADR-017 D1); o `analysisId` é um UUID v4 do `IdGenerator` (`crypto.randomUUID`); o `requestId` é do cliente e serve só à idempotência da cota (o mesmo `requestId` repetido roda a análise de novo, gera outro `analysisId` e não gasta cota).
- **A2.** A rota escreve o `result` e fecha o stream no `finally`; o `SseStream.write` devolve `false` depois do fim ou com o cliente fora. O principal e o Bearer estão na rota, não no job.
- **A3.** O cliente do PostgREST tem `select`, `upsert` (sempre `merge-duplicates`, sem ler a resposta) e `rpc`; as listas de tabelas e colunas graváveis são fechadas, e só a `user_criteria` é gravável hoje.
- **A4.** O `EXTENSION_ROUTES` compara o caminho cru exato; uma rota com parâmetro não casa com ele.
- **A5.** O `ApiErrorCodeSchema` não tem "não encontrado"; rota inexistente já responde 404 com `PROIBIDO` (`build-app.ts`).
- **A6.** O painel da extensão já mostra o `analysisId` ("Código da análise").
- **A7.** Cota diária de 50 análises por usuário (dia de Brasília); classes de limite `padrao`, `analise`, `criterios` e `conta`.

**Medidos na pilha local (Docker, CLI 2.120.0, PostgREST e Postgres de verdade; `probe_f1api06.mjs` no scratchpad da sessão 33):**
- **M1.** O insert com o `id` de outra conta dá **409 `23505`** e não sobrescreve nada.
- **M2.** **O `created_at` mandado pelo cliente é aceito** (um `2099-01-01` passou com 201): hoje, quem tem o próprio JWT e a *publishable* escaparia da retenção.
- **M3.** O upsert do feedback por `on_conflict=analysis_id` dá 201 na inserção e 200 na atualização.
- **M4.** O upsert de B na análise de A **que já tem feedback** dá **403 `42501`** (o ramo `DO UPDATE` bate na RLS), e a linha de A fica intacta; na análise de A **sem feedback**, ou num id que não existe, dá **409 `23503`** (a FK composta). A diferença entre os dois é um oráculo de existência.
- **M5.** Um gatilho que levanta `PT429` vira **HTTP 429** no PostgREST; `P0001` vira 400 e `54000`, 500.
- **M6.** O papel `postgres` tem `BYPASSRLS` (e não é superusuário); o `service_role` também tem. O `pg_cron` 1.6.4 está em `shared_preload_libraries`.

**Pela documentação do Supabase (MCP `search_docs`, 2026-11-16):** a plataforma hospedada suporta o `pg_cron` ("Supabase Cron"), instalado pelo painel (Integrations → Cron) ou por `create extension pg_cron with schema pg_catalog`; os jobs ficam em `cron.job` e as execuções em `cron.job_run_details`; a recomendação é até 8 jobs simultâneos e até 10 minutos por job.

## 2. Decisões

### D1. Gravar a análise: na rota, depois do `result`, por um gravador da camada de aplicação
- **Onde:** um caso de uso novo, `AnalysisRecorder` (`application/analysis/analysis-recorder.ts`), chamado pela rota `POST /v1/analyze` **depois** de o `result` ter sido entregue ao stream (`sse.write` devolveu `true`). O `AnalyzeJob` não muda e continua sem o `userId` (D1 do ADR-017): quem conhece o dono é a rota.
- **Sem atrasar o stream:** a rota chama `void recorder.record(subject, report)`; o gravador tem prazo próprio (2.000 ms), **nunca rejeita** e nunca toca no relatório. O `finally` fecha o stream na mesma hora.
- **Só o que saiu:** se o `write` do `result` devolveu `false` (o cliente saiu), nada é gravado: o usuário não viu o `analysisId` e não daria feedback.
- **O id:** o **`analysisId` do servidor**, nunca o `requestId` do cliente. O insert é simples (sem upsert); a tabela não tem grant de `update`; um id repetido dá 409 `23505` (M1) e não sobrescreve nada. O cliente não escolhe id nenhum.
- **A linha:** `id`, `user_id` (do principal), `decision_path`, `verdict` e `score`. **Nunca:** texto, título, empresa, `textHash`, `requestId`, plataforma, versões ou provedor (T38; ADR-018 D2). O `created_at` é do banco (D2).
- **Falha:** a gravação que falha (prazo, 4xx, 429 do teto, 5xx, rede) vira um evento de telemetria e uma linha de log sem campo (`analise_gravacao_falhou`). A análise já saiu e não muda.
- **O `requestId` repetido** (a extensão reenvia depois de um 401) gera outra análise e outra linha. É raro, cabe no teto (D2) e reflete o que o usuário viu.

### D2. O banco força o relógio e um teto por usuário (migration nova)
O usuário tem o próprio JWT e a *publishable* é pública: tudo o que a API grava com o JWT dele, ele também pode gravar direto no PostgREST (o ADR-018 §3 já registrava "o dono pode inserir `analyses` falsas para si"). Por isso as regras moram no banco, não na API:
- **Gatilho `before insert` em `analyses`:** força `created_at := now()` (fecha o M2: ninguém escapa da retenção com uma data futura) e aplica o **teto de 100 linhas por usuário em 24 horas corridas**, com um `pg_advisory_xact_lock` por usuário (o teto é exato também sob concorrência). Acima do teto: `PT429` (M5), mensagem fixa `analises_limite_diario`.
- **Por que 100:** o dobro da cota diária de 50 (o dia de Brasília permite 50 às 23:59 e mais 50 às 00:00). O uso legítimo pela API nunca passa; o abuso direto fica limitado a 100 por dia, ou cerca de 9.100 linhas na janela de retenção.
- **Gatilho `before insert or update` em `analysis_feedback`:** força `updated_at := now()`.
- **Índices:** `analyses (user_id, created_at)` (o teto e a exportação) e `analyses (created_at)` (a retenção).
- **As constantes vivem em dois lugares:** a migration e o contrato (`ANALYSES_DAILY_ROW_CAP = 100`, `ANALYSES_RETENTION_DAYS = 90`). O `test:db` prende as duas contra o contrato, e um teste da API prende o teto em pelo menos o dobro da cota diária.

### D3. Retenção de 90 dias: uma função agendada no `pg_cron`, sem chave de alto privilégio
- **A função:** `public.purge_expired_analyses(p_limit integer default 5000) returns integer`, `security invoker`, `search_path` vazio, dona `postgres`. Apaga as análises com `created_at < now() - interval '90 days'` (estritamente mais velhas que 90 dias), das mais velhas para as mais novas, no máximo `p_limit` por execução (1 a 50.000; fora disso, erro), e devolve quantas apagou. O feedback vai junto pela FK composta (`on delete cascade`).
- **Quem roda:** o `pg_cron`, como `postgres` (que tem `BYPASSRLS`, M6). **Ninguém mais executa:** `revoke all` de `public`, `anon`, `authenticated` e `service_role`. Nenhuma chave *secret* e nenhum `service_role` (a emenda do ADR-018 §3.3 que previa o grant ao `service_role` cai).
- **O agendamento na própria migration:** `create extension if not exists pg_cron with schema pg_catalog` e `cron.schedule('trampo-retencao-analises', '17 * * * *', 'select public.purge_expired_analyses(5000)')`, de hora em hora (até 120 mil linhas por dia). O `cron.schedule` com nome substitui o job de mesmo nome, então reaplicar não duplica.
- **Prova no job `db`:** a borda exata (90 dias mais 1 segundo apaga; 90 dias menos 1 segundo fica), o limite por execução, o *cascade* do feedback, a ACL da função e o job no `cron.job` com o horário e o comando exatos.
- **No projeto real:** a migration é aplicada por HITL (o SQL Editor), como as anteriores; o runbook confere o `cron.job` e, um dia depois, o `cron.job_run_details`.

### D4. A rota de feedback: `POST /v1/analyses/:analysisId/feedback`
- **Contrato:** a constante da rota e o `analysisFeedbackPath(id)`, o `AnalysisFeedbackParamsSchema` (`analysisId` UUID) e o `ANALYSIS_FEEDBACK_BODY_MAX_BYTES = 256`; o corpo é o `AnalysisFeedbackRequestSchema` que já existe.
- **Dono:** só do principal (`sub` do token); o corpo não tem `user_id`. O upsert por `on_conflict=analysis_id`, com as colunas `analysis_id`, `user_id`, `agreement` e `reason` (o `updated_at` é do banco, D2).
- **Duas barreiras no banco:** a FK composta (`analysis_id`, `user_id`) só aceita análise do mesmo dono; a RLS recusa tocar na linha de outro.
- **Respostas:** 204 na gravação (201 ou 200 do PostgREST); **404 `PROIBIDO`** para a análise inexistente **e** para a de outro dono (o 409 `23503` e o 403 `42501` viram a mesma resposta, sem o oráculo do M4; o mesmo par código e status da rota inexistente, A5, e nenhum código novo no contrato); 400 para corpo ou parâmetro fora do schema; 413 acima de 256 bytes; 503 para o resto (o upsert é idempotente: repetir é seguro).
- **Classe de limite nova `feedback`:** 10 por minuto por usuário e 30 por IP (uma escrita curta; emenda ao [ADR-014-rate-limit-and-quota](ADR-014-rate-limit-and-quota.md) D4).
- **Quem alcança:** a extensão, porque o botão fica no Side Panel ao lado do "Código da análise" (A6). O `EXTENSION_ROUTES` passa a aceitar a rota pelo **padrão roteado** (`POST /v1/analyses/:analysisId/feedback`) **e** o caminho cru tem de casar com `^/v1/analyses/[0-9a-f-]{36}/feedback$` (A4; um caminho com `..`, `%2F` ou barra dupla fica de fora). O portal alcança servidor a servidor (sem `Origin`). O botão em si é uma trilha da extensão (*BACKLOG §F1-EXT-10*), com emenda ao [ADR-025-side-panel-ui](ADR-025-side-panel-ui.md).
- **Log e telemetria:** nenhum log no sucesso; `feedback_gravacao_indisponivel` no 503; o evento `analysis_feedback` com o `agreement` (D7).

### D5. Exportação paginada por dentro da API (F1-PORTAL-05 item 2)
- **Um arquivo só, montado no servidor da API:** o `AccountService` lê as duas listas em páginas de 1.000 linhas (o `max_rows` do PostgREST), por **cursor de chave** (`created_at`, `id`) do mais novo para o mais velho (`analyses`), e (`updated_at`, `analysis_id`) no feedback, até 10 páginas por lista.
- **O teto sobe de 500 para 10.000 linhas por lista** (`ACCOUNT_EXPORT_MAX_ROWS`), acima do máximo possível com a retenção e o teto do D2 (cerca de 9.100); a marca `…Truncated` continua no arquivo para o caso impossível.
- **O documento não muda de forma**, então o `schemaVersion` continua 1: só o teto muda, e todos os leitores estão no monorepo.
- **Prazos e tetos novos:** 256 KiB por página no cliente do PostgREST da conta; 10 s no `AccountService`; no portal, 4 MiB e 15 s para a exportação. A rota continua na classe `conta` (uma chamada só do portal).

### D6. Consentimento do histórico: decisão do humano (*HITL-QUEUE §HITL-048*)
O requisito diz que o resultado da análise é "**Opcional, com consentimento**", para histórico e feedback (*ideia_projeto* §5), e a pergunta aberta 12 lembra que o histórico entra no escopo da LGPD. **Duas opções:**
- **(A) Consentimento por usuário (recomendada):** uma tabela `user_settings` (`user_id`, `analysis_history`, padrão desligado) com RLS; a página `/conta/dados` ganha a opção "Guardar o meu histórico por 90 dias"; o gravador só grava com a opção ligada (uma leitura a mais, depois do `result`, sem atrasar nada). Desligar a opção apaga o histórico (função `SECURITY DEFINER` do próprio usuário, no molde da `delete_own_account`).
- **(B) Ligado para todos na Fase 1:** o projeto é pessoal; a gravação começa ligada e o consentimento por usuário entra antes do beta (portão da Fase 2).
- **Até a resposta:** o gravador, o cliente, a persistência e a rota de feedback se constroem e se testam; **o `composeApp` não liga o gravador** (a opção `recorder` do `buildApp` fica nula), no molde da cadeia de LLM, que esperou o S-1 para ser ligada. Nenhuma linha é gravada em produção antes do HITL-048.

### D7. Telemetria e log (emenda ao [ADR-010-log-allowlist-and-telemetry](ADR-010-log-allowlist-and-telemetry.md) D2, D5 e D6)
- **Eventos novos:** `analysis_record` com `outcome` (`gravada`, `recusada`, `limite`, `indisponivel`) → métrica `analysis_record_total{outcome}`; `analysis_feedback` com `agreement` → `analysis_feedback_total{agreement}`. Nenhum identificador, nota ou veredito.
- **Log:** `analise_gravacao_falhou` (warn, sem campo) e `feedback_gravacao_indisponivel` (warn, sem campo).

### D8. O que NÃO entra
- A invalidação do cache por "discordo" recorrente (*BACKLOG §F1-OBS-02*).
- **O sinal "discordo" por plataforma e por versão do prompt** (*ideia_projeto* §7): a linha mínima não tem plataforma nem versão. Guardar as duas (dados não pessoais, mas comportamentais) é um ADR próprio (*BACKLOG §F1-OBS-04*).
- O botão na extensão (*BACKLOG §F1-EXT-10*) e o histórico no portal (desenho próprio).
- O e-mail e o provedor na exportação (F1-PORTAL-05 item 1).

## 3. Auditoria do `[APPSEC]` (sem veto, 15 condições)

**Fronteiras:** TB4 (extensão → API: a rota de feedback), TB5 (portal → API), TB8 (API → PostgREST com o JWT do usuário) e o próprio banco (gatilhos, função agendada).
**Ameaças:** **T38** (IDOR e inundação no feedback), **T55** (nova: o dono abusando da gravação direta no PostgREST), T7 (abuso de recurso), T30 (falha que vira promessa), T52 (o *cascade* da exclusão) e T34 (retenção).

**Condições (cada uma com teste):**
1. **A linha mínima:** o insert só leva as 5 colunas da lista fechada do cliente (nenhuma chave do relatório além delas; teste com canário no texto, no título e no `requestId`).
2. **O id é do servidor:** o gravador usa o `report.analysisId`; um `id` repetido dá 409 e não sobrescreve (job `db`).
3. **Nunca derruba a análise:** o gravador que lança, rejeita, trava ou devolve lixo não muda o stream nem o relatório; nada é gravado se o `result` não saiu.
4. **O relógio é do banco:** um `created_at` futuro mandado direto vira `now()` (job `db`); o `updated_at` do feedback também.
5. **O teto exato:** a 100ª linha em 24 h passa e a 101ª dá 429 `PT429`; outro usuário não é afetado; a linha de 24 h e 1 s não conta (job `db`).
6. **A retenção na borda exata** (90 dias e 1 s apaga, 90 dias menos 1 s fica), o limite por execução e o *cascade* do feedback (job `db`).
7. **Ninguém além do `postgres` executa a função de retenção** (`anon`, `authenticated` e `service_role` com 42501; ACL no catálogo).
8. **O job agendado** existe com o nome, o horário e o comando exatos (job `db`, pelo `cron.job`).
9. **O feedback só na própria análise:** B na análise de A (com e sem feedback) e num id inexistente recebe a **mesma** resposta (404 `PROIBIDO`), e a linha de A não muda (rota contra o PostgREST simulado e job `db` contra o real).
10. **O dono só do principal:** um `user_id` no corpo é recusado (o schema é estrito); o parâmetro fora de UUID é 400 sem tocar no banco.
11. **CORS:** a extensão alcança só o caminho cru que casa com a regex; `..`, `%2F` e barra dupla dão 403; as rotas da conta continuam fora do alcance da extensão (o M-15 do `mut07g.py` de novo).
12. **Classe `feedback`** com os números presos por teste; o 413 acima de 256 bytes sem parse.
13. **A exportação inteira:** com 2.500 linhas plantadas, o arquivo traz as 2.500, na ordem, sem repetição nem buraco entre as páginas (job `db` contra o PostgREST real, que tem o `max_rows`); falha de qualquer página dá 503, sem documento parcial.
14. **SR-12:** nenhum `sub`, `analysisId`, nota ou veredito em log ou métrica.
15. **Mutação dirigida** por camada antes do push (banco D-, API R-, rota F-) e **nada gravado em produção antes do HITL-048**.

**Residuais (§9 do [threat-model](../threat-model.md)):** o dono ainda grava análises falsas **para si** (até 100 por dia; o feedback agregado trata a linha como declarada pelo usuário); o teto é por janela de 24 h corridas, não pelo dia de Brasília; até o HITL da migration, a retenção não roda no projeto real (e nada é gravado lá até o HITL-048).

## 4. Plano de testes (`[QA_EVALS]`)
- **Contrato:** as constantes novas, o schema dos parâmetros, o caminho do feedback e o teto da exportação, 100% nas 4 métricas.
- **Banco (`analyses.db.test.ts`, job `db`):** as condições 2, 4 a 8, 9 (pelo PostgREST real) e 13; as constantes contra o contrato; o catálogo dos gatilhos e da função; o *cascade* da exclusão da conta com as linhas novas (o `account.db.test.ts` continua verde).
- **API:** unidade do gravador, do cliente (o `insert` e a classificação do upsert), da persistência e da rota (pelo `buildApp`), 100% nas 4 métricas; socket real contra o PostgREST simulado (que ganha o `POST` em `analyses` e `analysis_feedback`, com os códigos medidos no M1 a M5); o boot com as peças reais (o `composeApp` sem o gravador ligado).
- **E2E da extensão:** só quando o painel mudar (*BACKLOG §F1-EXT-10*).
- **Mutação:** `mut_analyses_db.py` (D-) contra a pilha local; `mut_api06.py` (R- e F-) pela unidade.

## 5. Partição em commits (fatias, uma por commit)
1. **Contrato** (as constantes, o schema do parâmetro e o caminho).
2. **Banco:** a migration (gatilhos, índices, função de retenção e o job), o `analyses.db.test.ts` e o catálogo.
3. **API, gravação:** o `insert` do cliente, a persistência `SupabaseAnalysisLog`, o `AnalysisRecorder`, o evento `analysis_record` e a opção `recorder` da rota (desligada no `composeApp`).
4. **API, feedback:** a classificação do upsert, a classe `feedback`, a rota, o CORS por padrão e o evento `analysis_feedback`.
5. **Exportação paginada:** o cursor no `AccountService`, o teto novo e o portal.
6. **Depois do HITL-048:** o consentimento (se a opção A) e a ligação no `composeApp`.

## 6. Alternativas consideradas
- **Gravar dentro do `AnalyzeJob`:** recusada; o job ganharia o `userId` e o Bearer (minimização do ADR-017 D1).
- **O `requestId` como chave:** recusada; o cliente escolheria o id da linha.
- **Gravar pelo servidor com chave de alto privilégio** (para o dono não gravar direto): recusada; o projeto não tem chave *secret* em uso (ADR-029 D1), e o teto no banco limita o abuso sem ela.
- **Retenção pela API num horário:** recusada; a API só tem o JWT de cada usuário, e um usuário que não volta nunca teria as linhas apagadas.
- **Paginação exposta ao portal** (um cursor na URL): recusada; cada página gastaria uma vaga da classe `conta` (3 por minuto), e o arquivo seria montado no portal.
- **Um código `NAO_ENCONTRADO` novo:** recusada; obrigaria a extensão a ganhar texto (cuidado 38). O 404 `PROIBIDO` já é o par da rota inexistente.

## 7. Emendas da implementação

### 7.1 Sessão 33 (2026-11-16): as fatias 1 e 2 (o contrato e o banco)
- **Contrato (`31f7a9b`):** `ANALYSES_RETENTION_DAYS`, `ANALYSES_DAILY_ROW_CAP`, `ANALYSIS_FEEDBACK_BODY_MAX_BYTES`, `ANALYSIS_FEEDBACK_ROUTE`, o `AnalysisFeedbackParamsSchema` e o `analysisFeedbackPath`, que lança fora do UUID (nenhum texto livre vira caminho). Contratos com 709 casos e 100%; mutação C- 7/7. O teto da exportação (500) só muda na fatia 5, com o resto da paginação.
- **Banco (`d26c949`):** a migration `20261116150000_analyses_history.sql` como o D2 e o D3 descrevem. **A retenção entrou na mesma fatia do banco** (a partição do §5 a punha junto; o prompt da sessão pedia fatia própria, e ela é a mesma migration). Idempotente: cada gatilho é removido antes de criado, e o job tem nome fixo.
- **Provas:** o `analyses.db.test.ts` (17 casos, escritos antes da migration: 7 falharam pelo motivo certo) cobre as condições 2, 4 a 9 e o que a fatia 4 vai usar (o 409 `23505`, o 403 `42501` e o 409 `23503`); com 90 linhas na janela, 20 pedidos simultâneos gravam exatamente 10. Na estação, contra a pilha local com `db reset`: `test:db` **198 de 198**. Mutação `mut_analyses_db.py` **D- 24/24**. A prova que vale é o job `db` do PR do 13º ciclo; o projeto real é o *HITL-QUEUE §HITL-049* (runbook *analises-retencao*).
- **Fatos novos:** o `create extension pg_cron with schema pg_catalog` e o `cron.schedule` rodam como `postgres` na pilha local da CLI 2.120.0, e o `cron.job` guarda o `username` `postgres`.

### 7.2 Sessão 34 (2026-11-27): o HITL-048 (opção A), o HITL-049 e o desenho da fatia 6 (consentimento), antes do código

**Respostas do humano (prompt da sessão 34):**
- ***HITL-QUEUE §HITL-048*: A** ("consentimento explícito por usuário em 'Seus dados', desligado por padrão, apagando o histórico ao desativar"). O D6 fica decidido pela opção (A).
- ***HITL-QUEUE §HITL-049*:** a migration `20261116150000_analyses_history.sql` foi aplicada no projeto real pelo SQL Editor, com o identificador do arquivo conferido; o §2 deu `pg_cron_ligado` 1, `funcoes_ja_existem` 0, `analises` 0 e `feedbacks` 0; o `pg_cron` já estava ativo (o painel não pediu nada); §4.1 a §4.4 conforme; §4.5 sem achado novo. **O §5 (o `cron.job_run_details` no dia seguinte) ficou pendente:** o humano declara a retenção ativa, mas a equipe só fecha a condição pela consulta. Nenhum "diverge": a decisão não volta ao `[ARCHITECT]` nem ao `[APPSEC]`. A residual "retenção só depois do HITL da migration" da §9 do [threat-model](../threat-model.md) fecha, com o §5 a conferir.
- O job `db` do PR #31 (13º ciclo) rodou a migration e o `analyses.db.test.ts` pela 1ª vez no CI, verde (conferido por `gh pr view 31`: os 4 checks `SUCCESS`, merge `15e1b57`).

**Consequência da opção (A): a fatia 6 muda de "só a ligação" para consentimento + ligação.** O desenho abaixo é a emenda do D6 (`[ARCHITECT]`; auditoria do `[APPSEC]` no fim, sem veto). Nenhum código antes desta emenda.

**D6.1 A tabela `user_settings` (migration nova, idempotente):**
- `public.user_settings (user_id uuid primary key references auth.users (id) on delete cascade, analysis_history boolean not null default false, updated_at timestamptz not null default now())`, RLS habilitada **e forçada**, uma policy de `select` só do dono (`auth.uid() = user_id`).
- **Nenhum grant de escrita direta:** `authenticated` só tem `select`; `anon` e `service_role` nada (o `revoke` explícito, como na F1-DB-01). A opção só muda pelas duas funções do D6.2: se o dono pudesse gravar a coluna direto, desligaria a opção sem apagar o histórico (a promessa do HITL-048 quebraria).
- **Sem linha = desligado.** Ninguém precisa de linha para nada funcionar; a exclusão da conta leva a linha pelo *cascade* do `auth.users`.

**D6.2 Duas funções do próprio usuário, no molde da `delete_own_account` (ADR-029 D2):**
- `public.enable_analysis_history()` e `public.disable_analysis_history()`, sem parâmetro, `security definer`, `search_path` vazio, dona `postgres`, `execute` só para `authenticated` (revogado de `public`, `anon` e `service_role`); o dono vem do `auth.uid()`; sem JWT, erro.
- `enable` grava `analysis_history = true` (upsert da linha do dono) e devolve `ligado`.
- `disable` grava `analysis_history = false` **e apaga as análises do dono na mesma transação** (o feedback vai junto pela FK composta) e devolve `desligado`. Repetir é seguro (idempotente).
- A resposta é uma palavra JSON (o RPC do cliente lê até 64 bytes; ADR-029 D3). As duas entram na lista fechada `POSTGREST_FUNCTIONS`.

**D6.3 O banco recusa a gravação sem consentimento (cuidado 39):**
- O gatilho `analyses_before_insert` ganha, **antes** do relógio e do teto, a conferência da opção do dono: sem linha, ou com `false`, a inserção é recusada com um `SQLSTATE` próprio, `PT412` (que o PostgREST traduz em HTTP 412; **a medir na pilha local antes do código**, como o `PT429` do M5).
- Isso fecha a corrida (a opção desligada entre a leitura do gravador e o insert) e a gravação direta pelo PostgREST com o próprio JWT (T55): sem a opção, nem o dono grava.

**D6.4 O gravador lê a opção antes de gravar (defesa em profundidade):**
- O `AnalysisRecorder` lê a `user_settings` do dono (um `select` com o mesmo JWT) e só tenta o insert com `analysis_history = true`. A leitura que falha (inclusive a tabela inexistente, num projeto real sem a migration nova) **não grava**: falha fechada.
- O resultado ganha o `outcome` **`sem_consentimento`** (a leitura deu desligado, ou o insert deu 412), que não gera linha de log (é o caso normal de quem não ligou a opção) e conta na métrica `analysis_record_total{outcome}` (emenda ao D7 e ao [ADR-010-log-allowlist-and-telemetry](ADR-010-log-allowlist-and-telemetry.md) D5).
- **A ligação no `composeApp` entra na mesma fatia, mas o deploy da API com o gravador só depois da migration nova no projeto real** (HITL novo, com o §5 do HITL-049). A leitura do D6.4 é a trava se a ordem falhar.

**D6.5 A API e o portal:**
- API: `GET /v1/account/settings` (`{ analysisHistory: boolean }`, validado na saída, `no-store`) e `PUT /v1/account/analysis-history` (`{ enabled: boolean }` estrito, 204, 503 sem eco), na classe `conta`, fora do alcance da extensão (o CORS da conta não muda). Contrato novo em `@trampo/contracts/account`, com a §9 do [contratos-zod](../contratos-zod.md).
- Portal: a `/conta/dados` mostra o estado e um formulário (Route Handler `POST` com `Origin` exato e `Sec-Fetch-Site`, fora do segmento da página, cuidado 37). O texto do desligar avisa, antes do clique, que o histórico será apagado; "histórico apagado" só com o 204; o 503 diz "não confirmado" (cuidado 38).
- A exportação não muda de forma (`schemaVersion` 1). O estado da opção no arquivo fica para a *BACKLOG §F1-PORTAL-05* (com o e-mail e o provedor).

**D6.6 Partição da fatia 6 (commits):** 6a o banco (a tabela, as funções, o gatilho e o `test:db`, com o fato do 412 medido antes); 6b o contrato e a API (as rotas, o `select` no gravador, o `outcome` novo e a ligação no `composeApp`); 6c o portal (a opção na `/conta/dados`, a integração e o E2E). HITL novo: a migration no projeto real (com o §5 do HITL-049), antes de qualquer deploy com o gravador.

**`[APPSEC]` (sem veto; condições 16 a 23, cada uma com teste):**
16. **Desligado por padrão:** sem linha em `user_settings`, nenhuma análise é gravada (unidade do gravador e `test:db` pelo gatilho).
17. **Desligar apaga:** depois do `disable_analysis_history`, o dono não tem análise nem feedback; a resposta só vem depois do `delete` (`test:db`).
18. **Ninguém grava a opção direto:** `insert`, `update` e `delete` em `user_settings` com o JWT do dono dão 42501 (`test:db`, ACL no catálogo).
19. **O gatilho recusa sem consentimento** também a gravação direta pelo PostgREST (412, medido), e recusa antes de tomar o *advisory lock*.
20. **O gravador falha fechado** quando a leitura da opção falha, trava ou devolve lixo (unidade e socket real).
21. **Promessa só com 204** no portal e na API; o 503 nunca diz "apagado" (integração e E2E).
22. **A exclusão da conta leva a `user_settings`** pelo *cascade* (`account.db.test.ts` estendido).
23. **Mutação** D- (a migration nova), R- (o gravador) e U-/I-/Q- (o portal) antes do push; **nenhuma linha gravada em produção antes do HITL da migration nova**.

**Residual (§9 do [threat-model](../threat-model.md)):** quem liga a opção e grava direto pelo PostgREST ainda grava análises falsas para si (o T55 de antes, até 100 por dia); o consentimento em si é o registro da `user_settings` (o `updated_at` é a data do último consentimento ou da revogação), sem histórico de versões do aviso (o portão da Fase 2 decide se o texto do aviso ganha versão, como o `aviso-1` da extensão).

### 7.3 Sessão 34 (2026-11-27): as fatias 3, 4 e 5 no código
- **Fatia 3, a gravação (`d7d030d`):** o `insert` do cliente do PostgREST (lista fechada `PostgrestInsertColumns`, só as 5 colunas de `analyses`; `Prefer: return=minimal`, sem `on_conflict`; 32 KiB; `redirect: "error"`; o resultado só pelo status: 201 `gravada`, 429 `limite`, 400/403/409 `recusada`, o resto `indisponivel`; nada enviado é `recusada`; o corpo nunca é lido), a porta `AnalysisLog`, o `SupabaseAnalysisLog`, o `AnalysisRecorder` (2.000 ms pelo `withDeadline`, nunca rejeita, o `analysisId` do servidor), o evento `analysis_record` com a métrica `analysis_record_total{outcome}` e o log `analise_gravacao_falhou`. A rota grava só quando o `write` do `result` devolveu `true`, sem `await` antes do `end`, com o sujeito guardado pelo preHandler dos critérios. **O `composeApp` não liga o gravador** (teste prende). Condições 1, 2, 3 e 14 com teste; o socket real com as peças reais (nenhum canário do texto, do título ou do `requestId` no corpo do insert). Mutação `mut_api06.py` **R- 20/20**.
- **Fatia 4, o feedback (`bdf11da`):** `POST /v1/analyses/:analysisId/feedback` com o parâmetro e o corpo pelos schemas do contrato (400 antes do banco), `bodyLimit` de 256 bytes (413 sem parse), o dono só do principal, 204, o 404 `PROIBIDO` igual ao da rota inexistente para o 409 `23503` e o 403 `42501`, 503 com `feedback_gravacao_indisponivel` e `no-store` sempre. **Decisão:** o `upsert` dos critérios não mudou (ok verdadeiro ou falso; teste prende); o feedback usa um irmão, o `upsertClassified` (201/200 gravada, 403/409 negada, o resto indisponível), com a mesma montagem do pedido. `AnalysisFeedbackService` (2.000 ms; a telemetria só na gravada), o `SupabaseAnalysisFeedbackStore`, a classe `feedback` (10/30), o CORS por padrão (`EXTENSION_PATTERN_ROUTES`) e o evento `analysis_feedback` com `analysis_feedback_total{agreement}`. O `composeApp` monta a rota (sem análise gravada, toda avaliação dá 404 até a fatia 6). Condições 9 a 12 e 14 com teste (o socket real prova que `..`, `%2F`, a barra dupla, as maiúsculas e o sufixo dão 403, e que a conta e os critérios seguem fora do alcance da extensão). Mutação **F- 24/24**, com o M-15 do `mut07g.py` portado às âncoras novas do `cors.ts`.
- **Fatia 5, a exportação paginada (`c1e6340`):** `ACCOUNT_EXPORT_MAX_ROWS` = 10.000 (o `schemaVersion` fica 1); páginas de 1.000 por cursor de chave composta; até 10 páginas por lista e uma sonda de 1 linha para a marca de corte; qualquer página que falha derruba a exportação; o `AccountService` com 10 s nas listas; 256 KiB por página no cliente da conta; o portal com 4 MiB e 15 s na exportação (prazo próprio, separado dos 5 s das outras chamadas). **Decisão (`[ARCHITECT]`):** a paginação ficou no adapter do Supabase, não no `AccountService`: o cursor precisa do valor **cru** do Postgres (em microssegundos), e o contrato converte a data para milissegundos; um cursor convertido pularia as linhas do mesmo milissegundo (o teste e o mutante P-08 provam). A porta `AccountStore` não mudou. O PostgREST simulado passou a comparar as datas como o Postgres (em microssegundos, com fuso) e a respeitar o `order` e o `or`. **`test:db` novo (`export.db.test.ts`):** 2.500 análises plantadas como `postgres` em 26 lotes (o teto de 100 em 24 h vale para ele), cada lote envelhecido antes do seguinte, com as fronteiras das páginas no meio de lotes de data igual, e 2.500 avaliações com o mesmo `updated_at`: o arquivo traz as duas listas inteiras, na ordem do banco, sem repetição nem buraco, contra o PostgREST real com o `max_rows` de 1.000 (condição 13). Mutação **P- 20/20**; o `mut_account_api.py` rodado de novo (58 mortos, o R-10 equivalente e 11 não aplicados, substituídos pelo P-) e o `mut_portal03.py` (`64 mortos, com o U-19 portado no P-20; refeito com a árvore conferida antes e depois`).
- **Na estação (sessão 34):** a pilha local (Docker, CLI 2.120.0 conferida) e o `psql` 17.11 do zip oficial do EDB (baixado com o aval do humano): `test:db` **200 de 201**; a única falha é o caso de falha fechada do `auth-hook.db.test.ts`, que cai na estação pelo md5 da migration restaurada com CRLF (cuidado 38), não no CI. A prova que vale é o job `db` do PR do 14º ciclo.
- **Falta a fatia 6** (o consentimento e a ligação, §7.2), que espera uma sessão própria.

### 7.4 Sessão 35 (2026-11-28): a fatia 6a no banco (o consentimento)

**Fatos medidos antes do código (pilha local, CLI 2.120.0; sonda `probe_pt412.mjs` no scratchpad da sessão 35):**
- **M7.** Um gatilho `BEFORE INSERT` que levanta **`PT412`** vira **HTTP 412** no PostgREST, com o `code` `PT412` e a mensagem do gatilho no corpo (o controle `PT429` deu 429, como no M5). O D6.3 fica como estava: nenhum outro código.
- **M8.** O gatilho `BEFORE` roda **antes** do `WITH CHECK` da RLS: A gravando com o `user_id` de B recebe o erro do gatilho (412), não o 403 `42501` da policy. Sem o gatilho, o mesmo pedido dá 403 `42501`.

**Migration `20261128150000_analysis_history_consent.sql` (idempotente):** a `user_settings` do D6.1 (RLS ligada e forçada, uma policy de `select` do dono, só `select` para `authenticated`, o `revoke` explícito de `anon` e `service_role`, o gatilho `user_settings_touch` que força o `updated_at`); as funções `enable_analysis_history()` e `disable_analysis_history()` do D6.2 (definer, `search_path` vazio, dona `postgres`, `execute` só para `authenticated`, 28000 sem JWT); e o `analyses_before_insert` reescrito com a conferência da opção do D6.3. O corpo do gatilho passa a morar nesta migration (a de `20261116150000` é sobrescrita por ela; o teto e o relógio são os mesmos).

**Decisões da implementação (`[ARCHITECT]`, revistas pelo `[APPSEC]`, sem veto):**
- **A conferência vem antes do lock e de novo depois dele.** A 1ª (antes do relógio, do teto e do lock) cumpre a condição 19: sem a opção, nada espera nem conta. A 2ª, depois do `pg_advisory_xact_lock`, fecha a corrida que a 1ª deixa aberta: cada comando do plpgsql em `READ COMMITTED` vê o que já foi commitado, então uma gravação que esperava o lock enquanto a opção era desligada é recusada.
- **O desligar toma o mesmo advisory lock** antes de gravar o `false` e apagar. Com isso, a gravação que já passou pelas duas conferências termina antes do `delete` (e é apagada por ele), e a que chega depois é recusada. Sem o lock no desligar, uma gravação em voo podia sobreviver ao "desligar apaga" (a promessa do HITL-048).
- **A conferência é `security invoker`** (como o resto do gatilho): ela só enxerga a opção de quem grava (a RLS). Gravar com o `user_id` de outro dá o mesmo 412 com ou sem a opção dele (M8): nenhum oráculo da opção alheia. O `rls.db.test.ts` passou a esperar o 412 nesse caso, e a conta apagada também leva 412 ao gravar análise (a linha da opção foi pelo *cascade*).
- **Repetir é seguro e não mexe na data:** o `enable` com a opção já ligada não regrava a linha (o `updated_at` continua o do consentimento), e o `disable` idem; o `disable` de quem nunca ligou grava a recusa (`false`) e não apaga nada de ninguém. O `enable` de uma conta já apagada (com o access que ainda vale) esbarra na FK: 409 `23503`.

**Provas (`test:db`, escritos antes da migration e vermelhos pelo motivo certo: a tabela e as funções inexistentes):**
- **`consent.db.test.ts` (26 casos):** o catálogo (as colunas e o padrão `false`, a RLS forçada, a PK e o *cascade*, as funções e a ACL, o 42501 de `anon` e `service_role`, o 28000 sem JWT, o gatilho do relógio e a ordem das conferências no texto do gatilho); a condição 16 (sem linha ou com `false`, o insert direto dá 412 `PT412` e nada grava; como `postgres` também); as condições 17 e 18 (ligar e desligar com a resposta só depois do `delete`, o outro dono intacto, a repetição segura, nenhum parâmetro escolhe o alvo, `insert`/`update`/`delete` direto na `user_settings` com 42501, `anon` 401 e o `GET` 405); e a condição 19 com o lock de verdade (uma sessão do psql segura o lock do dono: sem a opção, a recusa sai na hora; com a opção, a gravação espera; a opção desligada enquanto a gravação esperava dá 412; o desligar espera a gravação em voo e a apaga).
- **Os vizinhos:** o `analyses.db`, o `export.db`, o `account.db` e o `rls.db` ligam a opção pela própria função antes de gravar; a condição 22 (o *cascade* leva a `user_settings`) no `account.db` e no `rls.db`; o catálogo de RLS, privilégios e policies com a tabela nova.
- **Na estação:** `test:db` **228 de 228**, duas rodadas seguidas no mesmo banco (e 227 de 228 depois de um `db reset`: só o caso conhecido do md5 da migration do hook com CRLF, cuidado 38), cobertura 100% (o apoio novo `consent-sql.ts` e o `psqlInBackground` do `local-stack.ts`). Mutação `mut_consent_db.py` **D6- 28/28** (o D6-18, sem o gatilho do `updated_at` da opção, sobreviveu à 1ª rodada: o teste novo envelhece a data com o gatilho desligado só naquela transação e prova que o desligar a renova; rodado de novo e morto) (cada mutante derruba a `user_settings` antes de reaplicar a migration: o `create table if not exists` não refaria a definição num banco já migrado), com o `tree_check.py` antes e depois. A prova que vale é o job `db` do PR do 15º ciclo.

### 7.5 Sessão 35 (2026-11-28): a fatia 6b (o contrato, as rotas da conta, o gravador e a ligação), commit `c72ed51`
- **Contrato (`@trampo/contracts/account`):** `AccountSettingsSchema` (`{ analysisHistory: boolean }`), `AnalysisHistoryRequestSchema` (`{ enabled: boolean }`) e `AnalysisHistoryResultSchema` (`ligado`, `desligado`), todos estritos; `ACCOUNT_ROUTES.settings` e `.analysisHistory`; `ACCOUNT_ANALYSIS_HISTORY_BODY_MAX_BYTES` = 64. A §4 do [contratos-zod](../contratos-zod.md) regerada (10 de 10 idênticos) e a linha da §9.
- **Cliente do PostgREST:** a `user_settings` entra nas tabelas legíveis (nunca nas graváveis); as duas funções na lista fechada `POSTGREST_FUNCTIONS`; o insert com **412 vira `sem_consentimento`** (`insertNoConsentStatus`, o M7), também na linha de outro dono (o M8).
- **O gravador (D6.4):** a porta `AnalysisLog` ganhou `consent(subject, signal)` (`ligado`, `desligado`, `indisponivel`; lista congelada `ANALYSIS_CONSENT_STATES`). O `SupabaseAnalysisLog` lê só a coluna `analysis_history` com o filtro pelo dono e o mesmo token (no máximo uma linha, estrita): sem linha ou `false` é `desligado`; qualquer desvio é `indisponivel`. O `AnalysisRecorder` lê primeiro, **no mesmo prazo de 2.000 ms**: só `ligado` tenta o insert; `desligado` é o `outcome` **`sem_consentimento`**; a leitura que falha, trava ou devolve lixo não grava (`indisponivel`). A rota de análise não escreve linha de log no `sem_consentimento` (o caso normal).
- **A conta (D6.5):** o `AccountStore` ganhou `settings` (sem linha = desligada; a falha nunca vira "desligada") e `setAnalysisHistory` (só o booleano exato escolhe a função, porque desligar apaga; só a palavra do pedido confirma); o `AccountService` com 2.000 ms em cada um e a revalidação; `GET /v1/account/settings` (200 só com a opção revalidada pelo serializador; 503 `conta_opcoes_indisponivel`) e `PUT /v1/account/analysis-history` (`bodyLimit` de 64 bytes, o schema estrito, **204 só com a palavra do pedido**, conferida de novo na rota; 503 `historico_opcao_indisponivel`, que não prova que nada mudou), as duas na classe `conta` (3 por minuto), `no-store`, sem cota diária e fora do `EXTENSION_ROUTES` (a extensão leva 403, também no preflight e no caminho com `%61`).
- **A ligação no `composeApp`:** o `AnalysisRecorder` com o `SupabaseAnalysisLog` num cliente de usuário próprio, no prazo padrão de 900 ms por chamada. O teste que prendia "sem gravador" passou a prender "com o gravador e sem a opção, nada vai a `analyses`" (e, com a opção ligada, a linha mínima chega com o dono do token). **O deploy da API com o gravador só depois da migration do consentimento no projeto real** (HITL novo): sem a tabela, a leitura dá 404 e o gravador não grava.
- **O PostgREST simulado** passou a imitar o real: a `user_settings` com a RLS, as duas funções (só o corpo `{}`) e o 412 `PT412` no insert sem a opção, antes da RLS.
- **Provas:** testes antes do código (vermelhos pelo motivo certo); API com **4.289 testes** e 100% nas 4 métricas; o boot com as peças reais (ligar, analisar e gravar, desligar e apagar só as do dono; a 4ª chamada da conta no minuto dá 429); `test:db` **231** (o `consent.db.test.ts` ganhou o adapter da API contra o PostgREST real: o 412 vira `sem_consentimento`, a leitura, ligar e desligar pelo store, e a opção de outro dono invisível). Mutação `mut_consent_api.py` **C6- 27/27**. O "cliente próprio" do prompt virou o C6-03 ("a ligação sem o gravador"): um cliente compartilhado com a mesma configuração não tem diferença observável (equivalente). Condições 16, 18, 20 e 21 com teste do lado da API.
- **Limite observado (para o portal):** a leitura da opção conta na classe `conta` (3 por minuto). Ver a página, mudar a opção e voltar à página são 3 chamadas; uma exportação no mesmo minuto leva a leitura seguinte ao 429, e a página mostra a opção como "não lida" (nunca como desligada).

### 7.6 Sessão 35 (2026-11-28): a fatia 6c (o portal), commit `cf5f388`
- **A página `/conta/dados`** (Server Component, sem JS próprio) lê a opção pela API (`GET /v1/account/settings`, a leitura do modo `leitura`, sem renovar) e mostra o estado, o que é guardado (a data, a nota, o veredito e o caminho por 90 dias; nunca o texto da vaga) e **um formulário só**: "Guardar o meu histórico por 90 dias" com a opção desligada; com ela ligada, **o aviso de que desligar apaga todo o histórico aparece antes** do botão "Desligar e apagar o histórico". A opção que não deu para ler mostra "não lida" e **nenhum formulário** (nunca aparece como desligada; o 401 da leitura também é "não lida", como nos critérios).
- **A rota `POST /conta/dados/historico`** (fora do segmento da página, cuidado 37): `Origin` exato e `Sec-Fetch-Site` `same-origin` antes de tudo; o formulário com **exatamente um campo** (`historico` = `ligar` ou `desligar`), até 256 bytes; um `PUT` na API. **"Histórico desligado e apagado" só com o 204** (condição 21); o 429 e o que não chegou à API dizem que nada mudou; 5xx, prazo e resposta cortada dizem **"não confirmado"** (desligar pode ter apagado); o 401 da API passa pela renovação forçada. `GET` dá 405.
- **O cliente da API do portal:** `readSettings` (só o `AccountSettingsSchema`; a falha nunca é "desligada") e `setAnalysisHistory` (só o booleano exato sai; a classificação pelo `code` do corpo, como na exclusão).
- **Provas:** unidade antes do código (61 vermelhos pelo motivo certo), com o núcleo em `src/server` a 100%; a integração com o `next start` (escrita depois do código: a página com os dois estados e o "não lida", a rota com 405, 403 de CSRF, o ligar e o desligar com as listas sumindo, o 503 e o 429); **E2E no Edge 3 × 33/33** com os botões reais (o aviso visível antes do botão, conferido pela ordem no DOM). Mutação `mut_portal06.py` **U- 14/14, I- 3/3 e Q- 3/3** (o I-02 sobreviveu à 1ª rodada: a integração ganhou a conferência do destino do formulário da opção ligada).
- **O limite da classe `conta`** (§7.5): a leitura da página conta. Ver a página, mudar a opção e voltar a ela são 3 chamadas; uma 4ª no mesmo minuto mostra a opção como "não lida".
- **A F1-API-06 fecha no código** com a fatia 6; o projeto real é o *HITL-QUEUE §HITL-050* (runbook *consentimento-historico*), antes de qualquer deploy da API com o gravador.

### 7.8 Sessão 38 (2026-11-29): o botão na extensão (F1-EXT-10)
- O "Concordo / Discordo" do Side Panel chama a rota do D4 pelo `api-client` da extensão, com o caminho só pelo `analysisFeedbackPath` e o Bearer da sessão; o Service Worker só avalia o relatório que entregou àquela porta. O desenho e as provas estão no [ADR-025-side-panel-ui](ADR-025-side-panel-ui.md) §6.7. **A API não mudou:** nem a rota, nem o CORS, nem a classe `feedback`.
- O 404 `PROIBIDO` (a análise não guardada, o caso normal com a opção desligada) vira no painel "Esta análise não foi guardada", com o convite para ligar a opção do histórico no portal, em texto e sem link. O oráculo continua fechado: o painel não distingue a análise inexistente da de outro dono.

### 7.9 Sessão 38 (2026-11-29): o histórico no portal, desenho antes do código (a rota da API nesta sessão; a página depois)

`[ARCHITECT]` + `[APPSEC]`. Base: o D5 e o §7.3 (o cursor cru da exportação), o §7.2 D6 (a opção), o [ADR-014-rate-limit-and-quota](ADR-014-rate-limit-and-quota.md) D4 (as classes), o [ADR-027-portal-login](ADR-027-portal-login.md) e o [ADR-028-portal-criteria](ADR-028-portal-criteria.md) (a página sem JS próprio e o cliente do portal), e o T38 do [threat-model](../threat-model.md).

- **D9.1 Contrato (`packages/contracts`):** `ACCOUNT_ROUTES.analyses = '/v1/account/analyses'` (GET); `ACCOUNT_ANALYSES_PAGE_ROWS = 20` em `limits.ts` (o teto do prompt é 50; 20 cabe numa tela e deixa a resposta abaixo de 8 KiB); `AccountAnalysesCursorSchema`, o cursor **opaco** (`^[A-Za-z0-9_-]{1,160}$`); `AccountAnalysesQuerySchema` (`z.strictObject`, só o `cursor` opcional: outra chave na query dá 400); `AccountAnalysesPageSchema` (`schemaVersion` 1, `analysisHistory`, `analyses` com até 20 itens e `nextCursor` nulo ou opaco). Cada item é o registro mínimo da exportação (o id, a data, o caminho, o veredito e a nota) e a avaliação já dada (`{ agreement, reason }` ou nulo). **Nunca** o texto, o título, a empresa nem o `requestId`.
- **D9.2 O cursor (decisão pelo T38): o par validado, sem assinatura.** O cursor é o `base64url` do JSON `[chave crua, id]`, com a chave crua do Postgres (o `created_at` em microssegundos, com fuso, como o §7.3) e o UUID da última linha da página. A API decodifica e confere a forma exata (`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}:\d{2}$` e UUID) **antes de qualquer leitura**; fora dela, 400 `PAYLOAD_INVALIDO`. **Por que não assinar:** toda leitura filtra pelo dono do JWT (e a RLS é a segunda barreira), então o cursor só posiciona a janela dentro das linhas do próprio usuário. Um cursor forjado, com o id ou a data de outra pessoa, não revela nada além das linhas do próprio dono (a comparação é de ordem, nunca de existência): não há oráculo. Assinar pediria um anel de chave novo (mais um segredo no Cloud Run) sem proteger nada a mais.
- **D9.3 A leitura (`AccountService.analyses`, 5 s pelo `withDeadline`):** (1) o cursor decodificado, ou 400; (2) a opção do histórico (a mesma leitura do `settings`); desligada, a resposta é a lista vazia com `analysisHistory: false` e `nextCursor: null`, **sem** ler as análises (a opção desligada apagou tudo); (3) a página: `select` das colunas da exportação com `user_id=eq.<sub>`, `order=created_at.desc,id.desc`, `limit=21` e, com cursor, o mesmo `or` de borda exata do §7.3; a 21ª linha só diz que há próxima página, e o `nextCursor` sai da 20ª, com o valor cru; (4) as avaliações só dos ids da página (`analysis_id=in.(…)`, com o filtro pelo dono). Qualquer leitura que falha ou sai da forma: 503, nunca uma lista pela metade.
- **D9.4 A rota:** `GET /v1/account/analyses`, com a classe de limite nova **`historico`: 10 por minuto por usuário e 30 por IP** (a `conta`, de 3, é estrita demais para paginar; presa no `limit-policy.test.ts`), o `querystring` estrito, a resposta validada na saída e `no-store`. Fora do `EXTENSION_ROUTES`: a origem da extensão leva 403 na borda. Log só no 503 (`conta_historico_indisponivel`, sem campo).
- **D9.5 A página (`/conta/analises`, sessão seguinte):** Server Component sem JS próprio; a "próxima página" por link com o cursor opaco, conferido pelo `AccountAnalysesCursorSchema` no portal antes da chamada; a avaliação pelo portal servidor a servidor (o mesmo `POST` da extensão, sem `Origin`), com o formulário protegido como o logout (`Origin` exato e `Sec-Fetch-Site`); a opção desligada mostra só o convite para ligá-la.

**`[APPSEC]` (sem veto; condições H1 a H10):** (H1) o dono só do principal, com o filtro `user_id` e a RLS; (H2) o cursor estrito, decodificado e conferido antes de qualquer leitura, e o 400 sem tocar no banco; (H3) o `or` só com valores conferidos (a forma da data não tem aspas, vírgula nem parênteses); (H4) no máximo 20 itens, e o `nextCursor` só da 20ª linha, com o valor cru (empates de microssegundo na borda); (H5) a resposta estrita, sem texto, título, empresa nem `requestId`; (H6) a opção desligada dá a lista vazia, sem ler as análises; (H7) qualquer falha dá 503, nunca parcial; (H8) a classe `historico` com os números presos, e a extensão fora; (H9) as avaliações só dos ids da página e do dono; (H10) nada do id, do cursor ou do token no log (SR-12). Provas: unidade do contrato e do cursor, o serviço com o PostgREST simulado (datas em microssegundos e empates na borda, o cursor adulterado, a página cheia e a de 21), a rota por socket real e a mutação `mut_hist.py` (H-).

#### Implementação da rota (sessão 38, 2026-11-29)
- **Contrato:** `ACCOUNT_ROUTES.analyses`, `ACCOUNT_ANALYSES_PAGE_ROWS = 20`, `AccountAnalysesCursorSchema`, `AccountAnalysesQuerySchema`, `AccountAnalysisItemSchema` e `AccountAnalysesPageSchema`, com dois `refine` (a opção desligada só com a lista vazia; a próxima página só com a página cheia). Contratos com 740 testes e 100%.
- **API:** `application/account/analyses-cursor.ts` (o codec, com a forma exata e só a codificação canônica), `AccountService.analyses` (5 s; o cursor antes de qualquer leitura; a opção pela mesma leitura do `settings`; a página de 21), o `analysesPage` do store (o `select` e o `or` cru da exportação; as avaliações por `in.(…)` com o dono), a rota na classe nova `historico` (10/30) e o aviso `conta_historico_indisponivel`. A guarda dos limites ganhou a classe na lista fechada (sem ela, a rota dava 503 por falha fechada). O PostgREST simulado aprendeu o filtro `in.(…)` (outra forma dá 400, como o real).
- **Ajustes da implementação:** a página sai montada das linhas já revalidadas, sem um `safeParse` final que nunca falharia (o serializador da rota confere de novo na saída); o `nextCursor` vem da 20ª linha por índice, sem o ramo impossível.
- **Provas:** API com **4.509 testes**, 100% nas 4 métricas; lint e typecheck limpos. Os empates de microssegundo na fronteira provados pelo serviço real contra o PostgREST simulado (45 análises em grupos de 4 do mesmo instante: 3 páginas, sem repetição nem buraco, na ordem do banco). Mutação `mut_hist.py` **22/23 mortos**; o H-21 (o aviso com o cursor) é **equivalente**: a lista fechada do log (ADR-010) descarta o campo, e o teste do 503 com cursor prova que ele não chega à linha. O H-20 é o falso positivo conhecido do `anchors_check` (o texto da classe `conta` existe nas outras rotas).
- **Falta (sessão seguinte):** a página `/conta/analises` no portal (D9.5) e o caso do `test:db` da página contra o PostgREST real (a ordem, o `in.(…)` e a RLS), que só se prova no job `db` do PR.
