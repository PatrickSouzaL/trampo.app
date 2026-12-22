---
tipo: adr
id: ADR-040
titulo: "O histórico como ferramenta: filtros e busca, o painel de resumo, a planilha CSV e a exportação em streaming"
status: aceito
aprovacao: "Pedido pelo humano no next-step.md da sessão 59 (Etapa 3), dentro dos limites que ele fixou: nenhuma migration, nenhum JS de cliente e só o JWT do usuário."
data: 2026-12-22
decisores: ["[ARCHITECT]", "[APPSEC]", "[SCRIBE]", "humano (next-step da sessão 59)"]
escopo: "O portal e duas rotas de leitura da API. O banco, o LLM, o funil, a nota e a extensão não mudam."
relacionados: ["[ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md)", "[ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md)", "[ADR-037-history-score-detail-and-job-identity](ADR-037-history-score-detail-and-job-identity.md)", "[threat-model](../threat-model.md)"]
---

# ADR-040: o histórico como ferramenta

## D1. Filtros e busca na rota que já existe

`GET /v1/account/analyses` ganha `verdict` (enum fechado) e `q` (2 a 60 *code points*, já normalizada: NFKC e espaço simples). No portal, `veredito` e `busca`, num formulário `GET` nativo.

- **O escape tem duas camadas, nesta ordem:** o LIKE (a barra invertida, `%` e `_`) e a citação do PostgREST (a barra e as aspas). O valor vai sempre entre aspas, então vírgula e parênteses são texto.
- **O `*` não tem literal possível:** o PostgREST o troca por `%` depois de ler as aspas. Ele vira `_`, um caractere qualquer. A busca por `C*` também acha `C#`: sobra resultado, nunca escapa do dono.
- **Com o cursor:** um `and` explícito com as duas alternativas. Dois `or` soltos não caberiam na mesma consulta.
- **O dono:** o filtro `user_id=eq.` e a RLS continuam. O filtro só escolhe entre as linhas dele.
- **Limites aceitos:** a busca diferencia acentos (tirar isso pede uma extensão do banco, uma migration) e só acha o que foi guardado com o aceite do cargo e da empresa.

## D2. O painel

`GET /v1/account/analyses/summary`, na classe `historico`: o total, a média, a contagem por veredito e, por critério, quantas vezes faltou e quantas a vaga não informou. Uma leitura só, das 1.000 análises mais novas, com três colunas (`verdict`, `score`, `score_detail`). Nenhum id, data, cargo, empresa ou link sai do banco. O critério com peso "ignorar" não conta. A falha é "indisponível", nunca zero, e não derruba a `/conta`.

## D3. A planilha

`POST /conta/analises/planilha`, com as barreiras da exportação (`Origin` exato, `Sec-Fetch-Site`, sem `GET`) e a mesma leitura e o mesmo limite dela. Separador `;` e BOM, para o Excel em português. O cargo e a empresa são texto de terceiro: a célula que começa por `=`, `+`, `-`, `@`, tabulação ou quebra de linha, também depois de espaços, ganha um apóstrofo (CWE-1236). O link passa de novo pelo `safeJobHref`.

## D4. A exportação em streaming (fecha o QA-05)

A documentação da Vercel (conferida em 2026-12-22, vercel.com/docs/functions/limitations): a resposta de uma função tem teto de **4,5 MB**, menos a que vai em *streaming*; acima dele, 500 `FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE`. O teto da exportação é 24 MiB, então o risco do QA-05 era real. O arquivo agora sai em pedaços de 64 KiB, e só depois de lido inteiro e conferido pelo contrato: nunca um arquivo pela metade. Provado no `next start` com um JSON acima de 4,5 MB. **Na Vercel de verdade, não medido.**

## Efeitos

- **Privacidade:** a busca viaja no endereço. O registro da API não a guarda, e o de pedidos do Cloud Run está excluído (ADR-030, condição 19), mas os da Vercel e do Supabase podem guardar pelo prazo de cada um. A `/privacidade` diz isso.
- **Ordem do deploy:** entre o merge e a aprovação do deploy da API, o portal novo fala com a API de antes. O painel diz "indisponível" e o filtro diz "endereço não vale"; o histórico sem filtro funciona.
- **Provas:** testes da API, do contrato e do portal; Mutação Direcionada com 33 de 33 mortos; o escape contra o PostgREST real só no job `db` do próximo PR.
