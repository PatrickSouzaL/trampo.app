---
tipo: adr
id: ADR-010
titulo: "Logger com lista fechada imposta na escrita final (streamWrite), mensagens por catálogo, serializers que só escolhem campos, e porta de Telemetry com eventos de enums e catálogo de métricas"
status: aceito
aprovacao: "Decisão técnica interna ([ARCHITECT] + [APPSEC]), dentro do ADR-001 §5.9 e do threat-model T23 aprovados no HITL-001. Não muda contrato público."
data: 2026-10-19
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)"]
escopo: "F1-OBS-01 (apps/api/src/presentation/logging, apps/api/src/application/ports/telemetry.ts, apps/api/src/application/telemetry, apps/api/src/infrastructure/telemetry)"
substitui: null
relacionados: ["[ADR-001-hybrid-engine-and-monorepo](ADR-001-hybrid-engine-and-monorepo.md)", "[ADR-007-api-edge](ADR-007-api-edge.md)", "[ADR-009-llm-provider-router](ADR-009-llm-provider-router.md)", "[threat-model](../threat-model.md)", "*BACKLOG*"]
---

# ADR-010: logger com lista fechada e porta de Telemetry

## 1. Contexto

O **SR-12** exige que o log nunca contenha texto de vaga, critérios, token ou IP em claro (T23). O ADR-001 §5.9 pede telemetria por **lista fechada**. A F1-API-00 já tirou IP, query, hostname e pid com serializers mínimos. A leitura do Fastify 5.12.7 e do pino 10.4.0 nesta tarefa mostrou que **isso não basta**:

1. **O `msg` é texto livre e vaza.** O Fastify grava:
   - `Route ${method}:${url} not found`, com a URL **e a query**, no 404 padrão;
   - `Reply was already sent ... "${request.raw.url}"`;
   - `error?.message` no tratador de erro padrão.
   
   O pino usa `err.message` como `msg` quando o primeiro argumento é um `Error`, ou quando o objeto tem `err` e não há mensagem. Uma mensagem de erro pode carregar qualquer coisa, inclusive o `input` do zod.
2. **Serializers são sobrescrevíveis.** `logSerializers` de rota e `log.child({}, { serializers, formatters })` trocam a projeção por outra, sem passar pela revisão da borda.
3. **O `redact` do pino é uma denylist por caminho.** Ele só esconde o que alguém lembrou de listar.

## 2. Decisões

### D1. A lista fechada é imposta na **escrita final** (`hooks.streamWrite`)
- O pino chama `hooks.streamWrite(linha)` com a linha JSON pronta, imediatamente antes de escrever no destino. O hook é **da raiz**: um `child()` herda e não consegue trocar. Opções de `child`, serializers de rota e formatters não alcançam esse ponto.
- `enforceLogAllowlist(linha)` faz `JSON.parse` e **reconstrói** o registro só com as chaves e formas da tabela abaixo, depois re-serializa:
  - chave fora da lista é descartada;
  - valor com forma errada é descartado;
  - linha que não é um objeto JSON vira um registro fixo `{"level":50,"msg":"linha_de_log_descartada"}`.
- Não há caminho de configuração que desligue isso. `BuildAppOptions.logger` aceita só `false` ou `{ level, stream }`. As opções brutas do pino deixam de ser aceitas, porque eram uma porta para fugir da política.

| Chave | Forma aceita | Origem |
|---|---|---|
| `level` | 10, 20, 30, 40, 50 ou 60 | pino |
| `time` | inteiro ≥ 0 (epoch ms) | pino |
| `msg` | **catálogo** (D2) | log |
| `reqId` | UUID v4 minúsculo (gerado pelo servidor, ADR-007) | binding do Fastify |
| `req` | `{ id?: UUID, method: GET\|HEAD\|POST\|PUT\|PATCH\|DELETE\|OPTIONS\|OUTRO, route: rota registrada \| "rota_desconhecida" }` | serializer |
| `res` | `{ statusCode?: inteiro 100–599 }` | serializer |
| `err` | `{ type: tipo do catálogo \| "outro", code?: /^(FST_ERR\|ERR)_[A-Z0-9_]{1,60}$/, statusCode?: 100–599 }` | serializer |
| `responseTime` | número que, arredondado para ms, é inteiro seguro ≥ 0 | Fastify |
| `signal` | `SIGINT` \| `SIGTERM` | `main.ts` |
| `suprimidas` | inteiro seguro ≥ 0 | linhas amostradas do BFF ([ADR-004-extension-auth](ADR-004-extension-auth.md) D8 item 7; emenda do 07g, D2) |

- **`route` só passa se for uma rota registrada.** Um hook `onRoute` alimenta um `Set` fechado com o padrão da rota (ex.: `/health`), e o valor nunca sai da URL da requisição. Assim, nem a rota vira canal de dado.
- **Tipos de erro do catálogo:** `Error`, `TypeError`, `RangeError`, `SyntaxError`, `FastifyError`, `ZodError`, `AbortError`, `RouterConfigError`, `ProviderChainConfigError`, `DependencyContractError`. Qualquer outro nome vira `outro`.

### D2. Mensagens por catálogo (enum), nunca texto livre
- O código da aplicação escreve só valores do catálogo: `erro_interno` e `encerrando`.
- As mensagens conhecidas do Fastify são traduzidas para o catálogo:
  - `incoming request` → `requisicao_recebida`;
  - `request completed` → `requisicao_concluida`;
  - `request errored` → `requisicao_com_erro`;
  - `stream closed prematurely` → `fluxo_encerrado_antes`;
  - `Server listening at …` → `servidor_ouvindo` (o endereço de bind também sai).
- Qualquer outra mensagem vira `mensagem_fora_do_catalogo`, inclusive a do 404 padrão com a query, `err.message` e argumentos de interpolação.
- **Emenda do [ADR-017-analyze-job-and-stream](ADR-017-analyze-job-and-stream.md) D5 e D6 (2026-10-22, F1-API-04 parte 2):** entraram no catálogo:
  - `cache_corrompido` (warn), quando a leitura do `JobFactsCache` volta `corrompido`;
  - `criterios_indisponiveis` (warn), quando o banco de critérios está fora do ar (503);
  - `SseEventContractError` na lista de tipos de erro, para um evento do stream fora do contrato.

  Nenhuma delas carrega campo além dos da tabela do D1.
- **Emenda do [ADR-021-criteria-routes](ADR-021-criteria-routes.md) D9 (2026-10-24, F1-API-05 commit 5):** entrou no catálogo `criterios_gravacao_indisponivel` (warn, sem campos), no `PUT /v1/criteria` que vira 503. O `GET /v1/criteria` que vira 503 reusa o `criterios_indisponiveis`. Nenhum evento novo de telemetria. Provado com canários das notas, cidades, tecnologias, pretensão e token nos caminhos 200, 204, 400, 413, 429 e 503 ([ADR-021-criteria-routes](ADR-021-criteria-routes.md) §5.5).
- **Emenda do [ADR-004-extension-auth](ADR-004-extension-auth.md) D8 item 7 (F1-API-07 07g, 2026-11-07, `b516fd0`):** entraram no catálogo as 10 mensagens do BFF: `auth_troca_recusada`, `auth_renovacao_recusada`, `auth_envelope_invalido`, `auth_sessao_idade_maxima`, `auth_sessao_inativa`, `auth_provedor_indisponivel`, `auth_chaves_indisponiveis`, `auth_token_fora_da_politica`, `auth_renovacao_perdida` e `auth_limite_local`.
  - Todas são `warn` e **amostradas**: no máximo 1 linha por motivo a cada 60 s, por instância. A linha seguinte leva a chave nova `suprimidas` (tabela do D1), com quantas foram caladas no intervalo.
  - Nenhum outro campo. Código, verifier, `state`, tokens, envelope, `provider_token`, `sub`, e-mail e IP nunca aparecem (SR-12, provado nos caminhos 200, 401, 429 e 503).
  - As métricas `auth_*_total` do mesmo item ficam para o 07i: a porta `Telemetry` (D5) ainda não tem evento de autenticação.
  - **Emenda do 07i (F1-API-07, 2026-11-11, `53ba9c1`):** a união fechada do D5 passou a ser `llm_extraction | analysis | auth`. O evento `auth` é um `strictObject` com `kind`, `operation` (`troca`, `renovacao`, `logout`) e `result` (`ok`, `recusado`, `indisponivel`, `limitado`): sem motivo, token, envelope, código, `sub`, sessão, origem, IP ou `reqId`. O catálogo do D6 ganhou três contadores, `auth_troca_total`, `auth_renovacao_total` e `auth_logout_total`, todos só com o rótulo `resultado`. O motivo continua nas linhas amostradas do D2; a métrica é o volume.

### D3. Serializers só **escolhem** campos; quem valida é o D1
- `req` escolhe `id`, `method` e `routeOptions.url`. `res` escolhe `statusCode`. `err` escolhe `name` (só se for `Error`), `code` e `statusCode`.
- Eles substituem os serializers padrão do Fastify. O padrão grava `url` com query, `host`, `remoteAddress` e `remotePort`, e o do pino grava `message` e `stack`.
- Cabeçalhos **nunca** são escolhidos. A lista de cabeçalhos permitidos é **vazia**, o que cobre `Authorization`, `Cookie` e qualquer outro.
- Divisão de responsabilidades sem código redundante: sem o serializer, os dados certos não chegam; sem o D1, a forma não é garantida. A mutação de cada um derruba testes diferentes.

### D4. Rejeitado: `redact` do pino
- É uma denylist por caminho, e o SR-12 pede allowlist. Com D1 e D3, um `redact` para `req.headers.authorization` nunca dispararia: seria código morto, um mutante equivalente. A política do projeto é remover esse tipo de código (ADR-009 §4).
- A *redaction* exigida pelo T23.5 é feita **por construção**: tudo o que não está na tabela do D1 é removido.

### D5. Porta `Telemetry` em `application` (eventos com enums, sem texto livre)
```ts
interface Telemetry { record(event: TelemetryEvent): void }   // nunca lança; adapter absorve falhas
type TelemetryEvent = LlmExtractionEvent;                      // união fechada, cresce por ADR
interface LlmExtractionEvent {
  kind: "llm_extraction";
  platform: Platform;                                  // @trampo/contracts
  outcome: "ok" | ExtractionFailureReason;             // ADR-009 D3
  provider: LlmProviderId | null;                      // quem respondeu ok; null na falha
  latencyMs: number;                                   // inteiro, [0, 120_000]
  llmCalls: 0 | 1 | 2;                                 // derivado da trilha (called = true)
  inputTokens: number; outputTokens: number;           // inteiros ≥ 0; 0 na falha
  steps: { provider; outcome; called; guardRejection? }[];  // = RouterTrailEntry, até 6
}
```
- `TelemetryEventSchema` (Zod **estrito**) é a definição. O tipo é `z.infer` e uma asserção de tipo trava a igualdade com `ExtractionFailureReason`, `LlmOutputRejection` e `RouterTrailEntry`.
- `llmExtractionEvent(outcome, { platform, latencyMs })` é uma função pura que monta o evento a partir do `ExtractionOutcome` do router. Ela só copia enums e números: não tem caminho para `facts`, `sanitization` ou `model`.
  - O `model` fica de fora por dois motivos: é texto de configuração, e a cardinalidade dele é ilimitada se a configuração mudar. O provedor basta até o S-1.
- **Sem dado de perfil e sem id de usuário.** O id pseudonimizado do ADR-001 §5.9 entra só com o HMAC com *pepper* do T23.7, que chega na F1-API-02/03 (SR-17). Mesmo assim, ele nunca será rótulo de métrica: rótulo só pode ter cardinalidade fechada.

> [!note] Emenda do [ADR-022-groq-adapter](ADR-022-groq-adapter.md) D10 (2026-10-26, desenho)
> O `LlmExtractionEvent` ganha `guardNormalizations` com três inteiros do `sanitization`: `offEnumItemsRemoved`, `absentValuesNormalized` (`g3`) e `stackOverlapsResolved` (`g4`). Eles valem 0 na falha. Só esses três números passam, e a métrica nova é `llm_guard_normalization_total{provider, kind}`. Entra no commit 6 da partição do ADR-022.
> **Implementado em 2026-10-27** (commit `797c04b`, local): os três contadores são saturados em 8.192 (`TELEMETRY_GUARD_NORMALIZATION_MAX`), e valor fora da forma vira 0. A métrica só sai quando o contador é > 0 e há provedor que respondeu. Uma propriedade com canários no `sanitization` prova que nenhum texto passa.

### D6. O que é métrica e o que é log
- **Log** (pino, D1): um registro por evento operacional de requisição (recebida, concluída, erro, encerramento). Serve para depurar uma requisição pelo `reqId`. **Não** recebe eventos de telemetria.
- **Métrica** (porta `Telemetry`): agregados com rótulos de enum, sem `reqId`. `telemetryMetricSamples(event)` é pura e define o catálogo:

| Métrica | Tipo | Rótulos | Valor |
|---|---|---|---|
| `llm_extraction_total` | contador | `platform`, `outcome`, `provider` (ou `nenhum`) | 1 |
| `llm_extraction_latency_ms` | histograma | `outcome` | `latencyMs`; limites 250, 500, 1.000, 2.000, 4.000, 8.000, 12.000 e +Inf |
| `llm_calls_per_analysis` | histograma | — | `llmCalls`; limites 0, 1, 2 |
| `llm_provider_step_total` | contador | `provider`, `outcome`, `called` (`sim`/`nao`) | 1 por passo |
| `llm_guard_rejection_total` | contador | `provider`, `rejection` | 1 por passo com rejeição |
| `llm_tokens_total` | contador | `provider`, `direction` (`input`/`output`) | tokens (só no ok) |
| `analysis_total` | contador | `platform`, `mode`, `rule`, `decision_path` | 1 por análise |
| `analysis_duration_ms` | histograma | `decision_path` | `durationMs`; limites 50, 250, 1.000, 2.000, 4.000, 8.000, 12.000 e +Inf |
| `analysis_cache_total` | contador | `cache` (`nao_consultado`, `hit` ou o motivo do *miss*) | 1 |
| `analysis_injection_level_total` | contador | `level` | 1 |
| `analysis_accept_eligible_total` | contador | `eligible` (`sim`/`nao`) | 1 |
| `analysis_warning_total` | contador | `warning` | 1 por aviso |

- **Emenda do [ADR-017-analyze-job-and-stream](ADR-017-analyze-job-and-stream.md) D5 (2026-10-22, F1-API-04 parte 1):** a união fechada passou a ser `llm_extraction | analysis` (discriminada por `kind`), e as seis métricas `analysis_*` acima entraram no catálogo. Nenhuma tem nota, veredito ou dimensão, porque elas derivam do perfil.

- A taxa de falha de extração por plataforma é `llm_extraction_total{outcome≠ok} / llm_extraction_total`, por `platform`. O custo vem de `llm_tokens_total` vezes a tabela de preço. A tabela fica fora do código até a Fase 2, porque o free tier não cobra.
- **Adapter:** só `InMemoryTelemetry` em `infrastructure/telemetry`, com contadores e histogramas e uma contagem de eventos descartados. Ele valida cada evento com o schema estrito: evento inválido é descartado e contado, e nunca lança. O **exportador externo** (OTLP ou outro) depende da hospedagem e fica para o S-5.

## 3. Consequências
- **Positivas:**
  - nenhuma configuração, rota ou plugin consegue gravar um campo fora da tabela;
  - o vazamento por `msg` do Fastify (URL com query, `err.message`) foi fechado;
  - métricas com cardinalidade fechada e conhecida.
- **Negativas:**
  - um `JSON.parse` e um `JSON.stringify` por linha de log (algumas linhas por requisição);
  - mensagens novas do Fastify aparecem como `mensagem_fora_do_catalogo` até entrarem no catálogo por ADR;
  - um campo novo no log exige mudar a tabela do D1, de propósito.
- **Revisar no S-5:** o destino do log (stdout da hospedagem) e o exportador de métricas.

## 4. Verificação
Em `apps/api/test/log-policy.test.ts`, `apps/api/test/log-sr12.test.ts`, `apps/api/test/application/telemetry.test.ts` e `apps/api/test/infrastructure/in-memory-telemetry.test.ts`:
- **SR-12 por canário:** uma requisição real ao `buildApp`, com log capturado pelo `stream`, carrega canários em:
  - corpo (texto de vaga e critérios);
  - query;
  - `Authorization`, `Cookie` e um cabeçalho qualquer;
  - `X-Forwarded-For` e `User-Agent`.
  
  Ela passa por 200, 404 padrão, 4xx, 500 e um *child logger* malicioso com serializers e formatters próprios. Nenhum canário aparece em nenhuma linha, e o IP do cliente (`127.0.0.1` do inject) também não.
- **Propriedade no fast-check:** para qualquer string, e para qualquer JSON com chaves arbitrárias e com as chaves da lista com valores arbitrários, a saída de `enforceLogAllowlist`:
  - é um objeto JSON;
  - só tem chaves da tabela, nos níveis 1 e 2;
  - tem cada valor na forma da tabela;
  - nunca contém o canário plantado.
- **Telemetria:** o evento derivado de qualquer `ExtractionOutcome` passa no schema estrito e não contém o texto do `facts`. O catálogo de métricas é fixado por teste contra este ADR. O adapter descarta e conta evento inválido, inclusive com chave extra.
- Cobertura de 100% e mutação manual.

**Resultado (2026-10-19):**
- **Testes:** 57 novos (API com 461). Propriedades com 1.000 execuções cada.
- **A propriedade achou um defeito real**, corrigido antes do commit: `responseTime` igual a 2^53 arredondava para um inteiro inseguro. A forma passou a ser "inteiro seguro ≥ 0 depois de arredondar".
- **Cobertura:** 100% (324/324 ramos). Entram agora `presentation/logging` e `infrastructure/telemetry`.
- **Mutação:** 69/69 mortos. A remoção do `streamWrite` sozinha derruba 4 testes do SR-12 de ponta a ponta.
- **Código equivalente removido:** o `base: null` da F1-API-00, porque hostname e pid já caem na allowlist.
- **Smoke:** o JS compilado grava só `servidor_ouvindo`, `requisicao_recebida` e `requisicao_concluida`, sem a query nem o token da requisição.

## Emendas da sessão 33 (2026-11-16), só o desenho
- **F1-API-06 ([ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) D7):** os eventos `analysis_record` (`outcome`) e `analysis_feedback` (`agreement`), com as métricas `analysis_record_total` e `analysis_feedback_total`, e as mensagens `analise_gravacao_falhou` e `feedback_gravacao_indisponivel`, sem campo. Entram com as fatias 3 e 4.
- **S-5 ([ADR-030-hosting](ADR-030-hosting.md) D6):** o exportador da Fase 1 é uma linha de log `telemetria_resumo` a cada 15 minutos, com os contadores do catálogo do D6 e nenhum rótulo com identificador (*BACKLOG §F1-OBS-03*).

### Emenda da sessão 34 (2026-11-27): os eventos e as mensagens da F1-API-06 ([ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) D7)
- **Eventos novos na união fechada `TelemetryEventSchema`:** `analysis_record` (só o `outcome`: `gravada`, `recusada`, `limite`, `indisponivel`) e `analysis_feedback` (só o `agreement`). Nenhum id, nota, veredito, motivo ou dono: o schema estrito os recusa (testes com cada campo).
- **Métricas novas no `METRIC_CATALOG`:** `analysis_record_total{outcome}` e `analysis_feedback_total{agreement}`, com o `telemetryMetricSamples` exaustivo pelo `switch`.
- **Mensagens novas no `LOG_MESSAGES`:** `analise_gravacao_falhou` (warn, sem campo; a gravação que não deu `gravada`) e `feedback_gravacao_indisponivel` (warn, sem campo; o 503 da avaliação).
- Commits `d7d030d` e `bdf11da`. **Mutante equivalente registrado (R-10 do `mut_account_api.py`, rodado de novo na sessão 34):** pôr o `sub` no objeto da linha `conta_excluida` não muda a linha escrita, porque a lista fechada do `streamWrite` (D1) tira a chave; o `log-sr12.test.ts` prova a barreira.

### Emenda da sessão 35 (2026-11-28): o consentimento do histórico ([ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) §7.2 D6.4 e §7.5)
- O evento `analysis_record` ganhou o `outcome` **`sem_consentimento`** (a opção do histórico desligada: a leitura antes do insert, ou o 412 do gatilho). A métrica `analysis_record_total{outcome}` passa a ter 5 rótulos (`gravada`, `recusada`, `limite`, `sem_consentimento`, `indisponivel`), da mesma lista congelada `ANALYSIS_LOG_OUTCOMES`. Nenhum id, nota, veredito ou dono.
- **Sem linha de log** no `sem_consentimento`: é o caso normal de quem não ligou a opção (o `analise_gravacao_falhou` continua só para recusa, teto e indisponível).
- Duas mensagens novas no catálogo fechado, `warn` e sem campo: `conta_opcoes_indisponivel` (a leitura da opção não confirmou) e `historico_opcao_indisponivel` (ligar ou desligar não confirmou). Nenhum sucesso da opção vai ao log.

## Emenda da sessão 36 (2026-11-28): D6, o resumo de telemetria no fim do pedido (F1-OBS-03, [ADR-030-hosting](ADR-030-hosting.md) §8.2 D6)
- **O exportador da Fase 1 é uma linha de log:** `telemetria_resumo` (mensagem nova do catálogo, `info`), escrita no `onResponse` quando passaram **15 minutos** (pelo relógio injetado) desde a última linha ou desde o boot. **Nenhum timer**: no Cloud Run a CPU só existe durante o pedido (F14). Uma instância que morre antes perde só o intervalo corrente; a fonte que falha não toca o pedido, e o pedido seguinte tenta de novo.
- **O conteúdo:** o campo novo `resumo` da lista fechada (D1), com os **contadores** da `InMemoryTelemetry` (`counterSummary`; nenhum histograma), acumulados desde o boot, na série `nome{rótulo=valor,...}` com os rótulos em ordem. A projeção da lista fechada confere cada série de novo: um contador do catálogo deste D6, **exatamente** os rótulos dele, em ordem, cada valor uma palavra de 1 a 40 caracteres em `[A-Za-z0-9_]` (um UUID, um IP ou um texto não cabem), a contagem um inteiro seguro ≥ 0, no máximo 256 séries; o que não passa cai. É a segunda trava: os valores já vêm dos enums do schema do evento.
- **Provas (commit `46ca1a5`):** testes antes (o módulo ausente), com canários de `sub`, IPv4, IPv6 e texto, um teste que conta os timers (nenhum `setTimeout`, `setInterval` nem `setImmediate` em mil pedidos), o `buildApp` com a linha no pedido que cruza os 15 minutos e o boot com um relógio só de teste. Mutação **T- 21/21**.
- **Fica para a Fase 2:** o OTLP para um serviço gerenciado (mais um terceiro vendo dados); o evento `account` da *BACKLOG §F1-PORTAL-05* entra no resumo quando existir.

## Emenda da sessão 43 (2026-12-07): o sinal de "discordo" no catálogo (F1-OBS-04, [ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) §7.11)
- **D5, o evento `analysis_feedback`:** sai só no 1º voto de cada análise, com `agreement`, `reason` (o enum do contrato, ou nulo), `platform` (o enum do contrato ou `sem_meta`) e `prompt` (as versões aceitas, hoje `p3` e `nenhum`, ou `sem_meta`). Nenhum id, dono ou `requestId`; o schema estrito recusa qualquer chave a mais.
- **D6, o catálogo:** `feedback_total{agreement, platform, prompt}` (novo; no máximo 36 séries) e `analysis_feedback_total{agreement, reason}` (o motivo nulo é `sem_motivo`; no máximo 12 séries). O motivo fica fora do `feedback_total` de propósito: o cruzamento com a plataforma e a versão chegaria a 216 séries, perto do teto de 256 do resumo. A taxa de "discordo" de um rótulo é `discordo / (concordo + discordo)` sobre as linhas do resumo, com o `sem_meta` fora.
- **Uma versão nova do prompt** entra na lista `FEEDBACK_PROMPT_VERSIONS` junto com o prompt (a compilação quebra sem ela); a antiga só sai depois dos 90 dias da retenção.

## Emenda da sessão 43 (2026-12-07): o evento `account` (F1-PORTAL-05 P4, [ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md) §7)
- **D5:** `{ kind: "account", operation, result }`, com `operation` em `exportar`, `excluir`, `historico_ligar` e `historico_desligar` e `result` em `ok`, `recusado` (só a exclusão com o login antigo) e `indisponivel`. O `limitado` do desenho ficou fora: o limitador da borda recusa antes do serviço, e contá-lo pediria um gancho na borda (fica para quando houver demanda). Nenhum id, e-mail, provedor ou token.
- **D6:** `account_total{operation, result}` no catálogo (no máximo 12 séries), com a ida e volta pela lista fechada do resumo. As leituras curtas (a opção do histórico, a página do histórico) não contam.

**Emenda da sessão 44 (2026-12-07; F1-OBS-02, [ADR-015-job-facts-cache](ADR-015-job-facts-cache.md), emenda da sessão 43):**
- **D5:** o evento novo `analysis_cache_invalidated`, só com o tipo (nenhum id, hash, pseudônimo ou contagem), registrado quando a entrada do cache existia e saiu por 3 usuários distintos.
- **D6:** `analysis_cache_invalidated_total` no catálogo, sem rótulo (uma série), com a ida e volta pela lista fechada do resumo.

**Emenda da sessão 44, parte 2 (2026-12-07; commit `fe310ba`): o limitado por classe e o teto do resumo.**
- **D5:** o evento `rate_limited`, só com `limit` (as 6 classes do rate limit e `cota_diaria`), registrado pelo `RateLimitGuard` (no `limite_excedido`) e pelo `DailyQuotaGuard` (no `esgotada`): o único lugar que conhece a classe e a recusa, chamado só pela borda. Nenhuma rota crua, id, IP, `sub` ou `retryAfter`; a telemetria que lança nunca muda a decisão. Assim o 429 da classe `conta` (que o evento `account` do [ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md) §7 P4 não via, porque o limitador recusa antes do serviço) aparece no resumo como `rate_limited_total{limit=conta}`.
- **D6:** `rate_limited_total{limit}` no catálogo (no máximo 7 séries). **O teto do resumo sobe de 256 para 768 séries** (`SUMMARY_MAX_SERIES`, exportado): a soma das séries possíveis de todos os contadores do catálogo é **529** (só o `analysis_total` tem 5 × 2 × 4 × 4 = 160 e o `llm_extraction_total`, 5 × 7 × 5 = 175). O `telemetry-catalog-cardinality.test.ts` soma as cardinalidades a partir de listas literais de cada rótulo (conferidas contra os schemas dos eventos e dos contratos), prende o 529 e falha se a soma passar do teto: um rótulo ou um valor de enum novo obriga a rever o número. No pior caso a linha fica perto de 40 KB, longe do teto de uma linha do Cloud Logging. Prova: `mut_limited.py` 10/10 e `mut_s5b_summary.py` 21/21.

## Emenda da sessão 46 (2026-12-08): a B4 da Fase 2 (o custo por análise e a falha por extrator), só o desenho
Com o D-F2-1 = C ([ADR-034-phase2-opening](ADR-034-phase2-opening.md) §6), a B4 vem antes do B1: o preço sai do custo medido. **O que o catálogo já mede** (nenhuma série nova para o custo): `llm_tokens_total{provider, direction}` dá os tokens de entrada e de saída por provedor; `analysis_total{platform, mode, rule, decision_path}` dá as análises que chamaram o modelo (`extracao_llm`); o **custo por análise** é a razão entre os dois, multiplicada pelo preço de cada provedor (a tabela fica no runbook *alertas-observabilidade*, conferida na fonte antes de cada uso, nunca no código); os neurônios da Workers AI saem dos tokens pela tabela do modelo (o [ADR-020-cloudflare-workers-ai-adapter](ADR-020-cloudflare-workers-ai-adapter.md) D9), sem contador próprio. **A falha por extrator:** a `platform` do catálogo é a família do extrator (`li2`/`li1` → `linkedin`, `gu1` → `gupy`, `so1` → `solides`, `ge1` → `generico`, e o `texto_colado`); o servidor já vê, por plataforma, a extração do modelo que falha (`llm_extraction_total{outcome}`), a queda para o caminho determinístico (`analysis_total{decision_path=fallback_deterministico}`) e o "discordo" (`feedback_total`). **A única série nova proposta:** o rótulo `platform` no `analysis_warning_total` (o `baixa_confianca_extracao` por extrator): 6 avisos × 5 plataformas = 30 séries no lugar de 6, **a soma do catálogo vai de 529 a 553**, abaixo do teto de 768 (o `telemetry-catalog-cardinality.test.ts` prende o número novo no mesmo commit). **O que continua sem medida, de propósito:** a falha da captura do DOM na extensão (o *dumb client* não tem telemetria própria, [ADR-004-extension-auth](ADR-004-extension-auth.md) D10; mandar um evento de falha seria um egresso novo do navegador); o sinal indireto é o "discordo" com `fato_extraido_errado` e a página sem análise. **Os alertas** (no Cloud Logging, sem terceiro novo): métricas baseadas em log sobre a linha `telemetria_resumo` (o campo `resumo`), com duas políticas: (1) qualquer `cota_esgotada` ou `circuito_aberto` em 1 hora; (2) a fração `fallback_deterministico` acima de 20% das análises em 24 horas; e, pela condição 10 do [ADR-034-phase2-opening](ADR-034-phase2-opening.md), o **alerta de orçamento** do Cloud Billing antes de qualquer custo novo. O filtro exato de cada métrica sai com o código da B4 (a forma das chaves do `resumo`), numa trilha com teste e mutação (`mut_limited.py` e `mut_s5b_summary.py` de novo).

## Emenda da sessão 47 (2026-12-11): a B4 no código (o rótulo `platform` nos avisos e o campo `alerta` do resumo)
- **O rótulo:** o `analysis_warning_total` passa a `{platform, warning}` (a `platform` do evento `analysis`, que já é a família do extrator); a soma do catálogo vai de **529 a 553** (presa no `telemetry-catalog-cardinality.test.ts` com as listas literais), e a ida e volta das 30 séries pela lista fechada é provada no `telemetry-summary.test.ts` (a forma antiga, sem a plataforma, cai).
- **A mudança do desenho dos alertas (`[ARCHITECT]`, pela fonte):** a emenda da sessão 46 previa filtros sobre as chaves do `resumo`. A documentação do Cloud Logging, lida hoje por um agente de leitura (as URLs no *alertas-observabilidade* §4), mostra que isso não fecha: (1) uma métrica de log do tipo contador **conta linhas**, não soma valores; (2) o operador `:` sobre as chaves de um objeto **não está documentado**, e o `=~` só vale para texto; (3) o `resumo` é **acumulado desde o boot** (o D6), então um filtro sobre ele ficaria aceso até a instância reciclar e não daria a fração do fallback. **A decisão:** a linha `telemetria_resumo` ganha o campo **`alerta`**, com os números **do intervalo** desde a linha anterior (ou desde o boot): `analises`, `fallback`, `fallback_permil` (milésimos, arredondados para baixo, 0 sem análise) e `cota_ou_circuito` (os passos do router com `cota_esgotada` ou `circuito_aberto`). O `resumo` continua acumulado e igual. Os totais saem das séries do próprio `counterSummary` (a métrica e o rótulo exatos; uma métrica de nome parecido não conta), pela função pura `alertTotals`, e a diferença pela `alertInterval` (`apps/api/src/presentation/logging/alert-counts.ts`); o gancho guarda os totais da linha anterior em memória (nenhum timer novo; a instância que morre perde só o intervalo corrente, como o D6).
- **A lista fechada:** a chave `alerta` entra no topo do D1; a projeção aceita **exatamente** as quatro chaves, em ordem, cada uma inteiro seguro ≥ 0, os milésimos até 1.000 e o fallback até as análises; qualquer desvio derruba o campo inteiro. Nenhum texto, identificador ou rótulo livre passa.
- **Os filtros** (`ALERT_LOG_FILTERS`, os textos exatos do runbook): `jsonPayload.msg = "telemetria_resumo" AND jsonPayload.alerta.cota_ou_circuito > 0` e `jsonPayload.msg = "telemetria_resumo" AND jsonPayload.alerta.analises >= 5 AND jsonPayload.alerta.fallback_permil >= 200`, só com comparação numérica em nomes simples (o que a linguagem garante). **A diferença para a sessão 46:** o alerta do fallback vale por intervalo (no mínimo 15 minutos, com pelo menos 5 análises), não pela janela de 24 horas: a razão de 24 horas pediria uma política de razão entre duas métricas de distribuição, que a documentação marca como "só pela API" e recomenda fazer em PromQL; fica como opção depois do beta, se o alerta por intervalo for ruidoso.
- **`[APPSEC]` (sem veto):** a linha ganha só inteiros derivados de contadores que já saem no `resumo`; nenhum dado novo; a lista fechada confere a forma de novo; os filtros não usam rótulo extraído (um rótulo de métrica de log não se apaga). O custo é o da ingestão das métricas personalizadas (150 MiB grátis por conta; 8 bytes por ponto) e, a partir de 1º de setembro de 2027, o dos alertas (perto de US$ 0,70 por mês pelas duas políticas).
- **Prova (commit `3d7d329`):** API **4.829** testes a 100% (o `alert-counts.test.ts`: os totais pelas chaves reais, o intervalo, a lista fechada com 10 formas recusadas, e **os dois filtros avaliados contra a linha real** — o gancho real, a telemetria real e a lista fechada real — com o controle positivo do avaliador); lint, typecheck e `lint:deps` limpos (776 módulos); `mut_b4.py` **21/21** (B- 5 no rótulo, F- 16 no alerta e nos filtros); `mut_s5b_summary.py` **21/21** (a âncora do T-05 atualizada com o gancho) e `mut_limited.py` **10/10** de novo. O teste de 10.000 linhas da exportação ganhou prazo explícito (QA-03, commit `222405f`: 0,75 s sozinho, passou dos 5 s uma vez sob a suíte inteira com cobertura). Os comandos para o humano estão no *alertas-observabilidade* §2 (*HITL-QUEUE §HITL-059*).

## Emenda da sessão 48 (2026-12-11): as respostas do *HITL-QUEUE §HITL-059*
- **Respostas:** `orcamento` **sim** (o §1 do *alertas-observabilidade*: o orçamento do Cloud Billing com os limiares de 50%, 90% e 100%), `linha_alerta` **sem_deploy**, `metricas` **0**, `politicas` **0**.
- **Leitura (`[QA_EVALS]`):** o código da B4 chegou ao `master` pelo PR #43 (`9c55c32`), mas o `deploy` do run do `master` foi rejeitado (a Parte B do *HITL-QUEUE §HITL-056* não foi feita) e nenhum deploy pelo *deploy-real* veio depois: a revisão no Cloud Run é anterior à B4 e a linha `telemetria_resumo` dela não tem o `alerta`. **Não é um "não"**: nada a diagnosticar no código (a revisão no ar, o intervalo de 15 minutos e a lista fechada ficam para quando a linha_alerta vier "não" depois de um deploy com a B4).
- **O que segue:** o §2 do runbook (as duas métricas e as duas políticas) espera um deploy com a B4; até lá, o orçamento é o único alerta no ar (ele cobre o custo do projeto inteiro, não o fallback nem a cota por intervalo). Nada muda no código nem no catálogo; o item da B4 no portão do [threat-model](../threat-model.md) §8 não se marca.

## Emenda da sessão 49 (2026-12-14): o *HITL-QUEUE §HITL-059* de novo
- **Respostas:** `linha_alerta` **sem_deploy**, `metricas` **0**, `politicas` **0**; os números agregados do §3 do *alertas-observabilidade* **pendentes**. O run do `master` do merge do PR #44 (`db50f0e`) teve o `deploy` rejeitado de novo, sem nenhum passo executado (conferido pela API): a revisão no ar continua anterior à B4. A leitura da sessão 48 vale inteira; nada muda no código, no catálogo nem no portão do [threat-model](../threat-model.md) §8.

## Emenda da sessão 50 (2026-12-14): o *HITL-QUEUE §HITL-059* de novo
- **Respostas:** `linha_alerta` **sem_deploy**, `metricas` **0**, `politicas` **0**; os números do §3 do *alertas-observabilidade* **pendentes**. O run do `master` do merge do PR #45 (`da1e639`, run `49342247980`) teve o `deploy` rejeitado de novo, sem nenhum passo executado (conferido pela API). A leitura da sessão 48 vale inteira; nada muda no código, no catálogo nem no portão do [threat-model](../threat-model.md) §8.

## Emenda da sessão 51 (2026-12-15): o *HITL-QUEUE §HITL-059* de novo
- **Respostas:** `linha_alerta` **sem_deploy**, `metricas` **0**, `politicas` **0**; os números do §3 do *alertas-observabilidade* **pendentes**. O run do `master` do merge do PR #46 (`f45fc24`, run `49642686816`) teve o `deploy` rejeitado de novo, sem nenhum passo executado (conferido pela API). A leitura da sessão 48 vale inteira; nada muda no código, no catálogo nem no portão do [threat-model](../threat-model.md) §8.

## Emenda da sessão 52 (2026-12-16): o *HITL-QUEUE §HITL-059* de novo
- **Respostas:** `linha_alerta` **sem_deploy**, `metricas` **0**, `politicas` **0**; os números do §3 do *alertas-observabilidade* **pendentes**. O run do `master` do merge do PR #47 (`257cb38`, run `49654305377`) teve o `deploy` rejeitado de novo, sem nenhum passo executado (conferido pela API). A leitura da sessão 48 vale inteira. Com o [ADR-036-live-fx-rates](ADR-036-live-fx-rates.md) rejeitado, o contador `fx_lookup_total` não nasce: o catálogo segue com a soma **555**.
