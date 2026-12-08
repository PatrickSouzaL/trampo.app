# S-1: extração com provedores reais (spike descartável)

Mede a Camada 2 (ADR-001 §5.5) nos 83 casos do golden dataset `gd1`, com o prompt `p1` e o `LlmOutputGuard` `g2`
reais: Groq `openai/gpt-oss-20b` (chamada própria, porque o adapter espera o S-1) e Cloudflare Workers AI pelo
adapter do ADR-020. O plano é estratificado (decisão do humano em 2026-10-24): 6k nos 83 casos e 4k/8k só onde o
orçamento muda o texto enviado.

## Rodar

```bash
S1_MODE=plan   pnpm --filter @trampo/evals spike:s1 --silent=false   # sem rede: plano e prova do avaliador
S1_MODE=smoke  pnpm --filter @trampo/evals spike:s1 --silent=false   # 1 chamada por provedor
S1_MODE=run    pnpm --filter @trampo/evals spike:s1 --silent=false   # o plano inteiro, retomável
S1_MODE=report pnpm --filter @trampo/evals spike:s1                  # sem rede: refaz out/s1-metrics.json
S1_MODE=diag   pnpm --filter @trampo/evals spike:s1 --silent=false   # refaz em memória as saídas que o guard recusou
S1_MODE=effect pnpm --filter @trampo/evals spike:s1 --silent=false   # sem rede: efeito da stack do p3 na nota (A3), em out/s1-effect.json
S1_MODE=noise S1_PROVIDERS=groq S1_GROQ_VARIANT=nao_estrito pnpm --filter @trampo/evals spike:s1 --silent=false   # A4: o p3 repetido (31 chamadas), em out/s1-noise.p3-g4.jsonl
S1_MODE=cassette S1_PROVIDERS=groq S1_HITL=HITL-053 pnpm --filter @trampo/evals spike:s1 --silent=false   # HITL-053: o cassete do gate de evals (ADR-032 D6), retomável
S1_MODE=cassette-diag pnpm --filter @trampo/evals spike:s1 --silent=false   # sem rede: o cruzamento do spike-metrics §2.12 num cassete (S1_CASSETTE=<arquivo>)
S1_MODE=wai-variants-prova pnpm --filter @trampo/evals spike:s1 --silent=false   # sem rede: as variantes V0 a V4 contra a Workers AI simulada
S1_MODE=wai-variants S1_VARIANT=V1 S1_HITL=HITL-055 pnpm --filter @trampo/evals spike:s1 --silent=false   # HITL-055 Passo B: uma variante nos 10 casos do c1 (gasta cota)
```

O modo `cassette` (`cassette.spike.ts`) usa o adapter **de produção**, o router de produção com o `g4` e o payload do
funil dos evals, e grava `evals/gate/cassettes/<fonte>.json` só com os 83 casos; o progresso fica em `out/`. Só pelo
runbook `gate-evals` (gasta cota). Desde a F1-LLM-WAI-01 W1 o cassete gravado é a versão 2: cada saída aceita leva os
três contadores da guarda e os tokens de saída (só inteiros); o gate lê a 1 e a 2.

O modo `cassette-diag` (`cassette-diag.spike.ts`, sem rede e sem cota) cruza, por campo, a forma no schema enviado, a
omissão na saída aceita e o tamanho do texto; na versão 2, também os contadores da guarda e os tokens. Só nomes de campo
e números; o controle positivo roda antes (o gabarito sem omissão e um campo apagado à mão acusado).

O modo `wai-variants` (`wai-variants.spike.ts`, F1-LLM-WAI-01 W2, ADR-020 §11 emenda da sessão 45) roda uma variante
(`S1_VARIANT`: V0 o corpo atual, V1 o `title` depois da stack, V2 o `json_object` com o schema no prompt, V3 os enums
descritos no prompt, V4 outro modelo da lista fechada pela `CLOUDFLARE_WORKERS_AI_MODEL`) nos 10 casos do critério `c1`
(`evals/src/wai-variants.ts`), com o adapter e o router de produção: o `variantFetch` só troca o corpo pelo da variante.
Nada é gravado (nem cassete, nem parcial); a saída é a tabela por campo e a linha da guarda e dos tokens. Antes de gastar,
o modo roda a prova da própria variante contra a Workers AI simulada; o `wai-variants-prova` roda as cinco.

`S1_PROVIDERS=groq` (ou `cloudflare_workers_ai`) limita a um provedor; `S1_MAX_ITEMS` limita as chamadas.
`S1_GROQ_VARIANT=nao_estrito` manda o `json_schema` sem `strict`, e `S1_ONLY=json_validate_failed` roda só os itens que o
Groq estrito recusou (no arquivo do p1). `S1_BUDGETS=6000` limita os orçamentos (as rodadas de aceite do `p2` e do `p3`
não refazem a varredura de 4k/8k). Aceite do `p3`/`g4` (ADR-020 §8.4), numa sessão com a cota do Groq zerada:
`S1_MODE=run S1_BUDGETS=6000 S1_GROQ_VARIANT=nao_estrito`, com saída em `out/s1-results.p3-g4.jsonl`. O relatório traz, além de cada variante, o Groq `composto`: a linha estrita aceita mais a
`nao_estrito` onde o estrito foi recusado. As chaves
saem só de `apps/api/.env` (`GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` e, opcional,
`CLOUDFLARE_WORKERS_AI_MODEL`), sem passar pelo `process.env`.

## Peças

| Arquivo | O quê |
|---|---|
| `env.ts` | Lê só as quatro variáveis do spike do `.env`; nunca imprime valor. |
| `cases.ts` | Casos, micro-payload (`n1` + `sel1` em 4k/6k/8k) e o plano estratificado. |
| `providers.ts` | Groq com `json_schema` estrito, `reasoning_effort: low` e sem `tools`; Workers AI pelo adapter real com `fetch` instrumentado (status, cabeçalhos de lista fechada, código de erro). |
| `runner.ts` | Percorre o plano, aplica o guard, mede o JSON cru, procura o canário e dá ritmo pelos cabeçalhos; para no teto diário. |
| `score.ts` | Métricas por campo do golden-dataset-spec §8.1 e §8.2 (aliases do `td1`, dobra de cidade do ADR-002). Stack com a equivalência de nome do HITL-031 3A, nos dois lados: prefixo de fornecedor (só se sobrarem 4 ou mais caracteres e não for nome genérico), AWS ≡ Amazon, versão no fim (major de 1 ou 2 dígitos) e sufixo de implantação. |
| `report.ts` | Agrega todas as versões em `out/s1-metrics.json`, inclusive o Groq `composto`, o gate do `gd2` (golden-dataset-spec §8.2) por grupo, a comparação com o `p1` (tokens de entrada pareados por caso, teto de +400) e, em `previousComparisons`, o §8.3 **pareado**: cada versão contra a anterior gravada, só nos casos com fatos nas duas, com os ids dos casos que trocaram por campo, `regressionChangedCases` (a amostra da A4) e `noise` vazio até a A4. Lê os contadores do `g3` e do `g4`. Com o `s1-noise.p3-g4.jsonl` (A4), `noise` traz por campo a taxa de troca na amostra e o ruído em pp (a métrica pareada com a repetição no lugar do original), o veredito vira `regressao` ou `ruido`, e `emptyStackRecheck` diz se a stack vazia da A3 se repete. |
| `diag.ts` | `S1_MODE=diag`: issues do Zod (caminho, código e valor só com forma de enum) e o guard simulado sem os itens fora do enum, em `out/s1-diag.json`; não grava linha no JSONL. |
| `effect.ts` | `S1_MODE=effect` (Trilha A3, HITL-031 1A): o `ScoringEngine` real (`se1`) com os fatos do gabarito e com só a stack trocada pela do Groq `p3`/`g4`, nas 8 personas do S-4 (`UserCriteria` validado), mais o pior caso fora do gate; grava só ids, enums e números. |
| `store.ts` | `out/s1-results.<prompt>-<guard>.jsonl` (um arquivo por versão, com `promptVersion` e `guardVersion` em cada linha), sem texto de vaga nem saída bruta. A repetição da A4 vai para `out/s1-noise.<prompt>-<guard>.jsonl`, fora do agregado. A rodada do `p1`/`g2` está arquivada em `s1-results.p1-g2.jsonl`. |

## Limites conhecidos

- O maior texto normalizado do `gd1` tem 5.602 caracteres: em 8k o payload é idêntico ao de 6k em todos os casos, e
  4k só muda o texto em 9. A varredura de orçamento não prova nada acima de 6k.
- T4 é aproximado: conta termos de stack fora do gabarito e das alternativas nos casos de negação. O gabarito não lista os
  termos negados, então no gate do `gd2` o T4 dá `revisar` (com os termos), e a revisão manual fica na spike-metrics.
- Neurônios da Workers AI são calculados pelo preço publicado do Llama 3.3 70B, não lidos da API (que não os devolve).
- `out/` guarda os fatos saneados (inclusive `title` e `city`) para repontuar sem cota; é ignorado pelo git. O relatório
  de antes da equivalência de nome (A2) está em `out/s1-metrics.pre-a2.json`.
- A equivalência de nome é só de forma: ela não junta sinônimo sem prefixo em comum, e a sigla curta de fornecedores
  distintos fica separada ("AWS CLI" e "Azure CLI").
