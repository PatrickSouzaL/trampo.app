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
- **Limites aceitos:** a busca diferenciava acentos (resolvido na D5, sem migration) e só acha o que foi guardado com o aceite do cargo e da empresa.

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

## D5. A busca que ignora acentos (sessão 60)

Emenda da D1, sem migration. O `ilike` deu lugar ao `imatch` do PostgREST (o `~*` do Postgres), com o padrão montado só pelo servidor.

- **A classe por letra:** as famílias `aáàâã`, `eéê`, `ií`, `oóôõ`, `uúü` e `cç`, numa lista fechada no código. "analise" acha "Análise", e "análise" acha "Analise".
- **O escape tem duas camadas:** a barra em todo metacaractere de regex (`\ ^ $ . | ? * + ( ) [ ] { }`) e a citação do PostgREST (a barra e as aspas). O valor continua sempre entre aspas.
- **O `*` ganhou literal:** o PostgREST só o troca no `like` e no `ilike`. A busca por `C*` deixou de achar `C#` (o limite aceito na D1 caiu).
- **O custo:** nenhum quantificador, grupo nem alternativa sai do texto, que tem no máximo 60 caracteres. Medido num Postgres em WASM (PGlite, versão 19, fora do repositório): o pior padrão contra 5.000 linhas de 300 caracteres levou cerca de 0,2 s, contra 0,05 s do `ilike`. Uma pessoa tem no máximo 90 dias de análises, e o filtro pelo dono vem antes.
- **O tamanho do pedido:** a letra acentuada custa 6 bytes na URL, em duas colunas. A busca de 60 vogais dá cerca de 3,8 KB; um teste trava o pedido inteiro abaixo de 6 KiB.
- **Provas:** todo ASCII imprimível acha só a si mesmo; todo trio de caracteres especiais volta literal; Mutação Dirigida com 18 de 18 mortos. O `test:db` ganhou os casos com e sem acento e os metacaracteres, **a provar no job `db` do próximo PR** (a versão 17 do Supabase não foi medida na estação).

## D6. Comparar duas análises (sessão 60)

Sem migration, sem JS de cliente e sem cota.

- **A rota:** `GET /v1/account/analyses/pair?a=<uuid>&b=<uuid>`, classe `historico`, `no-store`. Os dois códigos são UUID e diferentes. A leitura usa o JWT da pessoa, a RLS e o filtro pelo dono, com `id=in.(a,b)`.
- **Uma resposta só:** o código de outra conta, o apagado e o inventado dão `pair: null`, sem dizer qual dos dois faltou. A falha do banco é 503, nunca "não encontrada". Com o histórico desligado, nada é lido.
- **A escolha:** caixas de seleção na tabela, ligadas pelo atributo `form` a um formulário `GET` fora dela. Só o parâmetro `analise` é lido. Zero, uma ou mais de duas vagas viram orientação na tela, sem chamar a API. O código fora da forma dá a mesma tela do inexistente.
- **A tela:** nota, veredito e cada critério lado a lado. A diferença aparece em texto ("Diferente"), não só na cor. Um critério difere pelo resultado ou pelo peso. Se só uma das vagas o guardou, a outra diz "Não guardado", sem destaque.
- **`[APPSEC]`:** sem veto. O endereço leva só códigos aleatórios de análise, que não abrem nada sem a sessão do dono.
- **Limite aceito:** a escolha vale dentro de uma página da lista; os filtros juntam vagas de páginas diferentes.
- **Provas:** Mutação Dirigida com 20 de 20 mortos (11 na API, 9 no portal). O isolamento entre contas contra o PostgREST real só roda no job `db` do próximo PR.
