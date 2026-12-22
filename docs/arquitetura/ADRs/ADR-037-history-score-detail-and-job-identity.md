---
tipo: adr
id: ADR-037
titulo: "O detalhe da nota e a identificação da vaga no histórico (HITL-067 B): o resumo por dimensão só com enums e a empresa pelo DOM, o cargo e a URL saneada ao lado da análise"
status: aceito
aprovacao: "Aceito no HITL-068 (sessão 57, 2026-12-21): aval_adr037 sim, cargo A, url A, consentimento A, residual_T73 sim (todas as recomendações da equipe); a §8 registra o aceite e o que cada escolha fixa. O humano escolheu `detalhe B` e `identificacao B` no HITL-067 (sessão 56), com a empresa por extração determinística no DOM e a URL saneada, sem mexer no `p3` nem regravar cassetes. As fatias 1 e 2 na sessão 57."
data: 2026-12-21
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)", "[SCRIBE]", "humano (HITL-068)"]
escopo: "O que o histórico das análises guarda por linha (o resumo da nota por dimensão; a empresa, o cargo e a URL da vaga), como a extensão os obtém e saneia, a migration, o contrato, a API, o portal, a exportação e a exclusão, a /privacidade e a listagem da loja. O texto da vaga, o funil, o p3, o g4, os cassetes e a nota não mudam."
substitui: "o D-F2-4 A do [ADR-034-phase2-opening](ADR-034-phase2-opening.md), só na parte 'o servidor continua sem URL, título e empresa' (a desduplicação e o textHash seguem fora do servidor)"
relacionados: ["[ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md)", "[ADR-034-phase2-opening](ADR-034-phase2-opening.md)", "[ADR-018-postgres-schema-rls-and-criteria](ADR-018-postgres-schema-rls-and-criteria.md)", "*ADR-024-extension-capture*", "[ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md)", "[ADR-010-log-allowlist-and-telemetry](ADR-010-log-allowlist-and-telemetry.md)", "[ADR-012-report-composer](ADR-012-report-composer.md)", "[ADR-025-side-panel-ui](ADR-025-side-panel-ui.md)", "[threat-model](../threat-model.md)", "[contratos-zod](../contratos-zod.md)", "*privacidade-provedores*", "*loja-extensao*"]
---

# ADR-037: o detalhe da nota e a identificação da vaga no histórico (HITL-067 B)

> **Numeração:** o próximo número livre depois do [ADR-036-live-fx-rates](ADR-036-live-fx-rates.md) ([ADR-034-phase2-opening](ADR-034-phase2-opening.md) D4). O D-F2-4 do ADR-034 já dizia que "o painel unificado com título e empresa no servidor só por ADR próprio, com base legal, retenção e entrada na exportação e na exclusão": este é esse ADR. **Aceito na sessão 57** (*HITL-QUEUE §HITL-068*); a §8 corrige o que a leitura do código mostrou e fixa as escolhas.

## 1. Contexto

- **O pedido** (*HITL-QUEUE §HITL-066*, 1ª rodada, itens 3 e 4): ver no histórico do portal quais critérios geraram a nota, e o cargo, a empresa e o link de cada vaga analisada. No *HITL-QUEUE §HITL-067* (sessão 56), o humano escolheu **`detalhe B`** (um resumo sem texto da vaga no histórico) e **`identificacao B`** (no servidor, ao lado da análise), contra a recomendação da equipe (`detalhe A`, `identificacao A-sessao` ou `nada`), com duas condições: a **empresa por extração determinística no DOM** e a **URL saneada**, sem mexer no prompt `p3` nem regravar os cassetes do `gd1`.
- **O que existe hoje** ([ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md)): a linha de `public.analyses` guarda o id, o dono, a data, a nota, o veredito, o caminho da decisão, as versões das peças e a avaliação (em `analysis_feedback`); RLS forçada, só o dono lê; o gatilho `before insert` força o `created_at` e o teto de 100 por 24 h; a retenção de 90 dias pelo `pg_cron`; a gravação só com a opção ligada (`enable_analysis_history`, o consentimento do [ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) §7). O texto, a URL, o título e a empresa **nunca** vão ao servidor (o D-F2-4 A; a `/privacidade` e o `listing.json` `l1` dizem isso).
- **O que o relatório já tem:** a composição por dimensão do `rc1` ([ADR-012-report-composer](ADR-012-report-composer.md)): cada dimensão do enum `ScoreDimension`, o resultado (`DimensionOutcome`) e o peso que o critério do usuário deu; o `title` da vaga vem do `JobFacts` (extraído pelo LLM ou pelo fallback determinístico, já passado pelo `g4`, que remove URLs dos campos de texto).
- **A nuance do dono (o [ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) D2):** o usuário tem o próprio JWT e a chave *publishable* é pública: tudo o que a API grava com o JWT dele, ele também pode gravar direto no PostgREST. Então **toda regra que protege a tela tem de valer no banco** (`check`), não só na API.

## 2. Decisão (proposta)

### D1. O detalhe da nota (`detalhe B`): uma coluna `score_detail` só com enums
- **A coluna:** `public.analyses.score_detail jsonb null`, preenchida pela API a partir do relatório que ela mesma compôs (nunca de um campo do pedido). A forma é um *array* de no máximo **9** itens (o tamanho do enum `ScoreDimension`; corrigido na §8), cada um `{ "dimension": <ScoreDimension>, "outcome": <DimensionOutcome>, "importance": <AppliedImportance> }`, só valores dos enums do contrato. Nenhum texto livre, nenhum número da vaga (nem o salário, nem a localização), nenhum motivo em prosa: o portal monta a frase a partir dos enums, pelo catálogo de textos (como o painel faz).
- **No banco:** `check (score_detail is null or (jsonb_typeof(score_detail) = 'array' and jsonb_array_length(score_detail) <= 9 and octet_length(score_detail::text) <= 1024))` e uma função `immutable` `public.score_detail_valid(jsonb)` que confere cada item contra as listas fechadas (as mesmas do contrato, conferidas por um teste do job `db` que compara o SQL com o Zod). O que o dono gravar direto e for fora da forma é recusado pelo `check`.
- **No contrato:** `ScoreDetailSchema` em `packages/contracts` (`z.strictObject`, enums, uma linha por dimensão; o teto de 9 vem da unicidade, §8), o item do histórico (`AnalysisHistoryItemSchema`) ganha `scoreDetail: ScoreDetailSchema.nullable()`. O [contratos-zod](../contratos-zod.md) regenerado.
- **Por quê não o relatório inteiro:** o relatório tem texto derivado da vaga (os motivos, o título, os requisitos); guardar só os enums mantém o histórico sem conteúdo da vaga, que é o ponto do D-F2-4.

### D2. A empresa (`identificacao B`): extração determinística no DOM, com a mesma higiene da captura
- **Onde:** nos extratores da captura (o content script, mundo `ISOLATED`, sob clique; *ADR-024-extension-capture*), um campo novo `empresa` lido por **seletor fixo por plataforma** (LinkedIn, Gupy, Sólides; no extrator genérico, só os metadados estruturados da página, `JobPosting.hiringOrganization.name` do JSON-LD, quando existirem), **com o mesmo filtro de elementos ocultos** da regra anti-injeção (o `display:none`, a opacidade, o recorte, o contraste etc.). O LLM nunca vê nem produz este campo; o `p3`, o `g4` e os cassetes não mudam.
- **As versões:** mudança de comportamento dos extratores troca a versão de cada um (`li2` → `li3`, `gu1` → `gu2`, `so1` → `so2`, `ge1` → `ge2`), com fixtures sintéticas novas no `test:browser` (a empresa visível lida; a escondida ignorada; a ausente dá `null`).
- **A higiene (no SW, antes de qualquer envio, e de novo na API e no banco):** NFKC; sem caracteres de controle nem de formatação invisível (Cc, Cf, os bidirecionais); espaços colapsados; de 1 a **120** *code points*; recusado (vira `null`) se `containsUrlLike`, se tiver e-mail ou telefone (as máscaras do `n1`), ou se sobrar vazio. Falha fecha em `null`: a análise segue sem a empresa.

### D3. O cargo
- **D-37-1 (escolha do humano):** **A (recomendada)** o `title` do `JobFacts` que o relatório já mostra (já passou pelo `g4`, sem URL; a API o tira do relatório que compôs, nunca do pedido), com a mesma higiene do D2 e o teto de **160** *code points*; **ou B** o título pelo DOM, no mesmo extrator da empresa (mais uma versão de extrator; o título do DOM pode diferir do que o relatório mostra). A A não muda nada no cliente; a B dá um título mais fiel à página, mas é outro campo vindo do cliente.

### D4. A URL saneada
- **Quem saneia:** o SW, a partir do `tab.url` da aba capturada (que ele já conhece pelo `activeTab`; o content script não manda a URL), e de novo a API e o banco.
- **As regras (falha fecha em `null`):** só `https:`; sem `userinfo`; porta só a padrão; sem fragmento; o *host* tem de estar na **lista fechada das plataformas com extrator dedicado** (`D-37-2`, abaixo); o caminho e a *query* reduzidos à **forma canônica da vaga por plataforma** (por exemplo, a vaga do LinkedIn vira `https://www.linkedin.com/jobs/view/<id numérico>/`; os parâmetros de rastreamento, `utm_*`, `trk`, `refId`, `trackingId`, `gclid`, `fbclid` e qualquer outro fora da lista da plataforma, caem); recusada a URL cujo caminho seja um redirecionador conhecido (`/redir`, `/url`, `/out`, `/away`) ou cuja *query* carregue outra URL; o esquema `javascript:`, `data:`, `blob:`, `file:` e qualquer outro diferente de `https:` nunca passa; teto de **300** caracteres.
- **D-37-2 (escolha do humano):** **A (recomendada)** só as plataformas com extrator dedicado (o genérico guarda `null`), o que fecha o *phishing* pela lista; **ou B** qualquer `https:` no genérico, só com a origem e o caminho (sem *query*), o que guarda URL de qualquer site.
- **No banco:** `check (job_url is null or (job_url ~ '^https://[a-z0-9.-]+/[^\s]*$' and length(job_url) <= 300))` e o *host* conferido contra a mesma lista por uma função `immutable` (o teste do job `db` compara com a lista do contrato).
- **No portal:** o link só se a URL passar de novo pela mesma conferência na hora de renderizar; `rel="noopener noreferrer nofollow"`, `referrerpolicy="no-referrer"`, `target` sem `_blank` (a navegação na mesma aba evita o `window.opener`); o texto do link é o cargo (ou "Abrir a vaga"), nunca a URL crua. Nenhum `dangerouslySetInnerHTML`; a CSP do portal não muda (o link é navegação, não recurso).

### D5. O transporte e o armazenamento
- **O contrato do pedido:** o `AnalyzeRequestSchema` ganha `identificacao: z.strictObject({ empresa: …nullable(), url: …nullable() }).optional()`, com os tetos e as regras do D2 e do D4 no Zod (a borda revalida). **O SW só manda a `identificacao` com o histórico ligado** (o SW já sabe a opção pelo consentimento); sem a opção, nada sai do navegador. O cargo (D-37-1 A) não viaja: a API o tira do relatório.
- **A migration** (uma nova, depois da `20261128150000_analysis_history_consent.sql`): `alter table public.analyses add column score_detail jsonb, add column job_company text, add column job_title text, add column job_url text`, com os `check` do D1, D2 (`length(job_company) <= 120`, sem controle por `~ '*:cntrl:*'`), D3 (`<= 160`) e D4; os *grants* e a RLS iguais (só o dono, forçada); o gatilho de 24 h e a retenção de 90 dias valem para as colunas novas sem mudança (a linha inteira some). Nenhuma coluna nova em índice.
- **A API:** o gravador do histórico ([ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) §7.5) grava as 4 colunas com o mesmo JWT do usuário; a leitura do histórico (`GET /v1/account/analyses`) as devolve no item.
- **O log:** nenhum dos 4 campos entra no log nem na telemetria (a *allowlist* do [ADR-010-log-allowlist-and-telemetry](ADR-010-log-allowlist-and-telemetry.md) não ganha chave; um teste prende).

### D6. O consentimento, a /privacidade, a loja, a exportação e a exclusão
- **D-37-3 (escolha do humano):** **A (recomendada)** uma versão nova do consentimento do histórico (o texto passa a dizer que guarda o cargo, a empresa e o link da vaga por 90 dias): quem já tinha a opção ligada continua com o histórico de antes (sem as colunas novas) até aceitar a versão nova no portal; **ou B** as colunas novas valem para quem já ligou, só com o aviso na `/privacidade`. A A é a leitura mais segura da LGPD (finalidade e transparência para dado novo); a B não pede nada a ninguém.
- **A `/privacidade`:** a seção do histórico passa a listar o cargo, a empresa, o link e o resumo da nota, a finalidade (o próprio usuário reencontrar a vaga), a retenção (90 dias), a base legal (o consentimento da opção do histórico) e o caminho de exclusão.
- **O `listing.json` `l1` → `l2`:** a declaração de dados da loja passa a incluir o histórico de navegação limitado às páginas de vaga analisadas com o histórico ligado (a categoria da loja para URL de página visitada), com o mesmo "não vendemos, não usamos para outra finalidade"; a versão nova muda o `build:loja` e o teste da listagem.
- **A exportação** ([ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md)): o JSON exportado ganha as 4 colunas em cada análise (o teste do `export.db.test.ts` confere). **A exclusão:** a `delete_own_account()` já apaga as linhas de `analyses` do dono (as colunas vão junto); o teste confere as colunas novas.
- **[ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) e [ADR-034-phase2-opening](ADR-034-phase2-opening.md):** emendas curtas apontando para este ADR (o D-F2-4 A substituído só na parte da URL, do título e da empresa; a desduplicação e o `textHash` seguem fora do servidor).

## 3. A ameaça nova (para o [threat-model](../threat-model.md) depois do aval)

- **T73 (a T72 ficou reservada pelo [ADR-036-live-fx-rates](ADR-036-live-fx-rates.md), rejeitado): a busca de emprego ligada à conta.** O cargo, a empresa e a URL de cada vaga analisada, com a data, revelam o que a pessoa procura e quando (o empregador atual, a troca de área). Vetores: RLS falha ou *grant* errado (outro usuário lê); vazamento pela exportação (o arquivo baixado); log ou telemetria com os campos; o banco comprometido; a URL guardada como vetor de *phishing* ou *open redirect* no portal; o texto da empresa como *XSS* armazenado (o dono grava direto no PostgREST). **Mitigações:** a RLS forçada e os testes do job `db` com dois usuários; o *opt-in* com consentimento versionado (D-37-3); os 90 dias; nenhum campo no log (teste); os `check` do banco iguais às regras do cliente e da API; a lista fechada de *hosts* e a URL canônica (D4); o React só com texto; a exclusão e a exportação provadas. **Residual:** quem tem o banco (o Supabase) lê o que a pessoa guardou nos últimos 90 dias; aceito só com o aval do humano (Nível Vermelho), linha nova na §9.
- **SR-35 (novo requisito, depois do aval):** "nenhum dado de identificação da vaga sai do navegador sem o histórico ligado na versão vigente do consentimento; todo campo dela tem teto, lista fechada ou forma canônica, conferidos no cliente, na borda e no banco".

## 4. Auditoria do `[APPSEC]` (sem veto ao desenho; as condições valem para a implementação)

1. O LLM nunca vê nem produz a empresa nem a URL; o `p3`, o `g4` e os cassetes intactos (um teste do `evals` confere que o *gate* do `gd1` não muda).
2. A empresa passa pelo filtro de elementos ocultos (a regra anti-injeção) e pela higiene do D2 no SW, na borda (Zod) e no banco (`check`).
3. A URL vem do `tab.url` no SW, nunca do content script nem da página; só `https:`, a lista fechada e a forma canônica; o redirecionador e a URL dentro da *query* recusados; um teste de propriedade (`fast-check`) gera URLs hostis (esquemas, `userinfo`, IDN, `%2F`, barras invertidas, `@`, portas) e confere que nada fora da forma passa.
4. Nada sai do navegador sem o histórico ligado na versão vigente (D5 e D-37-3); o teste do SW confere os dois lados.
5. O `score_detail` só com enums e no máximo 9 itens, montado pela API do relatório que ela compôs; o banco recusa outra forma.
6. Nenhum dos campos no log nem na telemetria; um teste da *allowlist*.
7. O portal renderiza só texto, o link com a conferência de novo na hora, `rel` e `referrerpolicy` fechados, sem `target="_blank"`; a CSP intacta.
8. A exportação e a exclusão com as colunas novas, provadas no job `db`.
9. A `/privacidade` e o `listing.json` `l2` mudam **antes** do *deploy* que grava as colunas (a ordem das fatias).
10. Mutação Direcionada em cada condição (o saneador da URL, a higiene da empresa, os `check`, o portão do consentimento no SW).

## 5. Fatias (depois do aval)
1. O contrato (`ScoreDetailSchema`, a `identificacao` do pedido, o item do histórico) e o [contratos-zod](../contratos-zod.md).
2. A migration com os `check` e as funções, e os testes do job `db` (dois usuários, o dono gravando fora da forma, a exportação, a exclusão).
3. A API (o gravador, a leitura, o log).
4. A extensão (os extratores com as versões novas e as fixtures; o saneador da URL no SW; o portão do consentimento).
5. O portal (a coluna do histórico, o link, o detalhe) e a `/privacidade`; o `listing.json` `l2`; o threat model (T73, SR-35).
6. A validação visual no *validacao-visual-mvp* e o HITL da aplicação da migration no projeto real (runbook próprio).

## 6. Alternativas consideradas
- **`detalhe A` e `identificacao A-sessao`** (a recomendação da sessão 55): recusadas pelo humano no HITL-067.
- **O relatório inteiro no histórico:** recusado; tem texto derivado da vaga.
- **A empresa pelo LLM (um campo novo no `p3`):** recusado pelo humano (troca o `p3`, exige o aceite do `gd1` e a regravação dos cassetes).
- **A URL crua:** recusada; carrega rastreamento, sessão e redirecionadores.
- **Guardar um *hash* da URL em vez dela:** não atende ao pedido (o link clicável).

## 7. Custo
Zero: nenhum serviço novo; o armazenamento a mais é de centenas de bytes por linha, dentro do teto de 100 por dia e dos 90 dias (no plano gratuito do Supabase).

## 8. Aceite (sessão 57, 2026-12-21, *HITL-QUEUE §HITL-068*)

- **As escolhas:** D-37-1 **A** (o cargo é o `title` do relatório; nada novo sai do navegador para o cargo); D-37-2 **A** (a URL só nas plataformas com extrator dedicado; no genérico, `null`); D-37-3 **A** (uma versão nova do aceite: quem já tinha o histórico ligado continua sem os campos novos até aceitar no portal); `residual_T73` **sim** (a linha da §9 do [threat-model](../threat-model.md); a §12 com a T73 e o SR-35).
- **Correções da leitura do código (Nível Verde):** o enum `ScoreDimension` tem **9** valores (com `red_flags`), então o teto é 9, não 8; a importância do resumo é o `AppliedImportance` do relatório (`eliminatorio`, `obrigatorio`, `ponderado`, `ignorar`); os nomes reais do contrato são o `AnalyzeJobRequestSchema` (o pedido) e o `AccountAnalysisItemSchema` (o item do histórico), mais o `ExportedAnalysisSchema` (a exportação).
- **O D-37-3 A no banco (o que a escolha fixa):** a coluna `user_settings.job_identity boolean not null default false`, gravada só por duas funções novas do próprio usuário, `public.enable_job_identity()` (definer, sem parâmetro, o `sub` do JWT; exige o histórico ligado, senão `PT412`) e `public.disable_job_identity()` (definer; desliga e apaga os três campos de todas as análises do dono, na mesma transação e com o mesmo *advisory lock* do gatilho); o `disable_analysis_history()` passa a desligar também o `job_identity` (as linhas já são apagadas). O gatilho `analyses_before_insert` descarta (`null`) a empresa, o cargo e a URL quando o `job_identity` está desligado, também na gravação direta pelo PostgREST; o `score_detail` (só enums) fica sob o consentimento do histórico de antes. A versão do aceite que o portal mostra e a ligação do portal e da extensão às funções são das fatias 3 a 5.
- **As formas canônicas da URL (D4 com o D-37-2 A):** `https://www.linkedin.com/jobs/view/<1 a 20 dígitos>/`; `https://<subdomínio>.gupy.io/jobs/<1 a 20 dígitos>`; `https://<subdomínio>.vagas.solides.com.br/vaga/<1 a 20 dígitos>` (o subdomínio com 1 a 63 caracteres `[a-z0-9-]`, sem hífen nas pontas). A conferência é por padrão exato (não há *userinfo*, porta, *query* nem fragmento possíveis); o canonizador (da URL crua da aba para a forma canônica) é da fatia 4, na extensão.
- **O contrato em dois passos:** na fatia 1, os campos novos do item do histórico e da exportação nascem **opcionais** (`.optional()` sobre o `nullable`), porque a API só os grava e lê na fatia 3; a `identificacao` do pedido nasce opcional (a extensão só a manda na fatia 4) e a API a aceita sem usar até a fatia 3. A fatia 3 os torna obrigatórios na saída (o `null` explícito).
- **Duas redundâncias tiradas pela mutação (cuidado 61):** no contrato, o `max(9)` do resumo (a unicidade com o enum fechado já limita a 9; a propriedade prova); no banco, a conferência do tipo da **dimensão** (a contagem das dimensões distintas já recusa o JSON `null`). As do resultado e da importância ficam: sem elas, o `->>` de um `null` vira NULL do SQL e o valor passaria.
- **A prova do banco na sessão 57:** a estação estava com 0,8 GB de RAM livre, então o `test:db` não rodou localmente (o Portão Híbrido); o `job-identity.db.test.ts` e o pino da `user_settings` no `consent-sql.ts` se provam no job `db` do PR do 34º ciclo, e os mutantes dos `check` (que dependem da pilha) ficam dispensados até a pilha subir, como o D-01 do `mut_auth01.py`.

## 9. O que a implementação fixou (sessão 58, 2026-12-22, fatias 3 a 6)

- **Sólides sem subdomínio:** a forma canônica aceita também `https://vagas.solides.com.br/vaga/<id>`, no contrato e no banco. A migration `20261221150000` ainda não foi aplicada no projeto real, então o próprio arquivo foi corrigido.
- **As versões dos extratores:** `li1` → `li4` (público), `li2` → `li3` (logado), `gu1` → `gu2`, `so1` → `so2`, `ge1` → `ge2`. O D2 previa `li3` só para um deles.
- **De onde vem a empresa:** seletor visível no LinkedIn e na Sólides; dado estruturado na Gupy e no genérico. Com dois nomes diferentes no dado estruturado, `null`. Em 28 páginas brutas, a empresa saiu em 27.
- **O portão no navegador:** a extensão lê o `GET /v1/account/settings` e só manda a identificação com os dois aceites ligados. Falha ou demora de 1,5 s vale "não".
- **O segundo aceite é separado:** ligar o histórico não liga a identificação. Os dois formulários ficam em `/conta/dados`, sem JavaScript no navegador.
- **Os tetos do portal:** a página do histórico lê até 64 KiB da API, e a exportação, até 24 MiB.
- **Provas:** API 4.922 testes, contratos 905, portal 820, extensão 2.621, todos com 100%; mutação dirigida sem lacuna aberta em cada fatia.
