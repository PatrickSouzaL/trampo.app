---
tipo: adr
id: ADR-036
titulo: "O câmbio ao vivo opcional (F1-FX-01): a porta FxRateSource na aplicação, a faixa de sanidade por moeda, o cache em dois níveis e a falha fechada para a tabela da ScoringPolicy"
status: rejeitado
aprovacao: "Rejeitado no HITL-064 (sessão 52, 2026-12-16): fonte D (não implementar), residual_T72 não. Nenhum código; a tabela fixa da ScoringPolicy segue como a regra. O desenho fica como registro."
data: 2026-12-15
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)", "[QA_EVALS]", "humano (HITL-064: a fonte e o residual)"]
escopo: "Só a taxa que entra na dimensão `salario` do `se1` quando a moeda da vaga difere da do critério; a extração, o cache de fatos, o funil e as outras dimensões não mudam"
substitui: null
relacionados: ["[ADR-002-scoring-engine](ADR-002-scoring-engine.md)", "[ADR-015-job-facts-cache](ADR-015-job-facts-cache.md)", "[ADR-014-rate-limit-and-quota](ADR-014-rate-limit-and-quota.md)", "[ADR-010-log-allowlist-and-telemetry](ADR-010-log-allowlist-and-telemetry.md)", "[ADR-012-report-composer](ADR-012-report-composer.md)", "[ADR-030-hosting](ADR-030-hosting.md)", "[ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md)", "[threat-model](../threat-model.md)", "[contratos-zod](../contratos-zod.md)", "*cambio-ao-vivo*"]
---

# ADR-036: o câmbio ao vivo opcional (F1-FX-01)

> **Numeração:** o próximo número livre depois do [ADR-035-workers-ai-json-object](ADR-035-workers-ai-json-object.md), pela regra do [ADR-034-phase2-opening](ADR-034-phase2-opening.md) D4 (a cobrança e a loja levam os próximos livres na ordem em que forem escritos).

## 1. Contexto
- **A regra de hoje** ([ADR-002-scoring-engine](ADR-002-scoring-engine.md) §4.2.3, D-S3): câmbio por **tabela fixa** na `ScoringPolicy` (`fxToBrl`: BRL 1; USD 5,5; EUR 6,0; ARS 0,0034; `fxReferenceDate` `2026-07`, só documental). Os dois lados (a vaga e o critério do usuário) vão para BRL por mês, e trocar uma taxa muda o `engineVersion` (R4: notas de versões diferentes não se comparam). O HITL-018 chamou a tabela de **fallback** de um serviço ao vivo que nunca foi decidido; o *BACKLOG §F1-FX-01* guardou o item, com a escolha da fonte como decisão humana.
- **O código** (lido nesta sessão): o `ScoringEngine` é construído **uma vez** no `composeProductionApp` (e no `eval-funnel.ts`) e valida a política no construtor (taxa finita e > 0 para **toda** moeda do enum; `fxToBrl.BRL = 1`); o `#salary` converte `amount × fxToBrl[moeda]` e depois o período; o motivo `salario_convertido` só aparece quando a moeda da vaga difere da do critério. O `rc1` escreve "Comparado por câmbio de tabela." nessa linha. O `AnalysisReport` é um `z.strictObject` com `schemaVersion: 1`, e o `meta` não tem campo de câmbio; a extensão revalida o relatório com o mesmo schema estrito antes de mostrar. A linha de base do gate de evals (`evals/gate/baseline.gd1.json`) guarda as versões `se1`, `rc1` e `aj1`.
- **Quando o câmbio pesa:** só quando as moedas diferem. Com a mesma moeda nos dois lados, o fator multiplica o mínimo e a faixa da vaga e se cancela (nas comparações e na razão `(hi − m)/(hi − lo)`). Na prática, a vaga em USD, EUR ou ARS para um critério em BRL (ou o contrário).
- **O apodrecimento:** a tabela tem cinco meses; o ADR-002 já registrava o ARS perdendo perto de 16% contra o real em 12 meses. Uma taxa velha muda a nota de uma vaga estrangeira sem o usuário saber de quanto.
- **As restrições:** o modo portfólio (custo zero estrito, [ADR-034-phase2-opening](ADR-034-phase2-opening.md) §6); o Cloud Run com **mínimo 0 e máximo 1 instância** e **CPU só durante a requisição** ([ADR-030-hosting](ADR-030-hosting.md) F14 e D1): nenhum timer de segundo plano é confiável; o domínio puro (SR-13); os clientes HTTP próprios, sem SDK (AGENTS §1.2); o Upstash com 500 mil comandos por mês ([ADR-014-rate-limit-and-quota](ADR-014-rate-limit-and-quota.md)) e duas instâncias (a do cache aceita valor de até 16.384 caracteres; a do rate limit recusa resposta acima de 64, [ADR-015-job-facts-cache](ADR-015-job-facts-cache.md) D1 e o cuidado 49).

## 2. Decisões

### D1. Opcional e desligado por padrão
- Variável `FX_LIVE_SOURCE`: `desligado` (o padrão, no `.env.example` e na composição) ou o id de uma fonte da **lista fechada** `FX_SOURCES`. Valor fora da lista derruba o boot (falha fechada, como as variáveis do [ADR-007-api-edge](ADR-007-api-edge.md)).
- `desligado` é o comportamento de hoje: a tabela, **nenhuma** chamada de rede, nenhum comando novo no Upstash. Ligar é decisão do humano depois do *HITL-QUEUE §HITL-064* e de um deploy (o runbook *cambio-ao-vivo* §4).
- A lista fechada nasce com **uma** fonte, a escolhida no HITL-064. Fonte nova é emenda deste ADR com a auditoria do `[APPSEC]`.

### D2. O domínio continua puro: a porta e a montagem da política na aplicação
```ts
// application/ports/fx-rate-source.ts
type ForeignCurrency = Exclude<Currency, "BRL">;
type FxFailure = "fora_do_ar" | "resposta_invalida" | "prazo";
type FxQuote =
  | { ok: true; asOf: string /* AAAA-MM-DD */; toBrl: Partial<Record<ForeignCurrency, number>> }
  | { ok: false; failure: FxFailure };
interface FxRateSource {
  readonly id: FxSourceId;                       // da lista fechada FX_SOURCES
  fetchLatest(signal: AbortSignal): Promise<FxQuote>; // nunca rejeita
}
```
- `application/scoring/fx-snapshot-provider.ts` (`FxSnapshotProvider`) devolve **sempre** um `FxSnapshot` completo (uma taxa para cada moeda do enum, com a origem e a data por moeda): a memória do processo, depois o Upstash, depois a fonte (D5); cada moeda que falhar a conferência (D4) fica com a taxa da tabela. Ele **nunca rejeita**; prazo estourado dá o snapshot da tabela inteira.
- `application/scoring/scoring-engine-provider.ts` guarda um `ScoringEngine` por snapshot (no máximo 2 vivos: o da tabela e o do dia), montado com `{ ...DEFAULT_SCORING_POLICY, fxToBrl, fxProvenance }`. O construtor do domínio continua a **última cerca**: um snapshot que ele recuse vira o motor da tabela e o rótulo `invalida_no_dominio` (D7).
- **A mudança no domínio é pequena e pura:** a `ScoringPolicy` troca o `fxReferenceDate` (texto único) por `fxProvenance: Readonly<Record<Currency, { origin: "tabela" | "ao_vivo"; referenceDate: string }>>`, validado no construtor (data `AAAA-MM` para `tabela`, `AAAA-MM-DD` para `ao_vivo`; o BRL sempre `tabela` com o fator 1). O `ScoreResult` ganha `fx: FxUsage | null`: preenchido só quando a linha do salário converteu (`salario_convertido`), com as duas moedas, os dois fatores, as duas origens e as duas datas; `null` nos outros casos. Nenhum relógio, rede ou aleatoriedade entra no `domain/`.
- **O pedido de análise** (`AnalyzeJob`) começa a obter o snapshot **em paralelo** com a extração, e só quando o critério de salário existe e não é `ignorar`; o motor espera o snapshot só pelo que sobrar do prazo (D5). Sem critério de salário, nada é buscado.

### D3. O cliente da fonte como dependência hostil (infraestrutura)
- **URL fixa** por fonte numa constante do código: `https:`, host exato da lista, caminho fixo, **nenhum parâmetro** vindo do pedido, do usuário, da vaga ou do relógio de quem pediu (a data, se a fonte pedir uma na URL, é a data UTC do servidor, formatada por função pura e conferida por regex). Conferida no boot com `new URL` (esquema e host exatos).
- `fetch` com `AbortSignal.timeout(800)` (dentro do prazo total do D5), `redirect: "error"`, cabeçalhos da **lista fechada** (`accept: application/json` e um `user-agent` fixo sem versão nem host), nenhum cookie e nenhum `authorization` (as fontes candidatas não pedem chave; se a escolhida pedir, a chave entra só pelo Secret Manager do [ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md), por emenda, nunca no código nem no cofre).
- Status ≠ 200 dá `fora_do_ar` **sem ler o corpo**; `content-type` que não seja JSON dá `resposta_invalida`; o corpo é lido com **teto de 64 KiB** pelo `readCapped` (estouro aborta a leitura e dá `resposta_invalida`), decodificado em UTF-8 estrito e parseado **sem chaves de protótipo** (`parseJsonWithoutPrototypeKeys`); um schema Zod da fonte extrai **só** a data e as moedas do enum (campos a mais ignorados; número que não seja finito e > 0, ou que venha como texto, invalida aquela moeda).
- Os helpers `readCapped` e `decodeUtf8` saem do `infrastructure/llm/llm-http.ts` para um `infrastructure/http/` comum, sem mudar o comportamento dos adapters de LLM (os testes deles continuam iguais); uma regra do `dependency-cruiser` impede o cliente do câmbio de importar de `infrastructure/llm/`.

### D4. A faixa de sanidade por moeda e a data: falha fechada para a tabela
- **Faixa multiplicativa de fator 2 em torno da tabela** (`FX_SANITY_FACTOR = 2`, na aplicação): a taxa ao vivo da moeda `c` só entra se `tabela[c] / 2 ≤ r ≤ tabela[c] × 2`. Fora dela, aquela moeda fica com a tabela e o rótulo `fora_da_faixa`. A faixa pega a taxa **invertida** (USD 0,18 no lugar de 5,5), o **erro de escala** (× 100, × 1.000) e a **moeda trocada** (ARS 294 no lugar de 0,0034). Uma variação real de mais de 2× desde a tabela (uma crise cambial) também cai na tabela e no alerta: a tabela é que precisa de uma versão nova, por decisão humana.
- **A data** (`asOf`, `AAAA-MM-DD`): não pode estar no futuro (tolerância de 1 dia pelo fuso) nem ter mais de **5 dias corridos** (fim de semana com feriado); fora disso, o snapshot inteiro fica com a tabela (`velha`).
- O BRL **nunca** vem da fonte (a identidade 1).
- A taxa aceita é arredondada para **6 algarismos significativos** antes de entrar no snapshot: a chave do motor (D2), o relatório e o teste ficam estáveis.
- **Nunca uma taxa sem conferência:** o valor lido do Upstash passa pela mesma faixa, pela mesma data e pela mesma forma, como se viesse da fonte (o padrão do [ADR-015-job-facts-cache](ADR-015-job-facts-cache.md) D4); um valor que falhe dá a tabela, o rótulo `cache_invalido` e o `DEL` em melhor esforço.

### D5. Cache em dois níveis, chave versionada e prazo
- **Memória do processo:** o snapshot conferido vale por **1 h** (`FX_MEMORY_TTL_SECONDS` 3.600), com *single-flight* (uma busca por vez; os pedidos concorrentes esperam a mesma promessa). Com o máximo de 1 instância, a memória atende quase tudo enquanto o contêiner vive.
- **Upstash, na instância do cache** (nunca na do rate limit): chave `fx:v1:{fonte}:{AAAA-MM-DD UTC do servidor}`, valor JSON com as taxas conferidas e o `asOf` (até 256 caracteres, preso por teste), `SET NX EX 43200` (12 h); `GET` com prazo de **150 ms** (o `lookupTimeoutMs` do ADR-015 D6) e falha como *miss*. A chave não tem nada do usuário. O `v1` muda se a forma do valor, a faixa ou a regra de data mudarem. É ele que poupa a fonte depois de cada partida a frio (o Cloud Run escala a zero).
- **Prazo total da obtenção: 900 ms** (memória, depois o Upstash com 150 ms, depois a fonte com 800 ms limitados pelo que sobrar). Estourou: a tabela (`prazo`). Nos caminhos com LLM (1 a 3 s) a busca corre em paralelo e não soma latência; no caminho do cache de fatos, soma no máximo o prazo restante.
- **Nenhum timer de segundo plano** (sem CPU fora do pedido, [ADR-030-hosting](ADR-030-hosting.md) F14) e **nenhuma nova tentativa** na mesma análise.
- **Disjuntor simples na memória:** depois de `fora_do_ar`, `resposta_invalida` ou `prazo` na fonte, nenhuma busca nova por **10 min** (o rótulo `bloqueada` e a tabela), para não gastar o prazo de cada análise nem a cota da fonte.
- **Orçamento:** no pior caso, uma busca na fonte por hora por instância viva mais uma por partida a frio sem o Upstash; no Upstash, um `GET` por análise com conversão só quando a memória expirou, mais um `SET` por dia. Desprezível diante dos 500 mil comandos por mês.

### D6. O registro no resultado, no contrato, no relatório e nas versões
- **`ScoreResult.fx`** (D2): a taxa e a data usadas por lado, só quando a linha converteu.
- **Contrato:** o `AnalysisReport.meta` ganha `fx` **opcional**: uma lista de no máximo 2 itens `{ currency, toBrl, origin: "tabela" | "ao_vivo", referenceDate }`, sem repetir moeda (o BRL nunca entra). Como a extensão revalida com o schema estrito, uma extensão antiga recusaria o campo novo: a ordem de publicação é **primeiro o contrato e a extensão** (que aceitam o campo ausente ou presente), **depois a API** que o envia. O `schemaVersion` fica em 1 (campo opcional não quebra o leitor atualizado). O [contratos-zod](../contratos-zod.md) se regera na mesma tarefa (DOC-01).
- **Relatório (`rc1` → `rc2`):** o texto da linha `salario_convertido` ganha duas formas, "Comparado por câmbio de tabela (jul/2026)." e "Comparado pelo câmbio de DD/MM/AAAA.", sem nome de fonte nem URL (o `safeText`). O painel continua só mostrando o texto do servidor.
- **Motor (`se1` → `se2`):** com a taxa ao vivo, a regra R4 ("mesma versão, notas comparáveis; trocar a taxa muda a versão") deixa de valer sozinha; no `se2`, a comparabilidade é "mesma versão **e** mesmo `meta.fx`". Com `FX_LIVE_SOURCE=desligado`, o `se2` dá exatamente as notas do `se1` (provado por teste de propriedade e pelo gate de evals, que roda sem rede e sempre com a tabela).
- **Funil (`aj1` → `aj2`):** o pedido ganha o passo da obtenção do snapshot.
- **Gate de evals:** a linha de base guarda as versões; o `se2`, o `rc2` e o `aj2` pedem a regeneração local com `EVAL_GATE_UPDATE=1` e a explicação no commit ("só as versões; as notas iguais"), pelo [ADR-032-eval-gate-ci](ADR-032-eval-gate-ci.md). Nenhum cassete muda (a extração não muda).
- **O que não muda:** a chave do cache de fatos (`jobfacts:v1:…`, o câmbio não entra nos fatos); a tabela `analyses` e a exportação (só a nota, a faixa e o caminho; nenhuma migration). Uma nota do histórico pode diferir de uma análise nova da mesma vaga noutro dia: o guia `02` e a `/privacidade` (só se o humano quiser) explicam.

### D7. Telemetria só com rótulos da lista fechada
- Contador novo `fx_lookup_total{fonte, resultado}`, com `fonte` da lista fechada (1 valor) e `resultado` em `memoria | cache | fonte | desligado | prazo | fora_do_ar | resposta_invalida | fora_da_faixa | velha | bloqueada | cache_invalido | invalida_no_dominio` (12 valores): a soma presa no `telemetry-catalog-cardinality.test.ts` passa de **555 para 567** (teto 768). Nenhuma taxa, URL, corpo ou data entra em rótulo ou log ([ADR-010-log-allowlist-and-telemetry](ADR-010-log-allowlist-and-telemetry.md)).
- Candidato a alerta (fora deste ADR, junto da B4 do *HITL-QUEUE §HITL-059*): a parcela de resultados de falha (`prazo`, `fora_do_ar`, `resposta_invalida`, `fora_da_faixa`, `velha`) acima de 50% num dia é o critério de rollback (`FX_LIVE_SOURCE=desligado`).

### D8. A escolha da fonte é do humano
Requisitos de uma fonte aceitável, para o *HITL-QUEUE §HITL-064*: HTTPS sem redirect; sem chave (ou com a chave pelo Secret Manager, por emenda); termos que permitam o uso por um app de código aberto (com a atribuição, se pedida, no README ou na `/privacidade`); cobertura de USD e EUR contra o BRL (o ARS pode ficar na tabela: a origem é por moeda); resposta pequena (abaixo de 64 KiB); atualização ao menos diária nos dias úteis. A tabela de 3 opções, conferida na fonte no dia (sem nenhuma chamada à API delas), está no *cambio-ao-vivo* §2.

**O que a leitura das fontes muda no desenho (sessão 51, as URLs no SESSION-LOG):**
- **Termos que proíbem redistribuir a taxa** (o caso da ExchangeRate-API, que também restringe o uso em serviço que ofereça "acesso programático" a câmbio): com uma fonte assim, o `meta.fx` leva só a moeda, a origem e a data, **sem o `toBrl`**, e o texto da linha não mostra a taxa; a condição entra no aceite do HITL-064.
- **Atribuição obrigatória** (a ODbL dos dados abertos do BCB e a ExchangeRate-API; o BCE pede a citação da fonte): o crédito vai junto do texto da linha que usou a taxa (o `rc2` ganha a forma com o nome curto da fonte, sem URL) **e** no README; a forma exata é decisão do humano no HITL-064.
- **Cobertura do ARS:** a PTAX do BCB tem 10 moedas e não tem o ARS; o ARS fica na tabela com essa fonte (a origem por moeda já cobre). O EUR da PTAX é derivado (USD/BRL × a paridade de um provedor de mercado), o que não muda a faixa.
- **Valor oficial ou calculado:** a taxa padrão da versão atual do Frankfurter é uma média de vários provedores calculada pelo próprio projeto ("not an official fixing"); o texto da linha diz "câmbio do dia", nunca "câmbio oficial".
- **Nenhuma fixture com resposta real** no repositório público (os termos da ExchangeRate-API pedem consentimento escrito para copiar o conteúdo): o servidor falso dos testes gera corpos sintéticos com a forma documentada.

### D9. Partição em commits atômicos (depois do aceite)
1. O contrato (`meta.fx` opcional) e a extensão que o aceita; o [contratos-zod](../contratos-zod.md) regerado.
2. O domínio: o `fxProvenance` na política e o `fx` no `ScoreResult` (`se2`); a propriedade "com a tabela, a nota do `se2` é a do `se1`" e a monotonicidade da linha do salário na taxa.
3. A aplicação: o `FxSnapshotProvider` (a faixa, a data, a memória, o *single-flight*, o disjuntor), o `ScoringEngineProvider` e o `AnalyzeJob` (`aj2`).
4. A infraestrutura: o cliente da fonte escolhida contra um servidor falso em *socket* real (o padrão do QA-02, prazos folgados), o store no Upstash (a instância do cache), o `infrastructure/http/` comum e a composição com `FX_LIVE_SOURCE=desligado` por padrão.
5. O `rc2`, a telemetria (567) e a linha de base do gate regenerada.
6. Os docs: o runbook de ligar, o mapa do guia e o `02`.

Cada fatia com 100% nas 4 métricas e o `mut_fx01.py` (F-, um mutante por condição do §3, com o controle positivo de cada comando).

## 3. Auditoria do `[APPSEC]` (antes do código; sem veto, com condições)
**Fronteira nova (proposta): TB23, a API → a fonte de câmbio** (HTTPS de saída, dado público, nenhum dado do usuário). **Ameaça nova (proposta): T72**, a fonte como dependência hostil (resposta gigante ou infinita, taxa absurda ou invertida, data velha, fora do ar, redirect para outro host, envenenamento do valor guardado no Upstash). Aplicam-se também a **T30** (serviço gratuito sem SLA: o fallback é a tabela) e a **T36** (canal lateral de tempo: a fonte vê, no máximo uma vez por hora, que alguém analisou uma vaga com conversão; o IP é o de saída do Cloud Run, não o do usuário). **Requisito novo (proposto): SR-34**, as condições abaixo.

- **FX-1 (nenhum dado sai):** a URL é constante, sem parâmetro do pedido, do usuário ou da vaga; o servidor falso registra o caminho e os cabeçalhos **exatos** de cada chamada, e um teste lê o código do cliente (nenhuma URL montada fora da constante).
- **FX-2 (prazo):** 800 ms por chamada e 900 ms no total; com o servidor travado, a análise sai com a tabela dentro do prazo; o mutante que tira o `AbortSignal` morre.
- **FX-3 (teto):** 64 KiB com a leitura abortada; testes com 64 KiB + 1, com corpo *chunked* infinito e com `content-length` mentiroso.
- **FX-4 (redirect fechado):** o 301/302 vira `fora_do_ar` sem seguir; o segundo servidor falso, o destino do redirect, registra **0** pedidos.
- **FX-5 (cabeçalhos):** a lista exata no teste; nenhum cookie e nenhum `authorization`.
- **FX-6 (parse hostil):** UTF-8 estrito, sem chaves de protótipo, só as moedas do enum; texto numérico, zero, negativo, `NaN`, `Infinity` e número gigante invalidam a moeda; propriedade com `fast-check`: qualquer corpo JSON nunca lança e nunca produz taxa fora da faixa.
- **FX-7 (faixa e data):** as bordas (exatamente 2×, 2× com acréscimo mínimo, a invertida, × 100, a data de 5 e de 6 dias, a de amanhã e a de depois de amanhã), com um mutante por comparação.
- **FX-8 (falha fechada para a tabela):** toda falha dá a tabela da moeda (ou do snapshot), **nunca** uma taxa sem conferência; o Upstash simulado envenenado (taxa fora da faixa, forma errada, data velha) dá a tabela e o `DEL`.
- **FX-9 (desligado por padrão):** o `.env.example` com `desligado`; valor desconhecido derruba o boot; desligado, o servidor falso registra **0** chamadas numa suíte inteira.
- **FX-10 (domínio puro):** nenhum import de rede ou relógio no `domain/` (o `dependency-cruiser` já prende); a política validada no construtor; o snapshot recusado pelo domínio vira a tabela.
- **FX-11 (Upstash):** a chave só com a fonte e a data UTC; a instância do cache; `GET` com 150 ms; falha como *miss*; o valor até 256 caracteres.
- **FX-12 (telemetria):** só a lista fechada do D7, a soma 567 presa; nenhuma taxa, URL ou corpo no log.
- **FX-13 (cadeia de suprimentos):** nenhuma dependência nova (só o `fetch` nativo e o Zod), nenhum SDK; os termos da fonte registrados no SESSION-LOG com as URLs lidas e, se pedirem atribuição, a atribuição publicada no mesmo commit que liga a fonte.
- **FX-14 (cota da fonte):** o disjuntor de 10 min e nenhuma nova tentativa na mesma análise; o teste conta as chamadas ao servidor falso sob 50 análises concorrentes (1 chamada).
- **FX-15 (privacidade):** a fonte **não** é operadora de dado pessoal (não recebe nada do usuário); a lista de operadores da `/privacidade` não muda. Se a fonte escolhida exigir cadastro com dado do controlador, o [threat-model](../threat-model.md) §8 e o *HITL-QUEUE §HITL-058* são revistos antes de ligar.

**Residual (linha nova da §9 do [threat-model](../threat-model.md), proposta, aceite no HITL-064):** uma taxa **errada, mas dentro da faixa de fator 2** (uma cotação publicada com erro de 20%, ou uma fonte comprometida que mente pouco) entra na nota das vagas com conversão até o TTL; mitigam a faixa, a data, o `meta.fx` no relatório, o texto da linha com a data e o rollback por `FX_LIVE_SOURCE=desligado`. Junto, a correlação de tempo da T36 (a fonte vê uma busca por hora no máximo, do IP do Cloud Run). Dono: `[APPSEC]`; até quando: enquanto o câmbio ao vivo estiver ligado.

## 4. Alternativas consideradas
- **Ficar só com a tabela e atualizá-la por versão do motor** (`se` novo a cada trimestre): risco zero e nenhuma rede. **Continua sendo o padrão** (D1 desligado), e a atualização periódica da tabela vale com ou sem o câmbio ao vivo (o item novo no *BACKLOG §F1-FX-01*).
- **A extensão buscar a taxa:** viola o *dumb client* e o `connect-src` do painel (B4 do ADR-004 D10). Recusada.
- **Um agendador (Cloud Scheduler ou timer) que renova a taxa fora do pedido:** sem CPU fora do pedido no modo por requisição ([ADR-030-hosting](ADR-030-hosting.md) F14) e mais uma peça no Google Cloud com custo potencial. Recusada.
- **Confiar na fonte sem faixa:** uma taxa invertida multiplicaria a nota de salário por 30. Recusada pela falha fechada.
- **Guardar a taxa no banco:** desnecessário (o Upstash com TTL basta) e criaria escrita com a `secret`. Recusada.
- **Mudar o `schemaVersion` do relatório para 2:** quebraria todas as extensões instaladas de uma vez; o campo opcional com a ordem extensão → API resolve sem quebra. Recusada.

## 5. Emendas a outros documentos (no aceite e na implementação)
- [ADR-002-scoring-engine](ADR-002-scoring-engine.md) §4.2.3: a nota "Tabela como *fallback*" aponta para este ADR; a R4 ganha a forma do `se2`.
- [ADR-015-job-facts-cache](ADR-015-job-facts-cache.md): o prefixo `fx:` na instância do cache.
- [ADR-010-log-allowlist-and-telemetry](ADR-010-log-allowlist-and-telemetry.md): o contador do D7.
- [threat-model](../threat-model.md): a TB23, a T72, o SR-34 e a linha da §9 (hoje marcadas como propostas na §11).
- [contratos-zod](../contratos-zod.md): o `meta.fx`.
- O guia `02` (o câmbio na jornada) e o `03` (os arquivos novos).

## 6. Verificação prevista
- Unidade: a faixa, a data, o arredondamento, o snapshot por moeda, o provedor de motores, o `#salary` com origem mista (USD ao vivo e ARS da tabela).
- Propriedade (`fast-check`): o `se2` com a tabela dá a nota do `se1`; a nota do salário é monotônica na taxa; qualquer JSON da fonte nunca lança.
- Integração em *socket* real: o servidor falso da fonte (travado, gigante, redirect, 500, JSON torto, data velha) e o Upstash simulado (envenenado, fora do ar).
- Contrato: a extensão aceita o relatório com e sem `meta.fx`; o `schemaVersion` 1 intacto.
- Gate de evals: as notas iguais, só as versões mudam na linha de base.
- Mutação: o `mut_fx01.py` com um mutante por condição FX-1 a FX-14.

## 7. Aceite
**Rejeitado (sessão 52, 2026-12-16, o *HITL-QUEUE §HITL-064*):** `fonte` **D** (não implementar), `atribuicao` ok (sem efeito: nenhuma fonte entra) e `residual_T72` **não**. O motivo do humano é YAGNI: poucas vagas internacionais não justificam uma dependência externa nova, as cinco fatias de código do D9 e a ameaça T72. As consequências:
- **Nenhum código.** O `FX_LIVE_SOURCE`, a porta `FxRateSource`, o `meta.fx`, o `se2`, o `rc2`, o `aj2` e o contador `fx_lookup_total` não nascem; o `AnalysisReport` e o [contratos-zod](../contratos-zod.md) não mudam, e a soma do catálogo da telemetria segue **555**.
- **A tabela fixa da `ScoringPolicy`** (o `se1`, [ADR-002-scoring-engine](ADR-002-scoring-engine.md) §4.2.3) continua sendo a regra. O caminho para o apodrecimento é a alternativa do §4: a atualização periódica da tabela por versão do motor (`se` novo), com as taxas decididas pelo humano.
- **O [threat-model](../threat-model.md):** a TB23, a T72, o SR-34 e a linha proposta da §9 ficam **retirados** (a §11 marcada, sem apagar o texto).
- **O desenho (D1 a D9, FX-1 a FX-15) fica como registro.** Reabrir o câmbio ao vivo é um HITL novo, com uma fonte e o aceite do residual; este ADR é o ponto de partida.
- **A medida da sensibilidade da nota ao câmbio** (§8, a Etapa 2C da sessão 52) embasa a proposta da atualização da tabela.

*Antes (sessão 51):* pendente do HITL-064 (a fonte, a atribuição se houver e o aceite do residual da T72); até lá, nenhum código.

## 8. A medida da sensibilidade da nota ao câmbio (sessão 52, 2026-12-16, a Etapa 2C)

**A pergunta:** com o ADR rejeitado (fonte D), quanto uma taxa errada pesa no produto? A resposta embasa a atualização periódica da tabela (o §4 e o §7).

**O método** (um script só no scratchpad; nenhum arquivo do repositório mudou, nenhuma rede, nenhuma cota):
- o funil do `eval-funnel.ts` copiado com uma só diferença, a `ScoringPolicy` de cada cenário; a Camada 2 pelo replay dos cassetes do gate ([ADR-032-eval-gate-ci](ADR-032-eval-gate-ci.md)): o gabarito e os dois gravados (Groq `gpt-oss-20b` e Workers AI Llama 3.3 70B), pelo próprio `runGate`;
- os **83 casos do `gd1` × as 8 personas do S-4 × os 2 modos = 1.328 pares por fonte**, com o critério de salário das personas **em BRL** (o caso real do produto) e, à parte, o mesmo mínimo convertido pela tabela e declarado **em USD** (o critério de quem pensa em dólar, hipotético);
- quatro cenários: a **tabela** de hoje (USD 5,5; EUR 6,0; ARS 0,0034), as três estrangeiras **× 0,8** e **× 1,2**, e o **ARS × 0,7**; cada cenário contra a tabela, par a par (a nota e a faixa);
- 0 achado de bloqueio do gate em todos os cenários (os mesmos 15 avisos conhecidos do HITL-053).

**Os números (as três fontes deram o mesmo quadro):**

| Critério | Pares com `salario_convertido` | Casos | × 0,8: notas / faixas | × 1,2: notas / faixas | ARS × 0,7 |
|---|---|---|---|---|---|
| **BRL** (o produto) | **42 de 1.328 (3,2%)** | 3: `geekhunter-03` (ARS, o único real), `syn-12` (USD por hora) e `syn-13` (EUR por ano) | 2 notas (até 15 a 20 pontos) / **0 faixas** | 2 notas (até 50 pontos) / **2 faixas** (0,15%): `foge → neutro`, o `geekhunter-03` na persona `p5` (salário `obrigatorio` de R$ 15 mil), nos dois modos | 0 / 0 |
| USD (hipotético) | 279 de 1.328 (21%) | 20 (toda vaga em BRL passa a converter) | 14 a 15 notas (até 38) / 4 a 6 faixas (0,3% a 0,5%) | 24 a 26 notas (até 50) / 10 a 12 faixas (0,8% a 0,9%) | 0 / 0 |

**A leitura:**
- **No produto, o câmbio quase não pesa:** dos 63 casos reais do `gd1`, **só 1** tem salário em moeda estrangeira (o `geekhunter-03`, ARS), e um erro de 20% na taxa troca a faixa de **2 de 1.328 pares (0,15%)**, todos nesse caso e numa só persona. Isso confirma o YAGNI do HITL-064.
- **Mas, quando pesa, pesa muito:** a linha do salário é um degrau nas importâncias `obrigatorio` e `eliminatorio` (o mínimo atendido ou não), então uma vaga perto do mínimo do usuário salta até **50 pontos** (o `geekhunter-03` em R$ 12,9 mil a 13,3 mil contra os R$ 15 mil do `p5`: com +20%, R$ 15,5 mil a 15,9 mil, a penalidade do obrigatório some). O erro é raro e grande, não frequente e pequeno.
- **O ARS × 0,7 não mudou nenhuma nota**, e o cenário estava ativo: o controle do `geekhunter-03` mostrou o `p3` (R$ 12 mil, `eliminatorio`) passando de `atende` a `nao_atende` no salário, com a nota já em 0 por outro *deal-breaker*. Com a desvalorização do peso (o sentido provável, o ADR-002 já registrava cerca de 16% em 12 meses), a vaga só se afasta mais dos mínimos.
- **Limite da medida:** o `gd1` tem poucas vagas estrangeiras com salário (1 real e 2 sintéticas); a medida diz o peso no dataset de hoje, não num público que procure vagas fora. Se o produto mirar vagas internacionais, a medida se refaz com um `gd2` que as tenha.

**O controle positivo:** uma vaga sintética de **US$ 760 por mês** (valor único; os outros fatos do `geekhunter-06` pela Camada 1, o funil sem extrator) contra o critério do `p2` (R$ 5 mil, `ponderado`): com a tabela, nota 9 e `foge`; com × 1,2, nota 22 e `baixo_alinhamento`; a mesma função de comparação da medida contou **1** troca de faixa (e 0 com a tabela nos dois lados).

**A consequência:** a medida mostra faixa mudando com ±20%, então a decisão de atualizar a tabela vai ao humano no *HITL-QUEUE §HITL-065* (as taxas são dele; a equipe não consulta nenhuma fonte). A recomendação da equipe é a revisão periódica com gatilho (opção B do HITL): a tabela só muda, num `se` novo com a linha de base regenerada, quando uma taxa se afastar mais de 15% da tabela.

### 8.1 A decisão do humano sobre a tabela (sessão 53, 2026-12-16)

O *HITL-QUEUE §HITL-065* fechou com **B**: a tabela de jul/2026 (USD 5,5; EUR 6,0; ARS 0,0034) fica, com revisão trimestral e gatilho de 15%. A próxima revisão é em **2027-03**: o humano informa as três taxas (números, com a data e a fonte; a equipe não consulta fonte nenhuma) e a tabela só muda, num `se` novo com a linha de base do gate regenerada, se alguma se afastar mais de 15%. O lembrete vive no *TRILHAS* (a linha do F1-FX-01) e no `next-step.md` daquele trimestre.
