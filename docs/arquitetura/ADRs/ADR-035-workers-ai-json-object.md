---
tipo: adr
id: ADR-035
titulo: "A correção das omissões da Workers AI: o json_object com o schema no prompt e o title depois da stack (o V5), com o g4 como único contrato da forma, condicionada à medida do Passo C"
status: rejeitado (o p4 reprovado no D5; a trilha encerrada no p3 pelo HITL-061 B)
aprovacao: "Passo C (sessão 48): o V5 aceito pelo D2 item 1 (§7). Regravação dos 83 casos (sessão 49, HITL-060): o p4 reprovado pelo D5 (§10). HITL-061 (sessão 50): B, ficar no p3 e encerrar a trilha W2 (§11)."
data: 2026-12-11
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)", "[QA_EVALS]", "humano (HITL-055 Passo C e o HITL de regravação)"]
escopo: "Só o corpo que a API envia à Cloudflare Workers AI (o 2º provedor); o Groq, o g4, a fusão, a nota e o relatório não mudam"
substitui: null
relacionados: ["[ADR-020-cloudflare-workers-ai-adapter](ADR-020-cloudflare-workers-ai-adapter.md)", "[ADR-008-llm-output-guard](ADR-008-llm-output-guard.md)", "[ADR-022-groq-adapter](ADR-022-groq-adapter.md)", "[ADR-032-eval-gate-ci](ADR-032-eval-gate-ci.md)", "[ADR-015-job-facts-cache](ADR-015-job-facts-cache.md)", "*spike-metrics*", "*wai-diagnostico*", "[threat-model](../threat-model.md)"]
---

# ADR-035: a correção das omissões da Workers AI (o V5)

> **Numeração:** o [ADR-034-phase2-opening](ADR-034-phase2-opening.md) D4 chamava o futuro ADR da cobrança de "ADR-035". Pela regra do prompt da sessão 47 (o próximo número livre, registrado), este ADR fica com o 035; a cobrança (B1) e a publicação nas lojas (B2) levam os próximos livres na ordem em que forem escritos.

## 1. Contexto
- **O sintoma** (*spike-metrics* §2.12): com o mesmo payload e o mesmo `p3`, o Groq preenche o título em 83 de 83 e a Workers AI em 0 de 83; a Workers AI também deixa vazios a senioridade, o modelo de trabalho, os idiomas e as red flags num número grande de casos. O gate trata isso como aviso (`sr04_omissao_no_cassete`), e a fusão com a Camada 1 recupera parte.
- **O que já se descartou pelo dado:** o teto de 600 tokens (máximo medido 406), a forma do campo, o payload e, no Passo A, a **H1** (0 valor fora do enum removido pelo `g3` em 83 saídas).
- **O Passo B** (*HITL-QUEUE §HITL-055*, 10 casos do critério `c1`, o V0 como controle do mesmo dia): o **V1** (só o `title` movido para depois da `stackNiceToHave` no schema enviado) leva o título de 10/10 omitido a **0/10** e reduz a senioridade (8 → 3) e o modelo (9 → 3); o **V2** (o `json_object` com o schema, na ordem do contrato, no fim da mensagem de sistema) leva a senioridade, o modelo, o local, os idiomas e as red flags a **0**, mas o título continua **10/10** vazio; o **V4** (o modelo de 8B) é recusado pelo `g4` em 3 de 10. **Duas causas independentes:** a 1ª posição do schema esvazia o título com ou sem a decodificação guiada (H3), e a decodificação guiada esvazia os campos de inferência (H2).
- **O que falta:** a combinação (o **V5**: o `json_object` do V2 com o schema na ordem do V1) **nunca foi medida**. Escolher o V1 ou o V2 sozinho deixaria campos vazios que o dado já mostra como corrigíveis; escolher o V5 sem medir seria escolher por gosto.

## 2. Decisões

### D1. A correção candidata é o V5, só na Workers AI
O corpo da Workers AI passa de `response_format: {type: "json_schema", json_schema: <schema>}` para `response_format: {type: "json_object"}`, com o schema do contrato **na ordem do V5** (o `title` logo depois da `stackNiceToHave`, nas `properties` e no `required`) no fim da mensagem de sistema, depois de uma linha fixa. As 4 chaves do corpo, o `max_tokens` 600, a `temperature` 0, o envelope `<vaga id=NONCE>` na mensagem do usuário e o envelope `result.response` da resposta ficam iguais. **O Groq não muda** (o `json_schema` estrito, na ordem do contrato, [ADR-022-groq-adapter](ADR-022-groq-adapter.md)).

### D2. A decisão pelo Passo C, com os critérios fixados antes da medida
O Passo C do *HITL-QUEUE §HITL-055* roda o **V5** e o **V0** no mesmo dia, nos mesmos 10 casos do `c1` (20 chamadas, perto de 1.750 neurônios, dentro dos 10.000 gratuitos do dia). Contra o V0 do mesmo dia:
1. **O V5 é aceito** se: o título com no máximo 1/10 omitido; a senioridade, o modelo de trabalho, os idiomas e as red flags com no máximo **1 omissão acima do V2** cada (o V2 deu 0 em todos); no máximo 1 recusa do `g4` em 10; 0 valor fora do enum removido; o máximo de tokens de saída abaixo de 450 (o teto é 600). Segue para o D5.
2. **Se o V5 fechar o título e não os campos de inferência** (algum acima do limite do item 1): a correção cai para o **V1** sozinho (o [ADR-020-cloudflare-workers-ai-adapter](ADR-020-cloudflare-workers-ai-adapter.md) §11 (b): a ordem no schema enviado, a decodificação guiada mantida), e este ADR fica rejeitado.
3. **Se o V5 fechar os campos de inferência e não o título:** o título continua vindo da fusão com a Camada 1 (o `titleHint` não vai ao modelo); a escolha entre o V2 e o V1 vai ao humano como HITL de decisão, com as duas tabelas lado a lado.
4. **Se o V5 tiver 2 ou mais recusas do `g4`:** o `json_object` não sustenta o contrato neste modelo; cai para o V1 (item 2).
5. **Se o Passo C parar** (429, prazo, erro): nada se decide; a rodada recomeça no dia seguinte, do zero.

### D3. O `g4` como único contrato da forma
Sob o `json_object`, o provedor garante só um JSON válido, não o schema. **O `g4` já é o portão** ([ADR-008-llm-output-guard](ADR-008-llm-output-guard.md)): o `z.strictObject` do contrato recusa chave desconhecida ou ausente, os enums e os limites são conferidos, o `g3` tira valor fora do enum (e conta), as URLs saem dos campos de texto. Nada do `g4` relaxa. O efeito da perda da garantia no provedor é de **disponibilidade**: uma saída fora da forma vira recusa do `g4` e o router cai para o próximo da cadeia (o fallback determinístico), nunca um fato errado aceito. O critério do D2 (no máximo 1 recusa em 10) e o do D5 (no máximo 2 em 83) medem essa perda.

### D4. A versão e o custo
O schema enviado entra no hash do prompt (o teste do hash do `extraction-prompt.ts`): a correção é o **`p4`**, e vence os dois cassetes do gate (o Groq também, porque a versão do prompt entra na chave). O `FEEDBACK_PROMPT_VERSIONS` ganha o `p4` no mesmo commit (o `p3` fica por 90 dias, cuidado 48). O corpo cresce cerca de 3,1 KiB (o teto de 48 KiB do adapter continua conferido); a entrada sobe perto de 1.000 tokens por chamada, então os neurônios por análise sobem: o `rpd` do ledger ([ADR-020-cloudflare-workers-ai-adapter](ADR-020-cloudflare-workers-ai-adapter.md) §10) é recalibrado pelo p95 medido na regravação, no mesmo commit do aceite.

### D5. Onde mora o código e como entra
Pela emenda da sessão 46 do [ADR-020-cloudflare-workers-ai-adapter](ADR-020-cloudflare-workers-ai-adapter.md) §11: o código nasce no branch **`wai/w2-correcao`** (a partir do `spike/s1-extraction`, push autorizado, sem PR): o adapter monta o corpo novo **sem importar o `evals`** (a condição V-1 e a regra `apps-and-packages-not-to-evals` do `lint:deps` continuam), o teste do corpo exato do adapter troca para a forma nova, e a prova do spike confere que o corpo novo de produção é igual ao `transformBody('V5', corpo do p3)` para os 10 casos (o `evals` pode importar a API; o contrário não). Depois, o HITL novo de regravação dos dois cassetes a partir desse branch (como o *HITL-QUEUE §HITL-053*), e o aceite pelo [ADR-032-eval-gate-ci](ADR-032-eval-gate-ci.md): nenhuma queda acima de 2 pp; 0 achado de SR-04; a lista dos avisos `sr04_omissao_no_cassete` encolhendo no mesmo commit; a troca de faixa da A3 abaixo de 5%; **no máximo 2 recusas do `g4` nos 83 casos da Workers AI**; `EVAL_GATE_UPDATE=1` na estação com a explicação no commit. Só então o branch entra no `spike/s1-extraction`, sem *force*.

### D6. O que NÃO muda
O Groq, o `g4` (a versão e as regras), a fusão `fr1`, a nota `se1`, o relatório `rc1`, a ordem da cadeia, os prazos (10 s por tentativa da Workers AI) e o modelo de produção (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`). O **V4 sai** (3 recusas em 10 e o dobro dos tokens de saída); além disso, a fonte lida em 2026-12-11 mostra o `@cf/meta/llama-3.1-8b-instruct` **fora do catálogo** da Cloudflare (a página do modelo redireciona para "unavailable") e o `-fp8` dele descontinuado desde 2026-11-20 (*alertas-observabilidade* §3): a lista fechada `WAI_VARIANT_MODELS` do modo `wai-variants` fica como está (é só diagnóstico) e sai na próxima mudança do modo.

## 3. Auditoria do `[APPSEC]` (sem veto, 8 condições)
- **J-1** o schema colado no prompt é uma **constante do código** (o `EXTRACTION_RESPONSE_SCHEMA` reordenado), nunca dado do usuário nem da vaga; a vaga continua só na mensagem do usuário, no envelope do nonce de 128 bits (SR-01).
- **J-2** o `g4` não relaxa: a mesma versão, o mesmo `z.strictObject`, os mesmos enums, limites e a remoção de URL; um mutante que relaxe o `g4` tem de morrer pelos testes de hoje.
- **J-3** o corpo continua de lista fechada (as 4 chaves), sem `tools`, sem `functions`, sem `stream`; o teste do corpo exato do adapter prende a forma nova byte a byte.
- **J-4** a taxa de recusa do `g4` é medida duas vezes (D2 e D5) e tem teto; acima dele, a correção não entra.
- **J-5** a injeção: os casos de injeção plantada do `gd1` passam no gate com 0 achado de SR-04 e nenhuma queda na A3; sem a decodificação guiada o modelo segue instrução de formato com mais liberdade, e o `g4` estrito é o que impede uma saída injetada de virar fato.
- **J-6** o Groq não muda: o teste do corpo do Groq continua com o `json_schema` estrito na ordem do contrato.
- **J-7** o rollback é o revert do commit do `p4` (o `p3` volta; o cache do `p4` é outra chave, [ADR-015-job-facts-cache](ADR-015-job-facts-cache.md)), sem dado a migrar.
- **J-8** a mutação: um mutante por condição (o `mut_p4.py`, com o `mut_wai01.py`, o `mut_wai02.py` e o `mut_obs04.py` de novo).

**Risco residual:** nenhum novo de integridade (o `g4` é o mesmo portão); a perda da garantia do schema no provedor é de disponibilidade, coberta pela T28 (troca de prompt ou de modelo só pelo gate do golden) e medida pelos tetos de recusa. Nenhuma linha nova na §9 do [threat-model](../threat-model.md).

## 4. Alternativas consideradas
- **O V1 sozinho** (a ordem, a decodificação guiada mantida): fecha o título e reduz parte das omissões, mas o dado mostra 3/9 e 3/10 ainda vazios onde o V2 dá 0. Fica como queda (D2 itens 2 e 4).
- **O V2 sozinho:** fecha os campos de inferência e deixa o título vazio em 10/10, que o V1 já mostrou corrigível.
- **O V4** (outro modelo): 3 recusas do `g4` em 10 e os tokens no dobro; fora.
- **Tirar a Workers AI da cadeia:** perde o 2º provedor (o Groq sozinho cai no determinístico em qualquer 429); só se o Passo C e a queda para o V1 falharem.
- **O V5 sem medir:** escolha por gosto; recusada.

## 5. Emendas a outros documentos
O [ADR-020-cloudflare-workers-ai-adapter](ADR-020-cloudflare-workers-ai-adapter.md) §11 (emenda da sessão 47: a leitura do Passo B e o V5 no modo `wai-variants`); o *spike-metrics* §2.12 (a tabela do Passo B); o *wai-diagnostico* (o Passo C); o *HITL-QUEUE §HITL-055* (o Passo C); o [ADR-034-phase2-opening](ADR-034-phase2-opening.md) §5 (a numeração).

## 6. Implementação sem cota (sessão 47, 2026-12-11)
O **V5** no modo `wai-variants` (`evals/src/wai-variants.ts`: as funções `titleMoved` e `jsonObjectBody`, compartilhadas com o V1 e o V2, e a lista `WAI_VARIANTS` com seis variantes; a prova do spike reconhece o `json_object` do V5). As condições V-1 a V-9 da emenda da sessão 45 valem para o V5 como para as outras: o adapter de produção não muda, o V5 só aceita o corpo com a forma exata de produção, o teto de 48 KiB vale depois da transformação, o V5 só roda no modelo de produção, nada é gravado. **Prova:** `evals` 112 testes a 100%; a prova `S1_MODE=wai-variants-prova` com as seis variantes contra a Workers AI simulada; `mut_wai02.py` **37/37** (U- 27, P- 7, A- 3; os U-23 a U-27 e o P-07 novos, um por condição do V5). Nenhuma chamada real; a linha de base do gate não muda.

## 7. O Passo C e o veredito (sessão 48, 2026-12-11)
O Passo C rodou **pela equipe**, na cota gratuita (o prompt da sessão 48 autorizou; o Nível Amarelo do `AGENTS.md` §1.7, com as quatro travas): a prova sem cota (10 testes), o **V5** e depois o **V0**, uma rodada por comando, nenhuma parada, nada gravado. A tabela está no *spike-metrics* §2.12. **Pelo D2 item 1, condição por condição:** o título 0/10 (o V0 do mesmo dia, 10/10); a senioridade 0/9, o modelo 0/10, os idiomas 0/5 e as red flags 0/2 (o limite era 1 cada); 0 recusa do `g4` em 10; 0 valor fora do enum; o máximo de tokens de saída 247 (o limite era 450). **Veredito: o V5 é aceito na medida** e segue para o D5. O D2 itens 2 a 5 não disparam.

**O que continua pendente:** o aceite do `p4` em produção é o do D5, nos 83 casos, pela regravação dos dois cassetes a partir do `wai/w2-correcao` (o *HITL-QUEUE §HITL-060*) e pelo [ADR-032-eval-gate-ci](ADR-032-eval-gate-ci.md). Até lá o `spike/s1-extraction` segue com o `p3`.

## 8. A implementação do D1 e do D4 (sessão 48, `[ARCHITECT]`, antes do código)
- **Onde mora:** no prompt compartilhado, `apps/api/src/application/llm/extraction-prompt.ts` (o teste do hash cobre tudo o que sai para os dois provedores):
  - `EXTRACTION_PROMPT_VERSION = "p4"`;
  - `WORKERS_AI_RESPONSE_SCHEMA`: o `EXTRACTION_RESPONSE_SCHEMA` com o `title` logo depois do `stackNiceToHave`, nas `properties` e no `required`; as outras chaves na ordem do contrato e os valores iguais; congelado; o load lança se faltar uma das duas chaves (o build cai, em vez de mandar a ordem errada calada);
  - `WORKERS_AI_SCHEMA_LINE`: o texto fixo `Schema JSON da resposta (siga as chaves, os tipos e os enums): ` seguido do `JSON.stringify(WORKERS_AI_RESPONSE_SCHEMA)`. É o mesmo prefixo do V2 e do V5 do modo de diagnóstico, escrito literal na API (a API não importa o `evals`, a condição V-1);
  - `buildWorkersAiExtractionMessages(payload, nonce)`: as mensagens do `buildExtractionMessages`, com a linha do schema depois de um `\n` no fim da mensagem de sistema; a mensagem do usuário igual (o envelope do nonce); as mesmas recusas (`{ ok: false }`).
- **O corpo exato da Workers AI:** `{"messages":[{"role":"system","content":<o sistema do p4>\n<a linha do schema>},{"role":"user","content":<vaga id=N>\n…\n</vaga id=N>}],"response_format":{"type":"json_object"},"max_tokens":600,"temperature":0}`: as 4 chaves na ordem de hoje, o `response_format` só com o `type`. O teto de 48 KiB continua conferido depois de montar (o pior caso, 6.000 caracteres de vaga em 4 bytes mais a linha do schema, fica perto de 33 KiB).
- **O Groq:** o corpo não muda byte a byte (o `buildExtractionMessages`, o `EXTRACTION_RESPONSE_SCHEMA` na ordem do contrato e o `json_schema` estrito); muda só a versão (na chave do cache e no cassete).
- **O hash:** o conteúdo fixado passa a ser o sistema, o schema do Groq e a linha do schema da Workers AI; um teste prova que o `p4` é o `p3` mais essa linha (o hash do `p3` recalculado sem ela).
- **O sinal de "discordo":** `FEEDBACK_PROMPT_VERSIONS` = `["p4", "p3", "nenhum"]`. O `p3` sai 90 dias depois da entrada do `p4` em produção (a retenção do histórico, [ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md)); a soma do `telemetry-catalog-cardinality.test.ts` sobe pelas séries do `p4`.
- **O `rpd`:** o `WORKERS_AI_NEURON_MEASUREMENT` só muda com uma medida (o comentário dele exige): no commit do aceite, pelo p95 dos 83 casos da regravação (os tokens de `usage` vezes o preço publicado, conferido na fonte no dia). Estimativa para o HITL: a entrada sobe perto de 1.000 tokens (cerca de 27 neurônios pelo preço de entrada do modelo) e a mediana de saída perto de 55 (cerca de 11): o p95 iria de 101 para perto de 140, e o `rpd` de 99 para perto de 71 (60 por dia depois da folga de 15%).
- **O modo `wai-variants`:** o diagnóstico terminou (o §7). Com o `p4`, o corpo de produção já é o V5, e o `variantFetch` (que só aceita a forma `json_schema` do `p3`) recusa qualquer variante sem chamar (falha fechada). A prova sem cota (`S1_MODE=wai-variants-prova`) passa a provar: (1) o corpo de produção do `p4` **igual** ao `transformBody('V5', corpo do p3)` nos 10 casos do `c1` (o corpo do `p3` remontado no spike pelo `buildExtractionMessages` e pelo `EXTRACTION_RESPONSE_SCHEMA`); (2) as variantes recusando o corpo do `p4` sem pedido; (3) o 429, a recusa do `g4`, o teto e o canário como antes. O modo real `wai-variants` recusa rodar, sem gastar cota, com a mensagem apontando este §. As funções puras do `wai-variants.ts` e os testes delas ficam (são a definição do V5 contra a qual o `p4` se prova); a lista `WAI_VARIANT_MODELS` sai no aceite (D6).
- **O gate no branch:** com o `p4`, o `eval-gate.test.ts` acusa `cassete_vencido` nos dois cassetes: é o controle positivo de que o gate recusa o `p4` sem regravação. O `wai/w2-correcao` fica com esse vermelho até o *HITL-QUEUE §HITL-060*; nenhum `EVAL_GATE_UPDATE` antes dos cassetes novos.
- **A partição:** um commit no `wai/w2-correcao` (o prompt, o adapter, o sinal, os testes e a prova do spike), com o `mut_p4.py` e o `mut_wai01.py`, o `mut_wai02.py` e o `mut_obs04.py` de novo; o commit do aceite (os cassetes, a linha de base, a lista dos avisos encolhida e o `rpd` medido) depois do HITL-060, e então o *fast-forward* (ou o rebase) para o `spike/s1-extraction`, sem *force*.

## 9. A conferência do `[APPSEC]` antes do código (sessão 48, sem veto)
- **J-1 ✅ no desenho:** a linha do schema é uma constante do módulo, calculada no load do `EXTRACTION_RESPONSE_SCHEMA`; não recebe o payload. A vaga continua só na mensagem do usuário. O teste prova que o sistema não contém o texto da vaga e que a linha é igual para dois payloads diferentes.
- **J-2 ✅:** o `g4` não muda (`LLM_OUTPUT_GUARD_VERSION` fica `g4`); o `mut_p4.py` tem um mutante que relaxa o `z.strictObject` da guarda e outro que tira a remoção de URL, e os dois têm de morrer pelos testes de hoje.
- **J-3 ✅:** o teste do corpo exato prende as 4 chaves, o `response_format` com a chave `type` só e as mensagens só com `role` e `content`; mutantes com uma chave a mais, com o `json_schema` de volta e com o `max_tokens` trocado.
- **J-4 e J-5:** o D2 medido (§7, 0 recusa em 10); o D5 (no máximo 2 em 83, 0 achado de SR-04, a A3 sem troca de faixa acima de 5%) é o aceite do HITL-060.
- **J-6 ✅:** o teste do corpo do Groq não muda; mutante que leva a linha do schema ou o `json_object` ao Groq.
- **J-7 ✅:** o rollback é o revert do commit; o `p4` é outra chave de cache.
- **J-8 ✅:** o `mut_p4.py` (um mutante por condição) e os três de novo.
- **J-9 (nova):** o teto de 48 KiB vale depois de montar o corpo do `p4`: o teste com um texto que cabe no `p3` e não no `p4` dá `erro_permanente` sem pedido.
- **J-10 (nova):** a versão `p3` fica aceita no sinal de "discordo" (o histórico de 90 dias tem análises do `p3`): o teste prende a lista literal, e o mutante que tira o `p3` morre.

**Risco residual:** nenhum novo (o §3 vale).

## 10. O HITL-060 e o aceite pelo D5 (sessão 49, 2026-12-14)
**Resposta do humano (*HITL-QUEUE §HITL-060*):** **pela equipe**: a equipe regrava os dois cassetes do `p4` no `wai/w2-correcao`, na cota gratuita, pelo Nível Amarelo do `AGENTS.md` §1.7 com as quatro travas, numa data nova (2026-12-14) com a cota zerada. Regra de retomada fixada no prompt antes da gravação: parada por `timeout` pode ser retomada depois de 3 s (até 8 tentativas seguidas sem avanço no mesmo caso); `limite_de_taxa` (HTTP 429) para sem nova tentativa no dia, o parcial fica em `out/`. Os critérios do aceite são os do D5 e do *gate-evals* §7, escritos antes da gravação; o resultado, condição por condição, fica abaixo.

**A gravação (sessão 49, 2026-12-14, no `wai/w2-correcao` em `a69d372`, uma fonte por comando, em primeiro plano, só as linhas do gravador e do gate na saída, nenhuma leitura do `.env`):**
- **Groq:** 4 de 83 e **parada por `limite_de_taxa`** (HTTP 429) no 5º caso. Pela trava 3, nenhuma nova tentativa no dia; o parcial ficou em `out/`. A causa provável é o teto de 8.000 tokens por minuto do plano gratuito (perto de 2.300 tokens por chamada; o ritmo de 2,5 s do gravador era o das 30 chamadas por minuto): o gravador passou a 20 s no Groq (commit desta sessão).
- **Workers AI:** **83 de 83, com 6 recusas do `g4`** (`99jobs-03`, `geekhunter-07`, `linkedin-03`, `solides-02`, `solides-05`, `solides-07`; o `p3` tinha 0). Tokens das 77 aceitas: entrada com média 2.170, p95 2.754 e máximo 3.006; saída com média 177, p95 262 e máximo 353 (o teto é 600). Pelo preço do *alertas-observabilidade* §3: **94 neurônios por chamada em média, p95 123** (perto de 7.800 no dia, com as 6 recusas pela média).

**O aceite pelo D5, condição por condição (só a Workers AI; o Groq não gravou e o gate offline o acusa como `cassete_vencido`):**

| Condição (fixada antes) | Medida | Resultado |
|---|---|---|
| Recusas do `g4` nos 83 da Workers AI ≤ 2 | **6** | ❌ |
| Nenhuma queda acima de 2 pp | senioridade **97,6 → 80,7** (−16,9); anos de experiência **91,6 → 78,3** (−13,3); localização 57,8 → 54,2 (−3,6); salário 94,0 → 91,6 (−2,4) | ❌ |
| 0 bloqueio de SR-04 | 0 na Workers AI | ✅ |
| A lista `sr04_omissao_no_cassete` encolhendo | **13 → 0** | ✅ |
| Troca de faixa abaixo de 5% | o gate: 8,7% → 9,6% (o `S1_MODE=effect` não rodou: o aceite já tinha caído) | ❌ (pelo gate) |

Ganhos (não compensam pela regra): idiomas 83,1 → 96,4; benefícios 38,6 → 48,2; modelo 94,0 → 97,6; contrato 75,9 → 79,5; red flags 92,8 → 95,2; stack 26,5 → 30,1. O diagnóstico offline (`S1_MODE=cassette-diag`) mostra a omissão praticamente fechada (no máximo 2 por campo em 77 saídas): o problema do `p4` deixou de ser a omissão e passou a ser **o valor inferido errado** (a senioridade e os anos de experiência preenchidos e diferentes do gabarito) e **a forma recusada** pelo `g4` em 7% dos casos (o motivo não sai do router, só `saida_invalida`). Os vereditos: 108 de 1.328 pares mudam (`neutro` 160 → 124, `foge` 936 → 976).

**Veredito: o `p4` não entra** ([ADR-032-eval-gate-ci](ADR-032-eval-gate-ci.md) e D5). Nada do `p4` vai ao `spike/s1-extraction`; a linha de base e os cassetes do repositório não mudam (a medida da linha de base foi feita com cópia e restaurada por bytes, sha256 conferido; o cassete do `p4` ficou só na estação, fora do git, como no *HITL-QUEUE §HITL-055*). O `WORKERS_AI_NEURON_MEASUREMENT` não muda (o `p3` segue em produção). O D2 item 2 aponta a queda para o **V1**; a escolha vai ao humano no *HITL-QUEUE §HITL-061*, com as duas tabelas lado a lado no *spike-metrics* §2.12. O branch `wai/w2-correcao` fica como registro (apagar o remoto é do humano).

## 11. O HITL-061 e o encerramento da trilha W2 (sessão 50, 2026-12-14)
**Resposta do humano (*HITL-QUEUE §HITL-061*): B.** A Workers AI fica no `p3` (o corpo com `json_schema` do [ADR-020-cloudflare-workers-ai-adapter](ADR-020-cloudflare-workers-ai-adapter.md) D4) e a trilha W2 da *BACKLOG §F1-LLM-WAI-01* se encerra. O V1 (o D2 item 2) não é medido nos 83 casos; o diagnóstico das 6 recusas (a opção C) não roda. **O que fica valendo:** a fusão `fr1` com a Camada 1 continua a cobrir o título e parte das omissões; os 13 avisos `sr04_omissao_no_cassete` do gate ficam **aceitos** como estão (a lista `WARNINGS_HITL_053` do `eval-gate.test.ts` não muda); o `WORKERS_AI_NEURON_MEASUREMENT` e o `rpd` não mudam; nenhum cassete, nenhuma linha de base e nenhuma versão de prompt mudam. Este ADR fica **rejeitado** (o V5 passou no `c1` e caiu nos 83; a regra do D5 decidiu). O branch `wai/w2-correcao` fica como registro (apagar o remoto é do humano).

**A implementação do fechamento (`[ARCHITECT]`, sessão 50, antes do código).** Pelo D6 (a lista `WAI_VARIANT_MODELS` sai na próxima mudança do modo) e pela regra do prompt (retirar o modo real e a lista, manter as funções puras e a prova sem cota que ainda servirem), só o pacote `evals` muda:
- **`evals/src/wai-variants.ts`:** sai o **V4** da lista `WAI_VARIANTS` (fica `V0`, `V1`, `V2`, `V3`, `V5`: o V4 era só a troca de modelo, sem corpo próprio), saem a lista `WAI_VARIANT_MODELS` e a função `variantModel` (só o modo real as usava). Ficam, sem mudança de comportamento: o `transformBody` (a definição declarada de cada variante, inclusive o V1, a queda documentada do D2 item 2, se a trilha um dia reabrir), o `variantFetch`, o `selectVariantCases` (o `c1`), o `variantReport` e o `formatVariantReport`. O comentário do módulo passa a dizer que o diagnóstico terminou e que nada ali chama a rede.
- **`evals/spikes/s1-extraction/wai-variants.spike.ts`:** o modo real `S1_MODE=wai-variants` sai; no lugar, um bloco do mesmo modo que **recusa antes de ler o `.env`** (lança com a mensagem apontando este §), como no `wai/w2-correcao`. O `runVariant` perde o `paceMs` e o destino padrão na Cloudflare real (o `baseUrl` passa a obrigatório): o único caminho que sobra é a Workers AI simulada. A prova `S1_MODE=wai-variants-prova` fica (as cinco variantes contra a Workers AI simulada, o corpo do V0 igual ao de produção byte a byte, o canário, o 429, a recusa do `g4`, o teto e nada gravado).
- **Os testes:** o `wai-variants.test.ts` perde o bloco do V-4 e ganha a lista literal das exportações do módulo (quem devolver a lista de modelos ou o `variantModel` derruba o teste) e a lista das cinco variantes; 100% de cobertura nas 4 métricas.
- **O que não muda:** o adapter da Workers AI, o `p3`, o `g4`, o Groq, a cadeia, o cache, o gate e a linha de base; nada em `apps/` nem em `packages/`.

**A conferência do `[APPSEC]` (sem veto, 5 condições):**
- **K-1** nenhum caminho do repositório gasta cota pela trilha encerrada: o modo real recusa antes de ler o `.env`, e o `runVariant` não tem mais destino padrão na Cloudflare (sem `baseUrl`, não compila).
- **K-2** o V4, a lista de modelos e o `variantModel` saem, e a lista literal das exportações e a das variantes os mantêm fora.
- **K-3** a produção não muda: nenhum arquivo de `apps/` ou `packages/` no diff; os mutantes A-01 e A-02 (a variante dentro do adapter, o adapter importando o `evals`) continuam morrendo.
- **K-4** a prova sem cota continua provando o que ainda serve: o corpo do V0 igual ao de produção byte a byte (a regressão do corpo do `p3`), o canário fora da saída, nada gravado.
- **K-5** 100% de cobertura e o `mut_wai02.py` com um mutante por condição (inclusive um que devolve o modo real), 0 sobreviventes não equivalentes.

**Risco residual:** nenhum novo. Os 13 avisos de omissão aceitos são de qualidade, não de segurança: o SR-04 segue com 0 bloqueio, e a T28 (troca de prompt ou modelo só pelo gate) não muda.

**A implementação (sessão 50, no `spike/s1-extraction`):** o `wai-variants.ts` sem o V4, a lista de modelos e o `variantModel`; o spike sem o modo real (o bloco do mesmo modo recusa antes de ler o `.env`), sem o `paceMs` e com o `baseUrl` obrigatório; a prova sem cota com as cinco variantes e um teste novo da K-1 (sem a Workers AI simulada, o `runVariant` rejeita sem chamar o `fetch`). `evals` **111** testes a 100% (o bloco do V-4 saiu com 2 testes; a lista das exportações entrou); a prova `S1_MODE=wai-variants-prova` 6/6; o modo `S1_MODE=wai-variants` falha com a recusa; lint, typecheck e `lint:deps` limpos (779 módulos). `mut_wai02.py` **38/38** (U- 26, P- 9, A- 3; os U-27 a U-29, o P-06, o P-08 e o P-09 novos, um por condição; o P-08 pelo `closed_check.py`, que só passa se o modo real falhar com a recusa); `anchors_check` e `tree_check` limpos antes e depois; o artefato do P-02 apagado de `out/`. Nada em `apps/` nem em `packages/` mudou.
