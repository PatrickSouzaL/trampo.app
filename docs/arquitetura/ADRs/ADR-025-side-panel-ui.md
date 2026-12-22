---
tipo: adr
id: ADR-025
titulo: "UI do Side Panel (F1-EXT-04 parte 1): consentimento imposto pelo Service Worker em storage.session e versionado, redutor puro do painel, catálogo de textos exaustivo por enum, relatório só em texto sem nenhum link (lint), erros pelo código e nunca pelo message do servidor, botões de envio desabilitados até a API e E2E do React de produção com porta falsa"
status: aceito
aprovacao: "Decisão técnica interna ([ARCHITECT] + [APPSEC]) dentro do F1-EXT-04 e do ADR-001 §5.0 (passos 6 e 7). Não muda contrato público (packages/contracts), manifesto, CSP, extrator, EXTRACTION_PROMPT_VERSION nem LLM_OUTPUT_GUARD_VERSION."
data: 2026-10-27
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)"]
escopo: "apps/extension/src/{consent,panel}/**, src/messaging/{protocol,worker-port,panel-hub}.ts, src/capture/capture-service.ts (refatoração), src/entrypoints/{background.ts,sidepanel/**}, eslint.config.js, vitest.config.ts, test/{consent-service,panel,messaging}.test.ts, test/fixtures/stream.ts, test/e2e/{panel,messaging}.e2e.test.ts, test/e2e/global-setup.ts"
substitui: null
relacionados: ["[ADR-001-hybrid-engine-and-monorepo](ADR-001-hybrid-engine-and-monorepo.md)", "[ADR-024-capture-in-service-worker](ADR-024-capture-in-service-worker.md)", "[ADR-012-report-composer](ADR-012-report-composer.md)", "[threat-model](../threat-model.md)", "[contratos-zod](../contratos-zod.md)", "*BACKLOG §F1-EXT-04*"]
---

# ADR-025: UI do Side Panel

## 1. Contexto

O [ADR-024-capture-in-service-worker](ADR-024-capture-in-service-worker.md) deixou o painel com o estado da captura e o "colar o texto". Faltavam, pelo ADR-001 §5.0:
- o passo 7: o aviso em destaque antes da 1ª transmissão (Limited Use da Chrome Web Store);
- o passo 6: renderizar os eventos `AnalysisStreamEvent` revalidados, como texto puro;
- o relatório (`AnalysisReport`), os erros acionáveis (`ApiError`) e o "Reanalisar com IA".

A parte 1 **não chama a API**: o envio entra na parte 2, com a autenticação (F1-EXT-05, S-3).

Fatos verificados na Fase 1 (2026-10-27):
- `packages/ui-kit` **não existe**;
- jsdom e testing-library **não estão** no catálogo do pnpm;
- o `wxt/browser` resolve para `globalThis.browser` quando ele tem `runtime.id`, e senão para `globalThis.chrome`.

## 2. Decisões

### D1. Escopo e local
- **A lógica do painel é pura** e fica em `src/panel/`:
  - `panel-state.ts`: redutor e `parseWorkerMessage`;
  - `texts.ts`: catálogos e formatação.
- Os `.tsx` de `src/entrypoints/sidepanel/` só ligam a porta e renderizam:
  - `App.tsx`;
  - `Analysis.tsx`: aviso, progresso, relatório, erro e botões.
- **Sem `@trampo/ui-kit` por enquanto:** os componentes ficam locais. O pacote nasce quando o portal (F1-PORTAL) precisar de componentes compartilhados, e o BACKLOG do F1-EXT-04 registra isso.

### D2. Consentimento (ADR-001 §5.0 passo 7)
- **Quem impõe é o Service Worker**, o único que falará com a API. O painel só mostra o aviso e pede.
- O `src/consent/consent-service.ts` guarda `{ versao, dadoEm }` em `storage.session`, na chave `trampo/consentimento/v1`.
- A porta ganhou três mensagens estritas:
  - `consentir`, com a versão do aviso;
  - `revogar`;
  - do Service Worker para o painel, `consentimento` com `dado: boolean`.
- **Versão do aviso (`CONSENT_VERSION = "aviso-1"`):**
  - a versão é literal no protocolo e no registro;
  - mudou o texto do aviso, muda a versão;
  - o registro antigo falha na revalidação do `sessionStore` e é apagado. Um `consentir` com outra versão derruba a porta.
- **Por que `storage.session`, sem consultar o humano:**
  - o aviso volta a cada sessão do navegador, que é o lado conservador da Limited Use;
  - o lint proíbe `storage.local` (T22);
  - persistir entre sessões fica para a Fase 2, de preferência com o registro do lado da API, por usuário.
- **O portão:** `isGranted()` é a porta do envio na parte 2. Sem consentimento vigente, nada sai. O teste da parte 2 precisa provar que o envio consulta o portão.
- **Ordem do handshake:** `ready`, depois `captura`, depois `consentimento`, em sequência no `onReady`.
- O hub de portas (`src/messaging/panel-hub.ts`) saiu do `capture-service` e agora é usado pelos dois serviços, sem mudar o comportamento: os 15 testes do `capture-service` passaram sem alteração.

### D3. Estado do painel
- O estado é `{ conexao, queda, captura, consentimento, analise }`.
- A `analise` pode ser:
  - `nenhuma`;
  - `andamento` (etapa e tempo);
  - `concluida` (relatório);
  - `erro` (`ApiError`).
- Regras:
  - **toda mensagem passa pelo `WorkerToPanelSchema`**. Mensagem fora do contrato vira `recusada`: o App derruba a porta, o estado vai para `desconectado` com `queda: resposta_invalida`, e a análise sai da tela;
  - **a queda é definitiva**: nada mais muda a tela até o painel ser reaberto;
  - uma captura nova tira da tela a análise da vaga anterior;
  - um evento `stage` depois de um resultado começa uma análise nova.
- O consentimento é `null` até o Service Worker informar. Nesse estado, nem o aviso nem o botão aparecem.

- **Emenda do 05b-2 (F1-EXT-05b, 2026-11-09; [ADR-004-extension-auth](ADR-004-extension-auth.md) D12, "Emenda do 05b-2"):**
  - o estado passa a ser `{ conexao, queda, captura, consentimento, sessao, entrandoDesde, pediuSair, analise }`. A `sessao` chegou no 05b-1 (null até o fim do handshake); `entrandoDesde` e `pediuSair` são estado local do painel e nunca vão ao Service Worker;
  - o redutor ganhou 4 ações do usuário e do relógio do App: `entrar { agora }`, `sair`, `tique { agora }` e `reconectar`. O clique que a tela não oferece é ignorado;
  - **exceção à queda definitiva:** com `queda: "porta_fechada"`, o "Reconectar" volta ao estado inicial, e o App abre uma porta nova com um `hello` novo (05b-3). Com `resposta_invalida`, a queda continua definitiva. Nenhuma mensagem nem tique reconecta: só o clique;
  - o "Analisar" ganhou o portão `analyzeBlock(api, { consentimento, sessao })`, que soma a sessão ao consentimento do D2. Até a parte 2, o `api` é `false`, e o texto continua o do D5.

### D4. Textos
- Cada enum do contrato tem um `Record` exaustivo em `texts.ts`, e um valor novo no contrato quebra a compilação. Os enums cobertos são:
  - `AnalysisStage`, `Verdict` e `ScoreDimension`;
  - `DimensionOutcome`, `AnalysisWarning` e `DecisionPath`;
  - `ApiErrorCode`.
- Um teste confere que as chaves são exatamente as opções do enum, e que nenhum texto do catálogo parece link ou tem `<`/`>`.
- **Estágios:** "Etapa N de 6: rótulo (x,y s)", com a lista marcando as etapas feita, atual e pendente.
- **`retryAfterSeconds`:** vira prazo legível, com segundos, minutos ou horas arredondados para cima, no singular e no plural.

- **Emenda do 05b-3 (F1-EXT-05b, 2026-11-09; [ADR-004-extension-auth](ADR-004-extension-auth.md) D12, "Emenda do 05b-3"):**
  - a queda da porta diz "A conexão com o Trampo caiu. Clique em Reconectar para continuar.", montado com o rótulo do botão (`SESSION_ACTION_LABELS.reconectar`), e não mais "Feche e abra o painel de novo.". A queda por resposta inválida mantém o texto e não cita o botão;
  - a área da sessão (`data-sessao`) mostra só o `describeSession`: a linha do estado e, se houver, o título e a ação do erro (`data-sessao-erro`). Nenhum texto novo entrou no catálogo: os do 05b-2 cobrem tudo.

### D5. Relatório, erros e nenhum link
- **O relatório mostra:**
  - a nota, o veredito, o eliminatório e o resumo;
  - os avisos, os pontos fortes, os de atenção e o que a vaga não informa;
  - a composição da nota (dimensão, resultado, pontos assinados e explicação);
  - o caminho da decisão e o código da análise.
- **Os `facts` não são exibidos** nesta parte: a composição já os explica. Exibi-los fica para depois, se a pesquisa com usuário pedir.
- **Os erros saem só do catálogo, pelo `code`.** O `message` do servidor não é exibido, mesmo validado como `safeText`: o servidor controla menos texto na tela. O `requestId` aparece como "Código do pedido", para o suporte.
- **Nenhum link, imposto por lint** (`noLinkSelectors` no `eslint.config.js` da extensão):
  - JSX com `a`, `area`, `base`, `link`, `iframe`, `frame`, `embed`, `object`, `img`, `image`, `video`, `audio`, `source`, `track` ou `portal` é proibido;
  - os atributos `href`, `src`, `srcSet`, `action`, `formAction`, `xlinkHref`, `poster`, `data`, `ping`, `background`, `cite` e `xlink:*` também.
- **Prova negativa do lint:** um arquivo de sonda com `<a href>`, `<img src>`, `<form action>`, `xlinkHref` e `dangerouslySetInnerHTML` teve 7 de 7 erros, e foi apagado. A regra pegou até uma prop `data` de um componente nosso, que foi renomeada para `lista`.
- **"Analisar vaga" e "Reanalisar com IA"** aparecem desabilitados, com o texto "A ligação com o servidor do Trampo ainda não está ativa nesta versão.". O "Analisar" só aparece com a captura pronta e o consentimento dado. Sem consentimento, no lugar dele aparece o aviso.
- O usuário pode **retirar o consentimento** pelo botão "Retirar o consentimento de envio".

- **Emenda do 05b-3 (F1-EXT-05b, 2026-11-09; [ADR-004-extension-auth](ADR-004-extension-auth.md) D12, "Emenda do 05b-3"):**
  - **botões da sessão, nunca links** (`src/entrypoints/sidepanel/Session.tsx`): só os que o `sessionActions` oferece. O `entrar` vira um botão por provedor da `AUTH_PROVIDERS` ("Entrar com GitHub" e "Entrar com Google"), e o "Sair da conta" e o "Tentar sair de novo" mandam o mesmo `sair`. O clique despacha a ação local (com a hora do relógio do App, no `entrar`) e posta a mensagem;
  - **"Reconectar"** no `App.tsx`, só com o `canReconnect`. Ele despacha a ação, e é o redutor que muda a geração da porta;
  - **"Analisar vaga" e "Reanalisar com IA"** passam pelo `analyzeBlock(API_DO_ENVIO, state)`: desabilitados com o motivo do `ANALYZE_BLOCKED_TEXTS` (`data-bloqueio`). O `API_DO_ENVIO` é a constante `false` do `App.tsx` até a F1-EXT-04 parte 2, e o texto continua o deste D5. O `SEM_API` saiu do `Analysis.tsx`;
  - os botões da sessão ficam lado a lado e quebram a linha a 320 px (`.acoes`, D7).

### D6. Testes
- **Unidade (Node, sem DOM):**
  - redutor, textos, consentimento, hub e protocolo;
  - 100% nas 4 métricas, com `src/consent/**` e `src/panel/**` incluídos na cobertura.
- **E2E (`test/e2e/panel.e2e.test.ts`) sobre o build de produção:**
  - **Porta falsa:** o `page.addInitScript` define `globalThis.browser` com uma porta que registra o que o painel envia e entrega eventos de fixture. É o React minificado de verdade renderizando. Os casos são:
    - o aviso aparece antes do envio, o aceite manda só a versão, e o "revogar" funciona;
    - sem captura pronta, nada aparece;
    - estágios;
    - relatório a 320 px, com texto de 140 caracteres sem espaço: sem rolagem horizontal, sem nenhum elemento ou atributo de link, e o "Reanalisar" desabilitado;
    - os 10 códigos de erro, com o texto do catálogo e sem o `message`;
    - **10 relatórios hostis** (HTML, URL, link markdown, domínio nu, e-mail, Unicode Tag, resumo longo, chave extra, URL no fato e nota fora da faixa): a porta cai, o canário não aparece, e nem um relatório válido depois disso é renderizado.
  - **Service Worker real:** o aceite fica só em `storage.session` (o `storage.local` continua vazio), vale para o painel reaberto, e "revogar" apaga.
- **Fixtures** em `test/fixtures/stream.ts`. Um teste de unidade confere que o relatório válido passa no contrato e que cada hostil é recusado.
- **Emenda do 05b-3 (F1-EXT-05b, 2026-11-09):** a porta falsa aceita várias conexões (cada `runtime.connect` abre uma porta, com o nome, o que o painel enviou e quantas vezes ele a derrubou) e a queda pelo lado do Service Worker (`fall`). Os casos novos: o texto de cada uma das 8 `SessaoView` e só os botões oferecidos; "Entrar" com cada provedor; "Sair", a falha remota e o "Tentar sair de novo" a 320 px; a mesma falha sem o clique; o "entrando" com o relógio falso do Playwright (`page.clock`); o "Reconectar" com a porta antiga ignorada; e o "Analisar" pelo portão. Com o Service Worker real: o "Entrar" no build sem origens, e o SW parado por `Target.closeTarget` com o "Reconectar" refazendo o handshake. Os relatórios hostis passaram a exigir também nenhum botão e nenhuma porta nova.
- **Achado no harness do E2E:** o vitest define `NODE_ENV=test`, e o Vite respeita um `NODE_ENV` já definido. O build "de produção" do E2E saía com o **React de desenvolvimento**: chunk acima de 500 kB, e o `StrictMode` rodava os efeitos duas vezes, abrindo duas portas. O `global-setup` agora força `NODE_ENV=production` durante o build e restaura o valor depois. O Service Worker já saía minificado (ADR-024 D7 continua válido), mas o React do painel não era o da loja.

### D7. Estilo
- `style.css` importado no `main.tsx` e servido como arquivo próprio, porque a CSP `default-src 'self'` barra `<style>` inline.
- `overflow-wrap: anywhere` no `main` e tema escuro por `prefers-color-scheme`.
- A CSP e o manifesto não mudaram.

## 3. Auditoria do `[APPSEC]` (sem veto)

Critérios de aceite:
1. Nenhum `fetch` novo e nenhuma origem nova. A CSP de produção continua `connect-src 'none'` sem `TRAMPO_API_ORIGIN`, e o manifesto não mudou.
2. O consentimento é imposto no Service Worker, versionado, estrito na porta, só em `storage.session`, e pode ser revogado.
3. Tudo o que chega ao painel é revalidado com o contrato público. Um relatório hostil derruba a porta, sem render parcial.
4. Zero `innerHTML`, zero link e zero recurso externo no painel, com lint provado por sonda negativa e E2E que varre o DOM.
5. Os erros não exibem texto do servidor, só o catálogo.
6. O texto da vaga continua sem chegar ao painel (ADR-024 D4). Nenhuma mensagem nova leva o texto.
7. Nenhuma versão de prompt, guard ou extrator mudou, e nada chamou o Groq.

Riscos residuais (aceitos):
- **O aviso não nomeia o provedor de IA** (hoje Groq, com a Cloudflare de reserva). Ele diz "um provedor de inteligência artificial". A política de privacidade da loja (S-5) precisa nomear os provedores. Se o aviso passar a nomeá-los, a versão muda.
- **O consentimento por sessão do navegador** pode cansar o usuário. A persistência por usuário fica do lado da API, na Fase 2.
- **A porta falsa do E2E** prova a renderização, não o caminho de rede. O SSE real entra na parte 2, com o servidor local do E2E de CSP.

## 4. Consequências
- **F1-EXT-04 parte 2** (depois da Trilha A e do S-3/F1-EXT-05):
  - o Service Worker monta o `AnalyzeJobRequest` a partir da `vaga` do `storage.session`, com `requestId = crypto.randomUUID()`, **só se `consent.isGranted()`**;
  - consome o SSE, revalida cada evento com o `AnalysisStreamEventSchema` e os repassa como `{ kind: "stream" }`;
  - a porta ganha `analisar` (com o `mode`), e os botões são habilitados.
- O [contratos-zod](../contratos-zod.md) não muda: o protocolo da porta é privado da extensão.

## 5. Implementação (2026-10-27, Trilha G)
- **Provas:**
  - unidade: 140 testes (eram 110), com 100% nas 4 métricas e 10 arquivos cobertos;
  - E2E: 32/32 em 3 rodadas (CSP 5, mensageria 5, captura 6, painel 16), todas sobre o build de produção com o React de produção;
  - mutação (script no scratchpad): 43 mutantes em `panel-state`, `texts`, `consent-service`, `panel-hub`, `worker-port` e `protocol`, com 42 mortos. O sobrevivente é **equivalente**: trocar `parsed.success ? parsed.data : null` por `parsed.data ?? null` dá o mesmo resultado, porque no Zod 4 o `safeParse` com falha devolve `data` indefinido. Os arquivos foram restaurados com o hash idêntico;
  - `test:browser`: 52/52 (o extrator não mudou);
  - depcruise sem violações (414 módulos); lint, typecheck e `wxt build` verdes, com o manifesto de 557 B, sem mudança.

## 6. Parte 2: envio à API (F1-EXT-04 parte 2, desenho de 2026-11-11, sessão 22)

`[ARCHITECT]` + `[APPSEC]`, antes do código. Base: o §4 deste ADR, o [ADR-004-extension-auth](ADR-004-extension-auth.md) D10 (B6 e B9), D11.1, D11.4 ("Emenda da F1-EXT-07") e D12, e o [ADR-017-analyze-job-and-stream](ADR-017-analyze-job-and-stream.md) D6 (formato do SSE). Nenhum contrato público muda (`AnalyzeJobRequestSchema` e `AnalysisStreamEventSchema` ficam como estão), nem o manifesto, a CSP, o extrator, o `EXTRACTION_PROMPT_VERSION` ou o `LLM_OUTPUT_GUARD_VERSION`.

### 6.1 Partição (AGENTS §4.1, uma por sessão)
- **04b-1, Service Worker:** o leitor do SSE (`src/api/sse-reader.ts`), o `api-client.analyze` (prazos e tetos do stream), o `analysis-service` (`src/api/analysis-service.ts`: portões, pedido, 401 e repasse), a mensagem `analisar` na porta, o `onChange` da captura e a ligação no `background.ts`. Unidade com 100% e mutação dirigida. O painel ainda não posta `analisar` (o `API_DO_ENVIO` segue `false`).
- **04b-2, painel:** a fonte do `API_DO_ENVIO` (D14), os botões habilitados que postam `analisar` com o `mode`, o estado local "enviando" e o E2E do painel com a porta falsa.
- **04b-3, E2E com a API falsa:** `POST /v1/analyze` em SSE no `fake-servers.ts`, os cenários 3, 4, 5 e 12 do [ADR-004-extension-auth](ADR-004-extension-auth.md) §4.4 e a entrada deles na sequência do `auth-negative.e2e.test.ts`, antes das provas (TRILHAS, cuidado 24).

### D8. Leitor do SSE (`src/api/sse-reader.ts`, puro)
- O servidor tem um formato só (ADR-017 D6): `event: <type>\ndata: <json>\n\n`, um `data:` por evento, sem `id:`, sem `retry:` e sem comentário. O leitor aceita **só** essa forma. Qualquer outra linha (comentário `:`, `id:`, `retry:`, segundo `data:`, `data:` sem `event:`, `\r`, campo desconhecido, linha em branco solta) é **violação**, e o stream inteiro é descartado. Afrouxar (um proxy da borda que injete comentário de *keep-alive*, a conferir no S-5) pede emenda a este D8.
- Cada `data:` passa pelo `JSON.parse` e pelo `AnalysisStreamEventSchema`, e o nome do `event:` tem de ser igual ao `type` do JSON. Falhou, violação.
- O `stage` é entregue na hora. O **terminal** (`result` ou `error`) fica guardado e só sai no fim do stream, se ele for o último evento e nada vier depois (nem um byte). Assim, "exatamente um terminal no fim" (ADR-017 D6) vale no cliente também, e um relatório seguido de lixo nunca chega ao painel.
- Teto de linha: uma linha acima do teto do stream já cai pelo teto do `api-client` (D9); o leitor não guarda mais que o buffer da linha corrente.
- Fim do stream: com o terminal guardado, `completo` (o terminal sai); sem terminal, inclusive com o corte no meio de um evento, `incompleto` (o corte é tratado como rede). Qualquer byte depois do terminal é violação: a linha completa cai na checagem da linha, e o resto sem fim de linha, na checagem do fim do pedaço.

### D9. `api-client.analyze` (o único `fetch` continua no `api-client`, B9)
- Método novo `analyze(call, onText)`, só para o `POST /v1/analyze`. Usa a mesma preparação do `post` (lista fechada, Bearer pelo `AccessTokenSchema`, corpo validado pelo `AnalyzeJobRequestSchema` e enviado como a string validada) e as mesmas opções do B9 (`credentials: "omit"`, `redirect: "error"`, `cache: "no-store"`, `referrerPolicy: "no-referrer"`). Nenhum cabeçalho novo: só `content-type` e `authorization`. O `post` mantém a rota (a prova do Bearer do M-07), mas o `analysis-service` só usa o `analyze`.
- **Prazos** (o ponto aberto do 05a-2): até o status, **10 s** (o do B9; o Chrome encerra o SW se a resposta do `fetch` passar de 30 s); entre dois pedaços do corpo, **20 s** (o router tem 12 s e o cache tem tetos próprios; o pior caso de silêncio do servidor é a extração, ~12,5 s, ADR-017 D2); total, **45 s**. Qualquer prazo vencido aborta o `fetch`.
- **Tetos:** **64 KiB** no stream 200 (o pior relatório legítimo cabe com folga) e **16 KiB** no corpo de erro (o `ApiError` é pequeno). O corpo é decodificado em UTF-8 estrito (`fatal`).
- **200 só com `content-type` `text/event-stream`** (parâmetros ignorados, comparação sem caixa). 200 com outro tipo é `resposta_ilegivel`, sem ler o corpo.
- **Resultado (nunca rejeita):**
  - `pedido_recusado` (nada saiu) e `sem_resposta` (rede, redirecionamento ou prazo antes do status), como no `post`;
  - outro status: `{ ok: true, status, body }`, com o corpo inteiro até 16 KiB, ou `resposta_ilegivel`;
  - 200: cada pedaço decodificado vai ao `onText`, que responde `seguir` ou `parar`. O fim é `completo` (o servidor fechou), `parado` (o leitor pediu), `queda` (rede ou prazo depois do status) ou `ilegivel` (teto ou UTF-8). Todo fim que não é `completo` aborta o `fetch`, e o `finally` sempre limpa o relógio e aborta.

### D10. `analysis-service` (`src/api/analysis-service.ts`)
- **`analyze(mode)` nunca rejeita**, uma análise por vez: um `analisar` com outra em curso é ignorado (log `analise_em_curso`).
- **Portões, nesta ordem e antes de qualquer rede:**
  1. `api` ausente (build sem as duas origens): nada sai (log `analise_sem_api`), e o painel recebe `ERRO_INTERNO`;
  2. `consent.isGranted()` falso: nada sai (log `analise_sem_consentimento`), e o painel recebe `ERRO_INTERNO`. Nem o `accessToken()` é chamado, porque ele pode renovar pela rede;
  3. captura que não está `pronto`: nada sai (log `analise_sem_vaga`), e o painel recebe `ERRO_INTERNO`;
  4. `accessToken()` sem token: nada sai (log `analise_sem_token`), e o painel recebe `SERVICO_INDISPONIVEL`. Não é `NAO_AUTENTICADO`: o `undefined` também cobre a renovação transitória com o token vencido, e a ambiguidade nunca empurra para um novo login (T30). A visão da sessão já chega ao painel pelo canal dela.
  Nos 4, o erro sai com `requestId: null` (nada saiu). Os 3 primeiros só acontecem numa corrida, porque o painel não oferece o botão nesses estados (o `analyzeBlock`): o SW é a trava, não a interface.
- **Todo `analisar` aceito termina com exatamente um terminal no painel** (`result` ou `error`), para o "enviando" do 04b-2 nunca ficar preso. As exceções são o `analisar` ignorado por outro em curso (o em curso termina com o dele) e a análise cancelada pela captura (o `captura` que limpa a tela vem logo depois).
- **Pedido:** `requestId = crypto.randomUUID()` (injetado), `source: { platform, extractorVersion }` da vaga guardada (a base do monitoramento dos seletores, spike-metrics §3.4 e §3.5), `job: { titleHint: null, text, clientTruncated: truncated }` e o `mode` do painel. Sem URL da página e sem dado de perfil (o contrato já proíbe). O título fica `null` até o extrator devolver um (fora desta trilha).
- **401 (D11.4 do ADR-004, "Emenda da F1-EXT-07"):** só o 401 com o `ApiError` `NAO_AUTENTICADO` conta (o mesmo critério do `auth-service`; 401 sem esse corpo é `SERVICO_INDISPONIVEL`). O serviço guarda o token que mandou e chama `onUnauthorized(1, usado)`. Com token novo, **confere o consentimento e a captura de novo** (o reenvio é uma nova transmissão) e reenvia o **mesmo pedido**, com o mesmo `requestId` (idempotente pela cota, ADR-014 D5). Sem token, o painel recebe `NAO_AUTENTICADO`. O 2º 401 chama `onUnauthorized(2, usado2)` (a sessão é apagada pelo `auth-service`, se o token for o dela) e o painel recebe `NAO_AUTENTICADO`. Não há 3º envio: o tipo `1 | 2` impede o laço.
- **Outros status antes do stream:** o corpo que passa no `ApiErrorSchema`, com `requestId` nulo ou igual ao do pedido, vai ao painel como veio (o painel mostra só o catálogo pelo `code`). Fora disso, o erro é sintetizado pelo status: 429 `LIMITE_DE_TAXA`, 5xx `SERVICO_INDISPONIVEL`, o resto `ERRO_INTERNO`.
- **Stream:** cada `stage` vai ao painel na hora, e o terminal no fim (D8). `incompleto` e `queda` viram `SERVICO_INDISPONIVEL`; violação do leitor e `ilegivel` viram `ERRO_INTERNO` (o `onText` responde `parar`, e o `fetch` cai). `pedido_recusado` vira `ERRO_INTERNO`; `sem_resposta`, `SERVICO_INDISPONIVEL`.
- **Repasse:** tudo sai às portas confiáveis como `{ kind: "stream", event }`, pelo `PanelHub` próprio do serviço, e cada evento sintetizado passa pelo `AnalysisStreamEventSchema` antes de sair. O `attach(port)` só põe a porta no hub: **o handshake não muda** (`[ready, captura, consentimento, sessao]`). Um painel aberto no meio da análise vê só os eventos seguintes (residual aceito: a análise segue e o resultado chega a ele).
- **Captura que muda no meio** (outro clique, texto colado, aba fechada): o `capture-service` ganha o `onChange`, chamado **antes** de gravar o estado novo, e o `background.ts` o liga ao `analysis.cancel()`. O cancelamento soma a geração: nada mais da análise antiga chega ao painel (o `onText` responde `parar`), e um `analisar` novo já pode começar. Como o `onChange` vem antes da gravação e do `captura` que limpa a tela, nenhum evento velho chega depois dele.
- **Log:** só motivos da lista fechada `ANALYSIS_LOG_REASONS` (`analise_sem_api`, `analise_sem_consentimento`, `analise_sem_vaga`, `analise_sem_token`, `analise_em_curso`, `analise_recusada`, `analise_indisponivel`, `analise_violacao`, `analise_erro_servidor` e `analise_falha_interna`), nunca texto da vaga, token, `requestId`, status ou corpo (T23).

### D11. Erro sintetizado no SW
- O SW monta o `ApiError` com o `code` do D10, `message` fixa por código (texto curto do catálogo do SW, que passa no `safeText(200)`; o painel não o mostra, D5), `requestId` do pedido (ou `null` se nada saiu) e `retryAfterSeconds: null`. Nenhum texto do servidor, da rede ou do navegador entra nele.

### D12. Mensagem `analisar`
- `z.strictObject({ kind: z.literal("analisar"), mode: z.enum(["auto", "aprofundada"]) })` no `PanelToWorkerSchema`, com o `mode` tirado do `AnalyzeJobRequestSchema.shape.mode` (o painel não manda texto, `requestId`, plataforma nem token: tudo isso é do SW). Chave extra derruba a porta (SR-10). O `worker-port` ganha o `onAnalyze(mode)`.

### D13. `api` da composição
- O `createWorkerAuth` passa a devolver também o `api` (o mesmo `ApiClient` da sessão, ou `undefined` sem as duas origens). O `analysis-service` usa esse cliente e o `accessToken`/`onUnauthorized` do mesmo serviço. O `src/api` importa `src/consent`, `src/capture` e `src/messaging` (permitido pelo depcruise; o inverso continua proibido).

### D14. Fonte do `API_DO_ENVIO` (B6; a implementar no 04b-2)
- O `ready` ganha `envio: boolean` (`z.boolean()`, estrito): `true` só quando a composição tem o `api` (D13). É um booleano, sem texto livre (B6), e diz só o que o manifesto já mostra (o `connect-src` com a origem). O painel guarda o valor no `PanelState` e o passa ao `analyzeBlock` no lugar da constante. Alternativas recusadas: uma mensagem nova no handshake (muda a ordem fixada no E2E) e o painel ler o build (o `import.meta.env` fica só no `background.ts`).

### `[APPSEC]` sobre o desenho (sem veto)
Condições: (1) o teste prova que o portão do consentimento vem antes do `accessToken()` e de qualquer rede, e que o reenvio do 401 confere o consentimento de novo; (2) o `onUnauthorized` recebe sempre o token capturado no envio, nunca um lido depois; (3) o leitor do SSE é estrito e nunca entrega um terminal que não seja o último; (4) nenhum texto do servidor fora do `ApiError` validado chega ao painel, e o erro sintetizado só tem texto do catálogo do SW; (5) o log da análise só leva motivos da lista fechada; (6) nenhum cabeçalho novo sai do `api-client`; (7) a captura que muda cancela o repasse antes de o painel limpar a tela.

### 6.2 Implementação do 04b-1 (2026-11-12, sessão 22)
- **Código:** `src/api/sse-reader.ts` (novo), `src/api/analysis-service.ts` (novo), `src/api/api-client.ts` (`analyze` e `ANALYZE_STREAM_POLICY`; o `post` não mudou), `src/messaging/protocol.ts` (`AnalysisModeSchema` e `analisar`), `src/messaging/worker-port.ts` (`onAnalyze`), `src/capture/capture-service.ts` (`onChange` e `readyJob`), `src/auth/worker-auth.ts` (`api`), `src/auth/auth-service.ts` (só tipo) e `src/entrypoints/background.ts`.
- **Decisões de implementação, sem mudar o desenho:**
  - o `AuthConfig.api` do `auth-service` passou a ser `Pick<ApiClient, "post">`: o serviço da sessão não enxerga o `analyze` (menor capacidade). Mudança só de tipo; o `authConfigFrom` devolve o cliente inteiro para a composição;
  - o `NAO_AUTENTICADO` só leva à renovação com o status 401. O mesmo código com outro status vai ao painel como veio, sem renovar;
  - o `ApiError` do servidor (antes do stream ou como terminal) só vale com `requestId` nulo ou igual ao do pedido; outro `requestId` é tratado como corpo fora do contrato;
  - `pedido_recusado` (o `api-client` recusou o corpo ou o token) vira `ERRO_INTERNO`, com o log `analise_violacao`;
  - o consentimento é conferido no portão (antes do `accessToken`) e de novo imediatamente antes de cada transmissão; a geração, depois de cada espera (o consentimento, o envio e a renovação);
  - o `readyJob(store)` do `capture-service` é a única leitura da vaga para o envio, e o `background.ts` usa o mesmo `sessionStore` da captura;
  - `analise_falha_interna` cobre a dependência que lança (o `storage`, por exemplo): o painel recebe `ERRO_INTERNO`, e a análise seguinte roda.
- **Provas:** testes antes do código em cada passo (o leitor, o `analyze`, o serviço e a ligação). Extensão com 1.996 testes e 100% nas 4 métricas; typecheck, lint e depcruise (534 módulos) verdes; E2E 100/100 no Edge headless (o handshake e as provas negativas não mudaram); turbo `build typecheck lint test` 21/21 em série, sem cache.
- **Mutação, em primeiro plano, com sha256 conferido:** `mut04b1.py` (scratchpad da sessão 22) 65/65: S-01 a S-13 no leitor, A-01 a A-17 no `analyze`, N-01 a N-30 no serviço, C-01 a C-03 na captura, W-01, P-01, K-01 e K-02. Na 1ª rodada, 11 sobreviveram: 8 eram buracos de teste (o `data:` com `\r` que o `JSON.parse` aceita, outro campo de 6 caracteres com JSON válido, o terminal e outro evento no mesmo pedaço, o pedaço que decodifica para vazio, o `requestId` novo no reenvio, o `NAO_AUTENTICADO` com outro status, e o cancelamento durante a leitura da vaga e durante o envio que volta 401) e viraram testes; 3 eram travas redundantes (a checagem do terminal no começo do `push` e a 1ª checagem da geração no `transmit`) e saíram do código. Os scripts antigos dos arquivos tocados: `mut05a2.py` (cópia com 4 âncoras estendidas, porque o `analyze` repete trechos do `post`, e o A10 no `streamMaxBytes`) com todos os mutantes do `api-client` e do `session-schema` mortos (o lote L- parou numa âncora do `eslint.config.js` que já tinha mudado antes, arquivo fora desta tarefa); `mut05a4.py` W- 7/7 aplicáveis (o W-05 virou o K-02); `mut05b1.py` S-, P-, WP- e WA- 22/22; `mut05a3.py` 57/57. O `mut_ext07.py` não tem âncora no trecho alterado do `auth-service` (só tipo).
- **`[APPSEC]`:** as 7 condições do desenho cumpridas, cada uma com teste: (1) a ordem consentimento, vaga, token, consentimento e envio, e o reenvio que confere o consentimento; (2) o `onUnauthorized(1, token do envio)` e o `onUnauthorized(2, token do reenvio)`, com o `accessToken()` chamado uma vez só; (3) a violação em cada forma fora do servidor e o terminal que só sai no fim; (4) o corpo do servidor fora do `ApiError` nunca chega ao painel, e o erro sintetizado só tem o texto do `LOCAL_ERROR_MESSAGES`; (5) o log só com a lista fechada; (6) os cabeçalhos exatos (`content-type` e `authorization`); (7) o `onChange` antes de gravar, em cada caminho da captura. Sem veto.
- **Residuais aceitos:** um painel aberto no meio de uma análise vê só os eventos seguintes; o `titleHint` vai `null` até o extrator devolver um título; o leitor estrito recusa um comentário de *keep-alive* que um proxy da borda injete (a conferir no S-5, com emenda ao D8 se preciso).

### 6.3 Cancelamento imediato (04b-1b, desenho de 2026-11-12, sessão 23)

`[ARCHITECT]` + `[APPSEC]`, antes do código. **O problema:** o `cancel()` do `analysis-service` só para o `fetch` no próximo pedaço do corpo (o `onText` responde `parar`). Com o servidor em silêncio, o `fetch` cancelado fica vivo até o prazo de inatividade (20 s) e segura a vaga da análise na API.

#### D15. `api-client.analyze(call, onText, signal?)`
- O 3º parâmetro é um `AbortSignal` opcional de quem chama. O `fetch` continua recebendo só o sinal do controlador interno: o abort de quem chama e os 3 relógios (status, inatividade e total) caem no mesmo `controller.abort()`.
- **O abort de quem chama é um fim próprio:** `{ ok: false, reason: "cancelado" }`. Não é o `parado`: o `parado` só existe dentro do stream 200 e diz "o leitor pediu"; o abort pode vir antes do status (não há stream) e durante o corpo de erro. Um motivo só cobre as 3 fases, e quem chama separa o cancelamento da falha de rede (nunca reenvia, nunca registra como indisponível).
- **Depois do abort, o resultado é sempre `cancelado`**, mesmo que a resposta ou o último pedaço já tivesse chegado, e o `onText` não é mais chamado (o pedaço lido antes do abort e entregue depois é descartado no `api-client`, sem depender de quem chama).
- **Sinal já abortado na chamada:** nada sai (nem o `fetch`), e o resultado é `cancelado`. O pedido fora do contrato continua `pedido_recusado` (conferido antes; nada sai nos dois casos).
- **Nunca rejeita e nunca deixa relógio vivo:** o `finally` de hoje limpa os dois relógios e aborta; ele passa a tirar também o ouvinte do sinal de quem chama. O teste prova `vi.getTimerCount() === 0` depois do abort em cada fase (antes da chamada, antes do status, durante o stream e durante o corpo de erro).
- Nenhum cabeçalho, opção do `fetch`, prazo ou teto muda. O `post` não muda.

#### D16. `analysis-service.cancel()`
- Cada `analisar` aceito cria um `AbortController`, o mesmo para o envio e para o reenvio do 401. O `cancel()` soma a geração, libera o `running` e **aborta na hora**. O resultado observável não muda: nada chega ao painel, o `analyze` nunca rejeita, e uma análise nova já pode começar.
- O `cancelado` que voltar com a geração ainda vigente (não acontece sem o `cancel()`) é tratado como `pedido_recusado`: `ERRO_INTERNO`, log `analise_violacao`. Nenhum motivo novo de log.
- A renovação do 401 (`onUnauthorized`) não é abortada: ela é da sessão (single-flight, D11.3 do ADR-004) e serve às outras chamadas. A geração conferida depois dela já impede o reenvio.

#### D17. Análise em curso no "Retirar o consentimento" e no "Sair"
- **O revoke cancela.** A retirada do consentimento vale na hora (Limited Use; LGPD, art. 8º §5º): o `fetch` em voo é abortado, nada mais é repassado ao painel, e o reenvio do 401 já não sairia (o D10 confere o consentimento antes de cada transmissão). O texto que já saiu não volta: residual declarado.
  - **Ligação pelo `consent-service`, nunca pela cola do `background.ts`:** o serviço ganha a dependência opcional `onRevoke`, chamada no `revoke()` **antes** de apagar o registro e de avisar o painel (o molde do `onChange` da captura). O `background.ts` só passa `() => analysis.cancel()`. Assim, nenhum evento da análise chega depois do `consentimento { dado: false }`, e nenhum pedaço é repassado enquanto o `storage` apaga.
  - Se o `storage` falhar depois do cancelamento, a análise fica cancelada e o registro continua (fecha do lado da intenção do usuário); o teto do "enviando" (04b-2) devolve o botão.
  - **No painel (04b-2):** o `consentimento { dado: false }` desliga o "enviando" e tira da tela a análise `andamento`. O relatório já concluído fica.
- **O "Sair" não cancela.**
  - O pedido saiu com o token válido de quem pediu, e o resultado é dele. O painel já mantém na tela o relatório concluído depois do "Sair" (D3): cancelar só o que está em voo não protegeria nada a mais.
  - **Não há reenvio depois do "Sair":** no 401, o `onUnauthorized(1, token do envio)` recusa o token que não é o da sessão gravada (F1-EXT-07), e o painel recebe `NAO_AUTENTICADO`. Ele não renova nem apaga a sessão de outra pessoa que tenha entrado no meio.
  - Cancelar pelo "Sair" pediria um gancho novo no `auth-service` (superfície do T30), sem ganho.
  - **Residual aceito:** num perfil de navegador dividido, o resultado da análise pedida antes do "Sair" pode aparecer até 45 s depois dele, na mesma tela em que o relatório anterior continua. Limpar a tela no "Sair" fica para a Fase 2, se a pesquisa com usuário pedir.

#### `[APPSEC]` sobre o desenho (sem veto)
Condições: (1) o abort de quem chama nunca deixa relógio nem ouvinte vivo, com prova em cada fase; (2) depois do abort, o `onText` não é chamado e nada chega ao painel; (3) o `onRevoke` vem antes de apagar o registro e de avisar o painel, e é chamado pelo `consent-service`; (4) o `cancelado` nunca vira nova tentativa nem `SERVICO_INDISPONIVEL`; (5) nenhum cabeçalho, prazo ou teto muda.

#### Implementação do 04b-1b (2026-11-12, sessão 23, commit `b3badb0`)
- **Código:** `src/api/api-client.ts` (o `signal`, o `cancelado` e a guarda do `pumpStream`), `src/api/analysis-service.ts` (um `AbortController` por análise aceita, abortado no `cancel()`), `src/consent/consent-service.ts` (`onRevoke`) e `src/entrypoints/background.ts` (só passa `() => analysis.cancel()`).
- **Decisões de implementação:** o `analyze` decide o `cancelado` num ponto só, no fim (o abort vence qualquer resultado), mais duas guardas que evitam trabalho depois do abort: a resposta que chega depois dele não é lida, e o pedaço lido antes e entregue depois não vai ao `onText`. O controlador da análise não é limpo no fim: abortar um controlador de uma análise terminada não faz nada.
- **Provas:** 21 testes antes do código (14 falharam pelo motivo certo): o abort em cada fase com `vi.getTimerCount() === 0`, o ouvinte tirado do sinal, o `fetch` que só conhece o sinal interno, o sinal igual no envio e no reenvio, um sinal novo por análise, e o `onRevoke` antes do `remove` e do aviso. Extensão com 2.017 testes e 100%; E2E 100/100 no Edge.
- **Mutação, em primeiro plano, com sha256 conferido:** `mut04b1b.py` (scratchpad da sessão 23) 21/21: B-01 a B-11 no `analyze`, V-01 a V-06 no serviço e R-01 a R-04 no consentimento. `mut04b1.py` (cópia na sessão 23, com as âncoras A-02, A-03, N-05 e N-06 atualizadas) 65/65. `mut05a2.py` (cópia da sessão 22): os 49 do `api-client` e do `session-schema` mortos.
- **`[APPSEC]`:** as 5 condições cumpridas, cada uma com teste. A ligação do `onRevoke` no `background.ts` é provada pelo E2E do 04b-3 (o revoke com o stream em silêncio fecha a conexão no BFF falso). Sem veto.

### 6.4 Painel (04b-2, emenda de 2026-11-12, sessão 23)

`[ARCHITECT]` + `[APPSEC]`, antes do código. Detalha o D12 e o D14.

#### D18. `ready.envio` (a fonte do `API_DO_ENVIO`, D14)
- `z.strictObject({ kind: "ready", protocolVersion, envio: z.boolean() })`. O `PortContext` do `worker-port` ganha `envio: boolean`, e o `background.ts` passa `auth.api !== undefined`: `true` só quando a composição tem o `api` (D13). O handshake continua `[ready, captura, consentimento, sessao]`; só a forma do `ready` muda.
- Um `ready` sem o campo, com outro tipo ou com chave extra derruba a porta (o `WorkerToPanelSchema` é estrito, D3).
- `PanelState.api` (`false` no estado inicial): preenchido pelo `ready` e zerado no "Reconectar", que volta ao estado inicial. A constante `API_DO_ENVIO` sai do `App.tsx`, e o `analyzeBlock(state.api, state)` mantém a assinatura.

#### D19. O que a área da análise oferece (`analysisControl`, puro)
- Uma função só decide o controle, e o redutor usa a mesma função para aceitar o clique:
  - **nada:** sem conexão pronta, sem captura `pronto`, com o consentimento ainda desconhecido, com um envio em curso ou com a análise em `andamento`;
  - **aviso:** consentimento `false`. O aviso passa a aparecer também ao lado do relatório e do erro (antes, só sem análise): com os botões ativos, quem retira o consentimento precisa de um caminho para aceitar de novo sem ler outra vaga;
  - **botão:** `{ mode, bloqueio }`. O `mode` é `aprofundada` ("Reanalisar com IA") com um relatório na tela e `auto` ("Analisar vaga") nos outros casos, inclusive depois de um erro (o erro passa a ter o botão ao lado, para tentar de novo). O `bloqueio` é o do `analyzeBlock`, e o botão bloqueado fica desabilitado com o motivo, como hoje.
- **Clique:** o App despacha `{ type: "analisar", mode, agora }` e posta `{ kind: "analisar", mode }`, nada mais (D12). O redutor ignora o clique que a tela não oferece: outro `mode`, botão bloqueado ou envio em curso.

#### D20. "Enviando" (estado local, nunca vai ao SW)
- `PanelState.enviandoDesde`: a hora do clique aceito, no relógio do App. O clique aceito também tira da tela a análise anterior (relatório ou erro), como o `stage` depois de um resultado já fazia.
- **Desliga:** no próximo terminal do stream (`result` ou `error`); num `captura`; num `consentimento { dado: false }` (D17), que também tira da tela a análise `andamento`; numa `sessao` sem sessão; num `ready` sem envio; na queda da porta (as duas); e no "Reconectar". Um `stage` não desliga: troca o texto pelo progresso.
- **Invariante de estado:** `enviandoDesde !== null` implica conexão pronta, `api`, consentimento `true`, sessão autenticada e captura `pronto`; e só o clique aceito o liga. O teste de invariante (a busca em largura do `panel-session.test.ts`) prova as duas coisas com as ações novas.
  - A `sessao` sem sessão desliga o "enviando" mesmo sem o "Sair" cancelar a análise (D17): o botão volta bloqueado por `sem_sessao`, e o terminal que ainda chegar aparece.
- **Teto:** `ENVIANDO_TETO_MS = 55_000`, o `ANALYZE_STREAM_POLICY.totalMs` + 10 s, preso por teste (o painel nunca importa `src/api`). No teto, ou com o relógio que volta, o "enviando" desliga e a análise vira o erro local `SERVICO_INDISPONIVEL` (texto do catálogo pelo `code`, sem `requestId`), com o botão de volta.
  - **Residual aceito:** o SW pode passar dos 55 s (a renovação antes do envio, ou o 401 com reenvio). O terminal que chegar depois do teto ainda vale e troca o erro local pelo resultado. Se o usuário clicar antes disso, o SW ignora o `analisar` com outro em curso, e o terminal da análise em curso desliga o "enviando" novo.
- **Tique:** o mesmo intervalo de 1 s do "entrando" (`ENTRANDO_TIQUE_MS`), armado enquanto um dos dois estiver ligado. A ação `tique` confere os dois tetos e nunca posta nada ao SW.

#### D21. Textos
- `SENDING_TEXT` ("Enviando a vaga ao Trampo…"), antes do 1º `stage`, e `ANALYZE_LABELS`, um rótulo por `AnalysisMode` (exaustivo). Os dois entram no teste de "nenhum link, nenhum `<` ou `>`". Os erros seguem saindo só pelo `code` (D5): nem o `message` do servidor, nem o do SW, nem o do erro local do teto aparecem.

#### `[APPSEC]` sobre o desenho (sem veto)
Condições: (1) o `ready` continua estrito, e o `envio` é só booleano (B6); (2) o painel posta exatamente `{ kind: "analisar", mode }`, sem texto, `requestId` nem token; (3) o clique que a tela não oferece não liga o "enviando" (invariante); (4) nenhum relógio do painel posta ao SW; (5) os 10 relatórios hostis seguem derrubando a porta com os botões ativos, sem render e sem postagem depois; (6) nenhum texto novo com link, conta ou provedor.

#### Implementação do 04b-2 (2026-11-12, sessão 23, commit `14fb7d4`)
- **Código:** `src/messaging/protocol.ts` (`ready.envio`), `src/messaging/worker-port.ts` (`PortContext.envio`), `src/entrypoints/background.ts` (`envio: auth.api !== undefined`), `src/panel/panel-state.ts` (`api`, `enviandoDesde`, `analysisControl`, a ação `analisar`, o tique dos dois tetos, `ENVIANDO_TETO_MS` e `SENDING_TIMEOUT_ERROR`), `src/panel/texts.ts` (`ANALYZE_LABELS` e `SENDING_TEXT`), `App.tsx` (a constante `API_DO_ENVIO` saiu; o clique despacha e posta; um intervalo só para os dois relógios) e `Analysis.tsx` (`onClick` no botão e o `Sending`).
- **Decisões de implementação:** o redutor aceita o clique pela mesma `analysisControl` que a tela usa; o teto do "entrando" e o do "enviando" usam a mesma função de prazo, com o teto por parâmetro; o `SENDING_TIMEOUT_ERROR` é congelado e passa no `ApiErrorSchema`.
- **Provas:**
  - unidade: `test/panel-sending.test.ts` (novo, 46 casos) e o teste de invariante ampliado: a busca em largura ganhou os dois modos do clique, o `ready` sem envio, as capturas, os dois consentimentos, o `stage`, o resultado, o erro e o tique do teto do envio. Ela prova que o "enviando" só vale com conexão, API, consentimento, sessão e vaga pronta, e que só o clique oferecido o liga. A fila da busca passou a ser lida por índice (tirar do começo custava a fila inteira a cada estado);
  - E2E do painel (Edge, build de produção, porta falsa), 21 casos novos: o clique que posta exatamente `{ kind: "analisar", mode }`; o "Reanalisar" com `aprofundada`; o duplo clique com um envio só; o erro que devolve o botão; o teto de 55 s com o `page.clock` e a contagem dos `setInterval` vivos; a captura que limpa; a retirada do consentimento no meio; o bloqueio sem sessão e sem API; a queda da porta e o "Reconectar"; 3 formas de `ready` fora do contrato; e os 10 relatórios hostis de novo, com os botões ativos;
  - o handshake do build sem origens diz `envio: false` (`messaging.e2e.test.ts`), e o do build auth, `envio: true` (`handshakeWith`, usado pelo `auth.e2e.test.ts` e pelo `auth-lifecycle.e2e.test.ts`);
  - extensão com 2.066 testes e 100% nas 4 métricas; E2E 121/121 no Edge; typecheck, lint e depcruise (535 módulos) verdes.
- **Mutação, em primeiro plano, com sha256 conferido:**
  - `mut04b2.py` (scratchpad da sessão 23) 58/58: U-01 a U-41 pela unidade (o `ready`, cada regra que desliga o "enviando", o clique, o que a tela oferece, o teto e os textos) e Q-01 a Q-17 pelo E2E (a cola do `App.tsx`, do `Analysis.tsx` e do `background.ts`);
  - `mut05b2.py` (cópia na sessão 23, com as âncoras do teto, da `sessao`, do tique e do estado inicial atualizadas) 64/65: o D-03 é o equivalente de sempre;
  - `mut05b3.py` (cópia na sessão 23) 31/32: o A-05 é o equivalente de sempre. O A-18 (a constante `API_DO_ENVIO`) deixou de existir, e os U-05, U-29, U-40, Q-15 e Q-16 ocupam o lugar dele;
  - `mut05b1.py` (cópia da sessão 21) S-, P-, WP- e BG- 22/22.
- **`[APPSEC]`:** as 6 condições cumpridas, cada uma com teste. Sem veto.

### 6.5 E2E do envio com a API falsa (04b-3, desenho de 2026-11-12, sessão 23)

`[QA_EVALS]` + `[APPSEC]`, antes do código. Nada em `src/` muda nesta parte: só os falsos do `test/e2e/support`, os cenários e as provas. As emendas dos cenários 3, 4, 5 e 12 ficam no [ADR-004-extension-auth](ADR-004-extension-auth.md) §4.4 ("Emenda do 04b-3").

#### D22. `POST /v1/analyze` no BFF falso, nunca mais permissivo que o real
- **Barreiras, sempre antes de qualquer roteiro:** a origem exata da extensão (403 sem CORS); a rota na lista e o método `POST`; o corpo até 64 KiB (`HTTP_BODY_MAX_BYTES`; 413); `content-type: application/json` (415); JSON válido (400); `Authorization: Bearer` igual ao access de uma sessão **viva** no falso (emitido por ele e não girado, encerrado nem revogado; senão 401 com o `ApiError` `NAO_AUTENTICADO`); e o corpo no `AnalyzeJobRequestSchema` estrito, do mesmo pacote de contratos da API (400 `PAYLOAD_INVALIDO`).
- **Resposta padrão:** `200` em `text/event-stream; charset=utf-8`, na forma exata do ADR-017 D6: três `stage` e o `result`, com o relatório de fixture e o `requestId` do pedido.
- **Registro, sem valor de segredo:** cada pedido que passou das barreiras entra em `analyses` com o `requestId`, o `mode`, a plataforma, a versão do extrator, o `clientTruncated`, a contagem e o SHA-256 do texto, o **índice** do access apresentado na lista dos emitidos (nunca o token) e a resposta dada. O `RequestRecord` de sempre segue contando, por rota, a presença do `Authorization`. O falso conta também os streams abertos e os que o cliente fechou antes do fim (`analises.abortadas`): é a prova do cancelamento imediato (§6.3) e da ligação do `onRevoke` no `background.ts`.

#### D23. Roteiros novos (cuidado 23: só depois das barreiras, e só mais hostis)
- **`analyze`**, uma fila de 1 a 8 passos, um por pedido válido: `401` e `503` (com o `ApiError` do pedido), `fora_do_contrato` (500 com um corpo que não é `ApiError` e leva um canário de erro), `silencio` (um `stage` e o stream aberto, sem mais nada), `keep_alive` (um comentário `:` no meio), `depois_do_resultado` (um `stage` depois do `result`), `event_divergente` (o `event:` que não bate com o `type`) e `grande_demais` (uma linha sem fim acima de 64 KiB).
- **`refresh`**, uma fila de 1 a 4 passos, só para a renovação **válida** (corpo no contrato e envelope de sessão viva): `503` (a sessão segue viva no falso) e `segurar` (a resposta fica presa até o `POST /soltar`, que então gira o par; sem o `soltar`, é o "prazo" do cenário 5). A renovação presa cujo cliente desistiu sai da lista sem girar nada. **A troca continua sem roteiro.** A regra do 05c-2 ("a troca e a renovação não têm roteiro") muda só para a renovação, porque os cenários 3 e 5 do ADR-004 §4.4 pedem exatamente a renovação lenta e a renovação fora: os dois passos só recusam ou atrasam o que o falso aceitaria, e nenhum aceita o que ele recusaria.
- **`expiresIn`** (1 a 900): o prazo dos próximos pares emitidos, até o `zerar`. Só encurta a vida do token.
- **`POST /revogar`** (não é roteiro; é estado): encerra todas as sessões vivas no falso, como o logout em outro dispositivo (D11.6 do ADR-004). A renovação e a análise seguintes dão 401 pelas barreiras de sempre.
- Cada passo novo ganha, na unidade (`e2e-support.test.ts`), a prova de que o pedido inválido (origem, Bearer, tipo de conteúdo, corpo) não o consome.

#### D24. Cenário 3 redesenhado (o SW aceita uma análise por vez)
- "N=5 análises simultâneas" deixou de existir: o `analisar` com outro em curso é ignorado (D10). O *single-flight* da renovação fica provado pelo caminho real assim:
  1. `expiresIn` de 30 s no login (abaixo do limiar de 60 s: todo `accessToken()` renova) e a renovação `segurar`;
  2. **5 painéis** abertos clicam em "Analisar vaga" ao mesmo tempo: o SW aceita 1 e ignora 4, e 1 renovação fica presa no falso;
  3. a vaga muda (texto colado), o que cancela a análise em curso com o `accessToken()` dela ainda esperando; os 5 painéis clicam de novo, e a análise nova **se junta à mesma renovação** (dois chamadores, uma `Promise`);
  4. o `soltar` gira o par uma vez. O contador do BFF falso mostra **exatamente 1 renovação** e **1 análise** (a nova, com o access renovado), e os 5 painéis mostram o mesmo relatório.
- O controle positivo do "1": o mesmo fluxo sem a renovação presa faz 1 renovação por análise (2 no total).

#### D25. Provas negativas com o envio (cuidado 24)
- Os cenários 12, 3, 5 e 4 (nesta ordem, com a sessão do Google já aberta e a vaga capturada na aba) entram na sequência do `auth-negative.e2e.test.ts`, antes das provas, e o login volta no fim, porque as provas contam com a sessão aberta.
- **Texto de vaga canário**, montado em tempo de execução e posto na página da vaga: o controle positivo é o SHA-256 do texto que chegou ao BFF falso, igual ao do texto capturado (que contém o canário). Ele nunca aparece nas mensagens da porta, no DOM nem no heap do painel, no console de nenhum alvo, nem em `local`, `sync`, localStorage, IndexedDB e CacheStorage. Fica só onde o ADR-024 D4 manda: no `storage.session` do SW e na própria aba.
- O token canário continua fora do painel com a análise em curso (a renovação presa) e depois do resultado.

#### `[APPSEC]` sobre o desenho (sem veto)
Condições: (1) nenhuma barreira do BFF falso some nem afrouxa, e nenhum roteiro age antes delas; (2) o registro do falso nunca guarda token nem texto de vaga (só índice, contagem e hash); (3) cada "0" novo tem controle positivo, e controle nunca é canário; (4) todo valor com cara de segredo nasce em tempo de execução; (5) o prazo real de 20 s do SW no cenário do silêncio fica num teste só, com prazo explícito.

#### Implementação do 04b-3 (2026-11-12, sessão 23, commit `353b3c8`)
- **Código, só em `test/`:** `test/e2e/support/fake-auth.ts` (o `analyze`, as filas `analyze` e `refresh`, o `expiresIn`, o `revoke` e o registro `analyses`), `test/e2e/support/fake-servers.ts` (a rota, o stream SSE, a renovação presa, `analises { abertas, abortadas }` e o `POST /revogar`), `test/e2e/support/leaks.ts` (o Bearer só no logout e na análise), `test/e2e/analysis.e2e.test.ts` (novo, 20 casos), `test/e2e/auth-negative.e2e.test.ts` (4 cenários a mais na sequência e o texto de vaga canário) e `test/e2e-support-analyze.test.ts` (novo, 60 casos).
- **Decisões de implementação:**
  - o falso confere o Bearer antes do corpo, como a API; o texto entra no registro pelo hash do que chegou, antes do corte do contrato;
  - a renovação presa gira o par só na hora do `soltar` e sai da lista se o cliente desistir (o SW que estoura o prazo não deixa o falso com um par que ninguém recebeu);
  - o `zerar` encerra os streams abertos pelo servidor, sem contar como abortados;
  - o `expect.poll` não roda em `beforeAll` (cuidado 23): os preparos do `analysis.e2e.test.ts` usam uma espera própria;
  - no controle positivo do cenário 3, um painel só clica: sem a renovação presa a análise termina em milissegundos, e 5 cliques seguidos viram análises seguidas.
- **Achados:**
  - **F1-EXT-08 (UX, sem risco):** a análise e a sessão se contradizem quando a renovação é recusada antes do envio e quando ela falha de forma transitória depois do 401 da análise. O comportamento de hoje ficou preso em teste, e a correção virou tarefa no *BACKLOG §F1-EXT-08*;
  - **Chrome 157:** o caso "página restrita" do `capture.e2e.test.ts` usa `edge://version/`, que o Chrome 157 aborta na navegação (`net::ERR_ABORTED`). O arquivo não mudou nesta sessão, e a falha não passa pela extensão; fica registrada para o QA-04 e para a próxima sessão.
- **Provas:** extensão com 2.129 testes e 100% nas 4 métricas; E2E inteiro 145/145 no Edge em 3 rodadas (159 s, 167 s e 175 s); no Chrome 157, 143 passaram, 1 foi pulado pela tabela do `runtime.reload()` e 1 falhou (o achado acima); turbo `build typecheck lint test` 21/21 em série, sem cache (2m33s); depcruise sem violações (537 módulos); gitleaks 8.30.1 conferido pelo `checksums.txt` (o hash do `linux_x64` é o do `ci.yml`), 195 commits, 0 achados.
- **Mutação, em primeiro plano, com sha256 conferido:**
  - `mut04b3.py` (scratchpad da sessão 23) 68/68: F-01 a F-32 no `fake-auth`, G-01 a G-20 no `fake-servers` e K-01 a K-06 no `leaks` pela unidade (o F-30, a fila da renovação que soma em vez de substituir, sobreviveu na 1ª rodada e virou teste); X-01 a X-04 e X-11 a X-16 pelo `analysis.e2e.test.ts`: o `onRevoke` e o `onChange` fora do `background.ts`, o `cancel()` sem o abort, o reenvio com o token antigo ou com outro `requestId`, o `auth-service` sem o *single-flight*, o teto do stream em 1 MB, o prazo de inatividade em 2 s, o `envio` falso e o 2º 401 sem o `onUnauthorized(2)`;
  - `mut05c1.py` unidade 44/48, `mut05c2.py` R- e H- 20/24 e `mut05c3.py` U 19/20: os que não aplicaram são os de âncora mudada, que rodaram no `mut04b3.py` na forma nova (A-14 como F-16 e F-29, S-12 como G-13, R-14 como F-23, H-02 a H-04 como G-10, G-11 e G-15, U-14 como K-02 e K-06), mais o A-08 e o S-09, parados em âncoras de sessões anteriores;
  - `mut05c3.py` E1 e E2 (o `auth-negative.e2e.test.ts` com a sequência nova) 16/17, com o E-05 equivalente de sempre.
- **Cuidado com o lote de E2E:** um mutante que faz os testes estourarem o prazo em cascata leva minutos (o X-15 levou 552 s), e um lote que passa de 10 min vai para segundo plano com o mutante no disco. O repositório só volta a ser tocado depois do fim, com o sha256 conferido.
- **`[APPSEC]`:** as 5 condições cumpridas. Nenhuma fronteira nova (o threat model não muda): o `/v1/analyze` e o Bearer dele já estavam no T9 e no SR-21. Sem veto.

### 6.6 O código da análise sem token (F1-EXT-08, emenda ao D10 de 2026-11-12, sessão 24)

**Problema** (*BACKLOG §F1-EXT-08*, achado do 04b-3): a análise e a sessão se contradiziam em dois caminhos.
1. **Renovação recusada antes do envio:** o `accessToken()` volta sem token porque a renovação levou 401 e apagou a sessão. A sessão dizia "Sua sessão expirou"; a análise, `SERVICO_INDISPONIVEL` (portão 4).
2. **Renovação transitória depois do 401 da análise:** o `onUnauthorized(1)` volta sem token com a sessão viva. A sessão dizia "Conectado" com o serviço indisponível; a análise, `NAO_AUTENTICADO`.

**D26. Leitura `hasSession()` no `auth-service`.**
- `hasSession(): Promise<boolean>`: `true` se há sessão local gravada (`trampo/sessao/v1`), `false` se não há. **Nunca devolve o token** nem nada da sessão, e nunca rejeita.
- **A leitura que lança conta como "há sessão"** (`true`). É a regra do T30: a dúvida nunca empurra para um novo login, e o pior caso é mostrar "serviço indisponível" a quem já saiu.
- **Por que não o `view()`:** ele devolve a `SessaoView` (com o erro degradado, que a análise não usa) e, na leitura que lança, `FALHA_INTERNA` com `autenticado: false`: o contrário da regra acima. Além disso, o `view()` é do canal da sessão e sai da `WorkerAuth` (`Omit<AuthService, "view">`). O custo do `hasSession()` é o do `view()`: um `get` do `storage.session`, só nos dois caminhos de falha.
- O `AnalysisServiceDeps.auth` passa a `Pick<AuthService, "accessToken" | "onUnauthorized" | "hasSession">`: a menor capacidade, um booleano.

**D27. Regra do código.**

| Caminho | `hasSession()` | Código ao painel | Log |
|---|---|---|---|
| Portão 4: `accessToken()` sem token | `false` | `NAO_AUTENTICADO`, sem `requestId` | `analise_sem_token` |
| Portão 4 | `true` (ou a leitura lançou) | `SERVICO_INDISPONIVEL`, sem `requestId` (como antes) | `analise_sem_token` |
| 1º 401 e `onUnauthorized(1)` sem token | `false` | `NAO_AUTENTICADO` com o `requestId` (como antes) | `analise_recusada` |
| 1º 401 e `onUnauthorized(1)` sem token | `true` (ou a leitura lançou) | `SERVICO_INDISPONIVEL` com o `requestId` | `analise_indisponivel` |
| 2º 401 (`onUnauthorized(2)`) | não é lida | `NAO_AUTENTICADO` (como antes) | `analise_recusada` |

- O 2º 401 não muda: o `onUnauthorized(2)` apaga a sessão do token usado, e a contradição não existe ali.
- **Caso do 401 atrasado de outra sessão (E-02):** "Sair" e login novo durante a análise; o `onUnauthorized(1)` volta sem token e há sessão (a nova). A análise passa a dizer `SERVICO_INDISPONIVEL`, coerente com a sessão "Conectado". Antes dizia `NAO_AUTENTICADO`.
- **Corrida com o cancelamento:** o `hasSession()` é mais uma espera. Cancelada durante ela, nada sai (a geração já é conferida antes do terminal).
- Nenhum código, texto ou mensagem nova: o catálogo `LOCAL_ERROR_MESSAGES` e o `ERROR_TEXTS` do painel não mudam.

**`[APPSEC]` (sem veto, 3 condições):**
1. o `hasSession()` devolve só o booleano (teste de tipo e de valor) e não toca na rede (teste com o `api` espião);
2. a leitura que lança é `true` (teste);
3. o `mut04b1.py` roda inteiro de novo, com os mutantes novos do D26 e do D27, e o `mut05a3.py` e o `mut_ext07.py` rodam porque o `auth-service.ts` muda.

**E2E (`analysis.e2e.test.ts`):** o "cenário 4 pela renovação antes do envio" passa a esperar `NAO_AUTENTICADO` na análise; caso novo: o 401 da análise com a renovação 503 dá `SERVICO_INDISPONIVEL` na análise, com a sessão "Conectado" e o serviço indisponível.

**Chrome 157 (QA-04):** o caso "página restrita" do `capture.e2e.test.ts` usa `edge://version/`, que o Chrome aborta. Troca por uma página restrita que os dois navegadores abrem, sondada antes.

**Implementação da §6.6 (2026-11-12, sessão 24, `9efcc55`):**
- `auth-service.hasSession()` (um `get` do `authSessionStore`; `true` no `catch`) e o `withoutToken(motivoSemSessao, motivoComSessao, requestId)` no `analysis-service`, que também trata a rejeição do `hasSession` como sessão (defesa, porque o contrato diz que ele nunca rejeita). O `WorkerAuth` passa a expor o `hasSession` (a lista de chaves do `worker-auth.test.ts` mudou de propósito).
- Testes antes do código: 11 casos novos falharam pelo motivo certo (5 da análise, 6 do `hasSession`).
- E2E no Edge 157: 146/146 em 3 rodadas; Chrome 157: 145 e 1 pulado pela tabela, **sem a falha do `edge://version/`** (o `capture.e2e.test.ts` agora abre o `chrome://version/` e procura a aba pela URL que o navegador reporta, `chrome://` ou `edge://`).
- Mutação em primeiro plano, sha256 conferido: `mut04b1.py` 77/77 (o N-25 portado para o `withoutToken`; H-01 a H-12 novos); `mut05a3.py` 57/57; `mut_ext07.py` 38/39 (o Z-11 por desenho); `mut_ext08.py` 9/9; `mut04b3.py` X- 10/10 em 4 lotes; `mut_ext08_e2e.py` 2/2 (a regra desfeita derruba os dois cenários do E2E).
- **`[APPSEC]`:** as 3 condições cumpridas. Nenhuma fronteira nova: o booleano não sai do SW para o painel (o painel só vê o código do catálogo, que já existia). O threat model não muda.

## Emenda da sessão 34 (2026-11-27): D10, o `ApiError` aceito sem comparar o `requestId` (F1-EXT-09)

Pelo [ADR-017-analyze-job-and-stream](ADR-017-analyze-job-and-stream.md) (emenda da sessão 34, opção b): o Service Worker aceita o `ApiError` do servidor que passa no `ApiErrorSchema`, com qualquer `requestId` (UUID ou nulo), no corpo do status antes do stream e no evento `error`. A regra "nulo ou o do pedido" sai: a API real põe o id do servidor (o do log), e a comparação recusava todo erro real. A tabela do D10 não muda em mais nada: o 401 só renova com o `ApiError` `NAO_AUTENTICADO`, o corpo fora do contrato vira o código pelo status, e o painel nunca mostra o `message` do servidor. O "Código do pedido" passa a ser, no erro do servidor, o id que casa com o log da API.

## 6.7 Avaliação "concordo/discordo" no painel (F1-EXT-10, desenho de 2026-11-29, sessão 38)

`[ARCHITECT]` + `[APPSEC]`, antes do código. Base: o [ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) D4 (a rota, o 404 sem oráculo e a classe `feedback`) e §7.3 (fatia 4); o [ADR-004-extension-auth](ADR-004-extension-auth.md) D10 (B1 a B5, B9) e D11.4; o D10 e o §6.6 deste ADR (a renovação no 401 e a regra do código sem token). **Nenhum contrato público muda:** o `AnalysisFeedbackRequestSchema`, o `analysisFeedbackPath` e o `ApiErrorSchema` ficam como estão. O manifesto, a CSP, o extrator e as versões de prompt e de guarda também não mudam, e o BFF não muda.

#### D28. Mensagens novas na porta `trampo/sidepanel/v1` (Zod nas duas pontas; o `PROTOCOL_VERSION` fica 1, porque o painel e o SW saem no mesmo build, como no `analisar`)
- **Painel → SW, `avaliar`:** `z.strictObject({ kind: "avaliar", analysisId: z.uuid(), agreement, reason })`, com o `agreement` e o `reason` tirados do `AnalysisFeedbackRequestSchema.shape` (o motivo é um enum fechado e anulável, sem texto livre). Um `refine` impõe o motivo **só com "discordo"** (com "concordo", `reason: null`). Chave extra, id fora do UUID ou motivo com "concordo" derrubam a porta (SR-10).
- **SW → painel, `avaliacao`:** `z.strictObject({ kind: "avaliacao", analysisId: z.uuid(), resultado, requestId: z.uuid().nullable() })`, com `resultado` em `registrada | nao_guardada | nao_confirmada | sem_sessao | falha`. O `requestId` é o do `ApiError` do servidor, quando houver um no contrato (cuidado 40), ou `null`. Nenhum texto do servidor vai ao painel.

#### D29. O SW só avalia o relatório que entregou àquela porta
- O `analysis-service` registra, por porta, o `analysisId` de cada `result` que o `PanelHub` entregou a ela (um `WeakMap`; o `broadcast` passa a avisar cada porta que recebeu). A leitura sai pelo `deliveredReport(port)`. Uma porta que entrou depois do resultado não tem relatório, e a que caiu sai com a GC.
- O `feedback-service` (novo, `src/api/feedback-service.ts`) recebe o `avaliar` já validado e, **antes de qualquer rede**:
  1. confere que o `analysisId` é o `deliveredReport(port)`. Se não for (um painel comprometido, um id digitado ou de outra aba, ou a corrida com um resultado novo), ignora sem resposta e sem rede, com o log `avaliacao_fora_do_relatorio`. A corrida legítima não perde nada: o resultado novo já zerou a avaliação no painel (D32);
  2. aceita uma avaliação em curso por porta (`avaliacao_em_curso` para a segunda, sem resposta; a em curso responde);
  3. sem o `api` (build sem origens): `falha`, log `avaliacao_sem_api`;
  4. sem token: a regra do §6.6 D27 (`hasSession()` falso dá `sem_sessao`; verdadeiro, ou leitura que lança, dá `nao_confirmada`), log `avaliacao_sem_token`.
- **O consentimento de envio não é portão da avaliação.** O aviso do D2 trata da saída do **texto da vaga**, e a avaliação leva só o id da análise, o acordo e um motivo de lista fechada, por clique explícito do usuário. A retirada do consentimento deixa o relatório na tela (§6.3 D17), e a avaliação dele continua possível.

#### D30. A rota na lista `ROUTES` do `api-client` (o `fetch` continua só ali, B2 e B9)
- A `ROUTES` ganha a entrada pelo **padrão** `ANALYSIS_FEEDBACK_ROUTE`, com Bearer, o `AnalysisFeedbackRequestSchema` e 16 KiB de resposta (o 204 é vazio; o erro é o `ApiError`). A `ApiCall` ganha a variante `{ path: ANALYSIS_FEEDBACK_ROUTE, analysisId, body, accessToken }`. O caminho concreto sai **só** do `analysisFeedbackPath(analysisId)` do contrato, que lança fora do UUID, e o lançamento vira `pedido_recusado` (nada sai). O padrão nunca é enviado como caminho: um `path` cru igual ao caminho concreto, sem a variante, não está na lista.
- Vai pelo `post` de sempre: 10 s, as opções do B9 e só `content-type` e `authorization`. O BFF não muda. O `AuthConfig.api` do `auth-service` continua `Pick<ApiClient, "post">`.

#### D31. Cada resposta (tabela do `feedback-service`)

| Resposta da API | `resultado` | `requestId` ao painel | Log |
|---|---|---|---|
| 204 | `registrada` | `null` | nenhum |
| 404 com o `ApiError` `PROIBIDO` (a análise não guardada, o caso normal com o histórico desligado, ou de outro dono, sem oráculo) | `nao_guardada` | o do servidor | nenhum |
| 401 com o `ApiError` `NAO_AUTENTICADO` | `onUnauthorized(1, token do envio)` e o mesmo pedido de novo com o token novo; o 2º 401 chama `onUnauthorized(2, token do reenvio)` e dá `sem_sessao` | o do servidor | `avaliacao_recusada` |
| 401 e a renovação sem token | a regra do D27: `sem_sessao` sem sessão; `nao_confirmada` com ela ou na dúvida | o do 1º 401 | `avaliacao_recusada` ou `avaliacao_indisponivel` |
| 429, 5xx, `sem_resposta` e `resposta_ilegivel` | `nao_confirmada` (o upsert é idempotente: repetir é seguro) | o do servidor, se houver | `avaliacao_indisponivel` |
| qualquer outro status (200, 400, 403, 404 sem `PROIBIDO`, 413…) e `pedido_recusado` | `falha` | o do servidor, se houver | `avaliacao_violacao` |
| dependência que lança | `falha` | `null` | `avaliacao_falha_interna` |

- Não há 3º envio (o tipo `1 | 2` do `onUnauthorized`). O log leva só motivos da lista fechada `FEEDBACK_LOG_REASONS`, nunca o `analysisId`, o token, o status nem o corpo (T23). A resposta vai só à porta que pediu.

#### D32. O estado no painel (`panel-state.ts`, puro)
- `PanelState.avaliacao`: `{ estado: "livre" }`, `{ estado: "enviando", desde }` ou `{ estado: "resposta", resultado, requestId }`. Só em memória, nunca em `storage` (B1).
- **Zera sempre que a `analise` muda** (outro relatório, um `stage`, um erro, a captura, o clique em "Analisar", a queda e o teto do envio): a avaliação é do relatório que está na tela. A retirada do consentimento não muda a `analise` concluída, então não zera.
- **`feedbackView(state)`** (o mesmo para a tela e para o redutor, como o `analysisControl`): nada sem conexão pronta ou sem relatório na tela. Com relatório, mostra a resposta (se houver), o "enviando" e a oferta dos botões. A oferta exige o `api` do `ready`, a sessão autenticada, nenhum envio em curso e nenhuma resposta final (`registrada` e `nao_guardada` são finais; `nao_confirmada`, `sem_sessao` e `falha` deixam tentar de novo).
- **Clique `avaliar { agreement, reason, agora }`:** aceito só com a oferta e com o motivo só em "discordo". O App posta `{ kind: "avaliar", analysisId, agreement, reason }` **só quando o redutor aceitaria**, com o `analysisId` lido do relatório na tela (nunca de um campo). O duplo clique não manda dois pedidos: o primeiro tira os botões da tela, e o SW recusa o segundo em curso.
- **A resposta `avaliacao`:** vale só com o envio em curso e o mesmo `analysisId` do relatório na tela; fora disso é ignorada (a resposta atrasada de um relatório que já saiu). Não é violação de contrato: a forma é do contrato.
- **Teto `AVALIANDO_TETO_MS = 40_000`:** 3 × o `API_CLIENT_POLICY.timeoutMs` (o envio, a renovação e o reenvio) + 10 s, preso por teste (o painel nunca importa `src/api`). No teto, ou com o relógio que volta, a resposta vira `nao_confirmada` local, sem `requestId`. O tique é o mesmo intervalo de 1 s, armado também enquanto a avaliação estiver em curso.

#### D33. Textos (`texts.ts`, catálogos exaustivos por enum)
- A pergunta "Você concorda com esta nota?"; "Concordo com a nota" e "Discordo da nota"; um rótulo por motivo do contrato e "Sem motivo"; "Enviando a sua avaliação…".
- Por resultado: `registrada` "Avaliação registrada. Obrigado!"; `nao_guardada` "Esta análise não foi guardada, então não dá para avaliá-la." com o convite "Para avaliar as próximas, entre no portal do Trampo, abra Conta e ligue a opção 'Guardar o meu histórico por 90 dias'." **em texto, sem link** (o lint do D5 continua valendo); `nao_confirmada` "A avaliação não foi confirmada. Tente de novo."; `sem_sessao` "A sua sessão não foi aceita. Entre de novo para avaliar."; `falha` "Não deu para registrar a avaliação.". O `requestId` aparece como "Código do pedido", como no erro da análise.
- Todos entram no teste de "nenhum link, nenhum `<` ou `>`".

#### D34. Barreiras e superfície
- **B1 a B5 intactas:** o painel não ganha rede, armazenamento nem import de `src/auth` ou `src/api`. A avaliação passa pela porta, o motivo escolhido pelo usuário fica num `<select>` local do componente, e o clique só avisa o App. O manifesto e a CSP do painel não mudam.
- **Nenhum texto livre** sai do painel (o motivo é enum), e nenhum texto do servidor entra (só o código do resultado e o `requestId`).

#### `[APPSEC]` sobre o desenho (sem veto; condições numeradas)
1. O `avaliar` é estrito, com o `refine` do motivo: chave extra, id fora do UUID e motivo com "concordo" derrubam a porta (teste do protocolo e do `worker-port`).
2. O SW só manda o `analysisId` do último relatório entregue àquela porta. O id de outro relatório, de outra porta ou de porta sem relatório não sai (teste de unidade com o `api` espião, sem nenhuma chamada).
3. O caminho só sai do `analysisFeedbackPath`; o Bearer só pelo `AccessTokenSchema`; nenhum cabeçalho novo; as opções do B9 (teste do `api-client`).
4. O 401 renova com o token capturado no envio e reenvia uma vez; o 2º 401 chama o `onUnauthorized(2)` com o token do reenvio; nunca um 3º envio (teste).
5. O painel nunca mostra o `message` do servidor, e o "Código do pedido" é o do servidor (o BFF falso carimba o id dele, cuidado 40).
6. Um envio por vez e por relatório: o duplo clique dá um pedido só no BFF falso (E2E), e o estado nunca vai a `storage` (lint B1 e o E2E das áreas de armazenamento).
7. O texto do 404 não tem link nem URL (teste do catálogo e o E2E que varre o DOM).
8. O log só com a lista fechada, sem o `analysisId` (teste).

#### Plano de testes e mutação
- **Unidade, antes do código:** o protocolo (as duas mensagens, o `refine`); o `worker-port` (`onRate`); o `api-client` (a rota pelo contrato, o UUID, os cabeçalhos, os códigos); o `panel-hub` (o aviso por porta entregue); o `analysis-service` (o `deliveredReport`); o `feedback-service` (a tabela do D31 inteira, a ordem dos portões, o 401 com a renovação); o redutor e o `feedbackView` (a oferta, o motivo, o teto, a resposta atrasada, o zerar), e a busca em largura do invariante com as ações novas; os textos.
- **E2E no Edge, 3 rodadas:** a rota no BFF falso imitando a API real (as barreiras de sempre, o corpo de 256 bytes, o parâmetro UUID, o 404 `PROIBIDO` sem oráculo com o id do servidor, a análise "guardada" só quando o falso foi mandado guardar) e os roteiros 429, 503 e 401; no `analysis.e2e.test.ts`, o 204, o 404 da análise não guardada, o 429, o 503, o 401 com a renovação e o duplo clique; no `panel.e2e.test.ts` (porta falsa), o que o painel posta e os relatórios hostis de novo.
- **Mutação `mut_ext10.py`:** o id digitado aceito; o id de outro relatório aceito no SW; o motivo com "concordo"; o segundo envio permitido; o estado em `storage`; o 404 com o texto do 503; o `ApiError` sem o id do servidor; a rota fora do contrato; e as regras do D31 e do D32, uma a uma.

#### Implementação da §6.7 (2026-11-29, sessão 38)
- **Código:** `src/messaging/protocol.ts` (o `avaliar` com o `refine`, a `avaliacao`, o `FEEDBACK_RESULTS`), `src/messaging/worker-port.ts` (o `onRate` com a porta e só os três campos), `src/messaging/panel-hub.ts` (o `send` diz se entregou; o `broadcast` avisa cada porta que recebeu), `src/api/api-client.ts` (a rota pelo padrão, com o `concretePath` do contrato; o `analysisId` recusado nas rotas sem parâmetro), `src/api/analysis-service.ts` (o `deliveredReport`), `src/api/feedback-service.ts` (novo), `src/panel/panel-state.ts` (a `avaliacao`, o `feedbackView`, o `acceptsFeedback`, o zerar pela identidade da `analise` e o teto), `src/panel/texts.ts`, `Analysis.tsx` (o `Feedback`, com `key` por relatório), `App.tsx` e `background.ts`.
- **Ajustes ao desenho, decididos na implementação:**
  - **D31:** o 401 **sem** o `ApiError` `NAO_AUTENTICADO` vira `nao_confirmada` (`avaliacao_indisponivel`), e não `falha`: a ambiguidade nunca empurra para um novo login (T30), como no `codeForStatus` da análise;
  - **D32:** o App não confere mais o `acceptsFeedback` antes de postar. O mutante Q-01 (o App posta sem conferir) sobreviveu por ser **equivalente**: os botões só existem com a oferta do `feedbackView` (o mesmo critério do redutor), o "Concordo" sempre manda o motivo nulo, e o React tira os botões no mesmo evento do clique. A trava redundante saiu, como as do 04b-1; o redutor e o SW (uma avaliação em curso por porta, e o `refine` que derruba a porta) continuam.
- **BFF falso:** a rota com as barreiras de sempre e a regex fechada do caminho cru (`..`, `%2F`, a barra dupla, as maiúsculas e a query dão o 404 de rota desconhecida), o corpo de até 256 bytes, o JSON declarado, o Bearer de sessão viva, o parâmetro e o corpo do contrato, o 404 `PROIBIDO` com o id do servidor, e os roteiros `historico` (a análise do stream padrão fica guardada) e `feedback` (`401`, `429` e `503`). A regra de vazamento (`leaks.ts`) passou a esperar o Bearer também na avaliação, e os três testes que comparam os contadores do falso ganharam `feedback: { ok: 0, recusado: 0 }` (os fluxos de login não avaliam).
- **Provas:** testes antes do código (vermelhos pelos módulos e funções ausentes, pela rota fora da lista e pelo `analysisId` aceito no logout). Extensão com **2.326 testes** e 100% nas 4 métricas (o `test/e2e/support/**` também); typecheck e lint verdes; a varredura B5 do `manifest.test.ts` e o lint B1 de novo. **E2E no Edge: 3 rodadas de 159/159** com o código final (o painel com a porta falsa, 7 casos: o que posta, o motivo, o duplo clique, o 404 a 320 px sem rolagem, a resposta de outro relatório, a forma errada que derruba a porta, e o teto de 40 s pelo relógio falso; o SW real com o BFF falso, 6 casos: o 404 com o id do servidor e sem link, o 204 com o motivo, o 429 e o 503 com a 3ª tentativa, o 401 com a renovação, o duplo clique com um pedido só, e outra porta sem relatório entregue que não manda nada).
- **Mutação, em primeiro plano, com `anchors_check`, `git add` e `tree_check` antes e depois:** `mut_ext10.py` (scratchpad da sessão 38) **52/52**: K- 5, W- 1, A- 6, D- 4, F- 15, U- 12, X- 2, L- 1 (o `sessionStorage` no App barrado pelo lint B1) e Q- 6 pelo E2E (lotes de 3 e 4). Na 1ª rodada, o D-02 (o relatório registrado sem ter chegado) sobreviveu, mascarado pelo `hub.has` do `deliveredReport`: o contrato do `broadcast` ganhou o teste próprio (`test/panel-hub.test.ts`). O Q-01 saiu como equivalente (acima).
- **`[APPSEC]`:** as 8 condições cumpridas, cada uma com teste e mutante: (1) K-01 a K-03; (2) F-01, D-01 a D-04 e Q-07; (3) A-01 a A-06; (4) F-07 a F-09; (5) F-06, K-04 e K-05; (6) F-02, F-03, U-11, L-01 e os dois duplos cliques do E2E; (7) X-01, X-02 e o E2E que varre o DOM; (8) F-13. Nenhuma fronteira nova: a rota e o Bearer já estavam no T38 e no SR-21. Sem veto.

## 6.8 O painel ocioso (F1-EXT-11, emenda da sessão 55, 2026-12-21; Nível Verde)

**Prova antes do desenho.** O E2E novo `idle.e2e.test.ts`, num driver CDP por `--remote-debugging-pipe` anexado só à página do painel (o Playwright se anexa a todo SW e o manteria vivo, o P12 do `browser.ts`; o 1º passo do caso confere o SW **sem** depurador), no Edge 159.0.4402.72 com o build de produção: o painel `pronto` até os 29 s; **aos 30 s, 0 SW vivo e a conexão em `desconectado`** (2 de 2 rodadas). É o relógio de ociosidade do MV3 (desde o Chrome 114, a porta parada não o reinicia; uma chamada de API da extensão reinicia, desde o Chrome 110). O relatório some porque a área da análise exige a conexão pronta, e o clique na vaga seguinte acorda um SW novo que o painel não alcança (só o "Reconectar" mudava a tela).

- **D33 (o SW vivo enquanto houver painel):** o `keepalive.ts` (SW) arma **um** intervalo de 20 s (`KEEPALIVE_INTERVAL_MS`, abaixo dos 30 s) quando a 1ª porta confiável manda o `hello`, e o desarma no `onDisconnect` da última. A cada tique, só `browser.runtime.getPlatformInfo()`: sem rede, sem dado, sem permissão, sem log; a falha (rejeição ou exceção) é engolida e o intervalo segue. A ligação é o `PortContext.keepAlive`, chamado pelo `worker-port.ts` no `hello`, antes do `onReady` (testável sem navegador). Sem painel aberto, o SW volta a suspender como antes.
- **D34 (a religação limitada no painel):** na queda `porta_fechada`, e só nela, o painel religa sozinho até **3** vezes seguidas, esperando **3 s, 10 s e 30 s** (`RELIGAR_ESPERAS_MS`). O redutor ganha o `religacoes` (0 a 3) e a ação `religar`, aceita só com a queda `porta_fechada` e o teto não alcançado; ela recomeça do estado inicial com a geração seguinte e `religacoes + 1`. O contador zera no fim de um handshake completo (a `sessao`, a última mensagem do D12 do ADR-004) e no clique em "Reconectar" (gesto do usuário). O App só arma o `setTimeout` do `autoReconnectDelay(state)`, a função pura do redutor; o "Reconectar" continua na tela durante a espera, e o texto da conexão diz que a religação está em curso. Na `resposta_invalida`, a queda segue definitiva.
- **D35 (o relatório na queda):** sai da tela, como hoje. **Recusada** a opção de mantê-lo como "desatualizado": a avaliação é presa à porta que recebeu o relatório (D29, `deliveredReport(port)`), então o relatório de uma porta morta não poderia ser avaliado; e a `captura` do handshake zera a análise por desenho (a captura nova é outra vaga), o que exigiria distinguir as duas no painel. Com o D33, a queda vira rara; o "Analisar" de novo cai no cache da API.
- **Alternativas recusadas:** (1) um `ping` do painel pela porta: muda o protocolo `trampo/sidepanel/v1` (uma mensagem nova nas duas pontas e no Zod) sem ganho, porque a chamada de API já reinicia o relógio; (2) o `chrome.alarms`: permissão nova (aparece na loja) e período mínimo de 30 s, no limite do relógio; (3) o `offscreen`: permissão nova e um documento a mais.
- **`[APPSEC]` (sem veto; o "sem laço" da condição 3 do 05b-3 preservado como "sem laço de falha"):** (1) o keepalive só arma com porta **confiável** depois do `hello` (a porta de content script ou de outra página cai antes, no `checkPanelPort`; a confiável sem `hello` não arma); (2) desarma no `onDisconnect` da **última** porta, nunca antes (nenhum SW eterno sem painel); (3) o tique é só o `getPlatformInfo()`, sem rede, dado, permissão nem log, e a falha é engolida sem derrubar o intervalo; (4) um intervalo só, por mais portas que haja, e a mesma porta com dois `hello` conta uma vez; (5) a religação só na `porta_fechada`, no máximo 3 seguidas sem handshake completo, com espera crescente, e a geração muda de 1 em 1 só pelo "Reconectar" aceito ou pela `religar` aceita; (6) o protocolo, o `manifest.json` (nenhuma permissão nova) e o `panel-csp.ts` intactos; (7) nenhum log de conteúdo. Uma série sem fim de religações exigiria um SW que completa o handshake e morre logo depois, a cada vez: é um SW saudável (o nosso código), não uma falha em laço, e cada volta custa ao menos 3 s. **Residual:** o SW fica vivo enquanto o painel estiver aberto (o token já vive no `storage.session` enquanto a sessão durar); nenhuma linha nova na §9 do threat model.
- **Provas planejadas:** o redutor e o `keepalive.ts` com TDD (vermelhos primeiro) e 100% nas 4 métricas; o teste de propriedade da geração estendido à `religar`; o E2E `idle.e2e.test.ts` (o painel pronto e o SW vivo depois de 45 s; o SW parado pelo navegador e o painel religado sem clique); a Mutação Direcionada no `mut_panel_idle.py`, um mutante por condição.

## 6.9 A religação silenciosa (HITL-066 2ª rodada, `painel2`; emenda da sessão 56, 2026-12-21; Nível Verde)

**O pedido.** Na 2ª rodada do HITL-066, o painel parou de cair aos 30 s (o D33 funcionou), mas a queda que ainda acontece (o SW encerrado pelo navegador, a extensão recarregada) mostrava o texto "A conexão com o Trampo caiu. Reconectando sozinho…", o botão "Reconectar" e a tela vazia. O humano pediu: nenhum aviso nem estado visível de queda ou religação; a tela fica como estava, a religação acontece em silêncio, e o "Analisar" clicado com a porta caída religa em silêncio antes de mandar o pedido. Decisão de UI sem custo, sem contrato público novo e sem risco residual novo: Nível Verde.

- **D36 (a tela estática na religação silenciosa):** a função pura `silentReconnect(state)` diz que há uma religação silenciosa em curso: a porta caiu (`porta_fechada`) e o `autoReconnectDelay` ainda oferece uma espera, **ou** a porta nova da religação ainda não completou o handshake (o campo novo `religando`, ligado pela `religar` aceita e desligado pela `sessao`). Nesse intervalo, a tela renderiza a `panelView(state)`: o mesmo estado com a conexão `pronto` e sem queda. O texto "caiu", o "Reconectar" e a tela vazia só aparecem **depois do teto** (as 3 religações seguidas sem handshake completo do D34), e a `resposta_invalida` segue visível e definitiva. A `religar` aceita deixa de recomeçar do estado inicial: guarda o que está na tela (`api`, `captura`, `consentimento`, `sessao`, `analise`, o "entrando" e o último "Sair") e muda só a geração, o contador, a conexão (`conectando`) e o `religando`. O "Reconectar" (só depois do teto) recomeça do estado inicial, como antes. O atributo `data-connection` continua com a conexão real (é o gancho dos testes, sem texto para o usuário). Um clique que não é o "Analisar" com a porta caída (sem porta viva no App) **religa já** (a mesma `religar`, aceita pelo mesmo critério) e não é mandado: o usuário repete, e o texto colado fica no campo.
- **D37 (o "Analisar" com a porta caída):** na religação silenciosa, o redutor aceita o clique no botão que a `panelView` oferece (o `analysisControl` dela, no mesmo modo e sem bloqueio) e o guarda no campo novo `pendente` (o modo), com o "enviando" ligado como num clique comum; se a porta ainda estiver caída, a mesma ação já religa (geração + 1, contador + 1: conta para o teto). Nada sai pela porta antes do fim do handshake. Na `sessao` da porta nova, o pedido só segue se o estado atualizado ainda o permitir (a API, o consentimento, a sessão e a captura `pronto`); senão, o pedido e o "enviando" caem, e o botão volta como a lógica mandar. Uma `captura` do handshake **diferente** da que estava na tela descarta o pedido (nunca analisar uma vaga que não é a que o usuário viu). O App manda o `{ kind: "analisar", mode }` de sempre pela porta nova e confirma com a ação `pendente_enviado`. A porta nova que cai de novo mantém o pedido enquanto houver religação silenciosa; no teto, o pedido e o "enviando" caem. O teto do "enviando" (55 s, D20) também derruba o pedido.
- **D38 (o relatório na religação silenciosa; substitui o D35 em parte):** o relatório **fica na tela**. Os dois motivos do D35 viram regras: (1) a avaliação é presa à porta que recebeu o relatório (D29), então, na queda, o relatório na tela vira **herdado** (o campo novo `herdada`) e os botões "Concordo/Discordo" somem dele (a resposta já registrada continua visível; a avaliação em curso vira "não confirmada"); (2) a `captura` do handshake igual à da tela (o mesmo estado e os mesmos metadados) não zera a análise, e a diferente zera, como antes. A análise em curso na queda (o "enviando" sem pedido guardado, ou o andamento) vira o erro do catálogo `SENDING_TIMEOUT_ERROR` ("O painel não recebeu a resposta da análise a tempo."), porque o terminal dela nunca chega à porta nova (o `analysis.attach` só entrega as análises seguintes): é um texto honesto sobre a análise, não um aviso de queda. O relatório novo (qualquer mudança da análise) nunca é herdado.
- **Alternativas recusadas:** (1) uma fila genérica de cliques refeitos depois do handshake (o "Entrar", o "Sair", o consentimento, o texto colado): cada um exigiria refazer o portão e o efeito local no estado novo, para um caso raro com o D33; fica só o "Analisar", o pedido do humano; (2) comparar a vaga pela URL ou pelo título: o painel não recebe nenhum dos dois (ADR-024 D4), e a captura igual por metadados é o limite do que ele sabe; (3) um `ping` ou uma mensagem nova de "retomar": muda o protocolo `trampo/sidepanel/v1`.
- **`[APPSEC]` (sem veto):** (1) o teto do D34 vale para toda religação, automática ou pelo clique, e depois dele a queda volta a ser visível (falha visível, nunca um laço silencioso); (2) a `resposta_invalida` nunca é mascarada: a `recusada` desliga o `religando`, apaga o pedido e tira a análise da tela; (3) o pedido guardado só sai pela porta nova, depois do handshake completo e do portão refeito no estado atualizado, e a captura diferente o descarta; (4) o protocolo (a mesma mensagem `analisar`), o `manifest.json` e o `panel-csp.ts` intactos; o painel segue sem armazenamento, rede nem token (B1 a B5); (5) o relatório herdado não pode ser avaliado (D29); (6) nenhum log de conteúdo; (7) o `data-connection` real não tem texto para o usuário. **Residual:** por até cerca de 43 s (3 s + 10 s + 30 s), a tela pode mostrar um estado que o SW já mudou (por exemplo, a sessão expirada); toda ação é conferida de novo pelo SW e pelo handshake. Uma vaga nova capturada durante a queda com os **mesmos** metadados da anterior (o mesmo número de caracteres e a mesma origem) deixaria o relatório anterior na tela até a próxima análise; é só tela (o painel nunca tem o texto), e o relatório mostra o cargo que analisou. Nenhuma linha nova na §9 do threat model.
- **Provas:** o redutor e as funções puras com TDD (vermelhos primeiro) e 100% nas 4 métricas; o teste de propriedade da geração estendido; os E2E do painel com a porta falsa (a queda sem aviso, o "Analisar" que religa e manda o pedido depois do handshake, a captura diferente que o descarta, o teto que volta a mostrar o "Reconectar"); os E2E com o SW real (a religação automática no lugar do clique); a Mutação Direcionada no `mut_panel_silent.py`, um mutante por condição.

## 6.10 O popup compacto e o relatório guardado (emenda da sessão 58, 2026-12-22; autorização explícita do humano)

**O pedido.** O clique no ícone abre um cartão compacto com o essencial (sessão, aceite, "Analisar vaga", nota, veredito e resumo), e um botão leva ao painel lateral completo **sem analisar de novo**.

- **D39 (duas páginas, um protocolo):** o popup usa a mesma porta, o mesmo redutor e o mesmo hook (`use-panel.ts`) do painel. O Service Worker reconhece a página pelo caminho que o navegador escreve no remetente (`PANEL_PAGES`, lista fechada), nunca por uma mensagem.
- **D40 (a leitura da aba):** no `hello` do popup, o Service Worker lê a aba da frente **antes** de mandar o estado. A tela mostra "Lendo a vaga desta aba…" até lá, então nunca aparece a vaga anterior com o botão ligado.
- **D41 (reabrir não perde nada):** o popup fecha a cada clique fora dele. Reaberto na mesma aba, com a mesma plataforma e o mesmo texto, nada muda: a análise em curso continua e o relatório fica. Texto diferente é outra vaga.
- **D42 (o último relatório, emenda ao D29 e ao D38):** o Service Worker guarda **um** relatório no `storage.session` e o entrega, na mensagem nova `relatorio`, à porta que abre depois dele. A porta que o recebe pode avaliá-lo. No meio de uma análise, a porta nova recebe o estágio em curso.
- **D43 (quando o relatório some):** com a vaga trocada, a análise nova, a retirada do aceite, o "Sair" e **todo login**. Sem conta aberta, não é entregue.
- **D44 (o que o popup não tem):** a composição da nota, o reanalisar, a avaliação e o texto colado ficam no painel lateral. Nenhum link.
- **O aviso de envio (correção de um erro da própria sessão 58):** o painel dizia "o endereço da página não é enviado", o que deixou de ser verdade com o segundo aceite do [ADR-037-history-score-detail-and-job-identity](ADR-037-history-score-detail-and-job-identity.md). O texto novo diz que a empresa e o endereço só vão ao servidor do Trampo com aquele aceite, e nunca à IA. O `CONSENT_VERSION` passa a `aviso-2`: quem já tinha aceitado aceita de novo. O texto errado nunca chegou ao `master`.
- **`[APPSEC]`, achado e fechado na sessão:** o relatório guardado podia passar de uma conta para a próxima no mesmo navegador, em dois casos: a sessão recusada pelo servidor cai sem passar pelo "Sair", e a análise que termina depois do "Sair" grava de novo. O D43 fecha os dois, com caso de unidade e no navegador real.
- **Provas:** a extensão com 2.621 testes e 100% de cobertura; Mutação Direcionada com 25 de 26 mortos (o R-08 é redundante: a porta que falha sai da lista, e a avaliação já a recusa); o E2E do popup com o clique real, o painel aberto pelo botão e uma análise só; a CSP do popup no `csp.e2e.test.ts`, que roda no CI. O `popup.e2e.test.ts` roda só na estação.
- **Dois fatos do ambiente de teste:** o Edge recém-aberto fecha qualquer popup cerca de 6 s depois da partida (o E2E espera isso passar), e o Playwright não lista o popup como página (o E2E o controla pelo CDP).

## 6.11 O atalho, o "Copiar resumo" e a acessibilidade do popup (sessão 59, 2026-12-22; pedido do humano no next-step)

- **O atalho:** o comando `_execute_action` abre o mesmo popup, com o mesmo `activeTab` do clique e nenhuma permissão nova. A tecla é **Alt+Shift+V**, e não a `Alt+Shift+T` do exemplo do pedido: o Edge aceita o manifesto com ela e deixa o atalho **vazio, sem aviso**, porque já a usa para focar a barra de ferramentas (medido no Edge da estação). O E2E pergunta ao navegador (`commands.getAll`) se a tecla foi atribuída. Quem já tem outra extensão nela escolhe outra nas configurações do navegador.
- **"Copiar resumo"** (popup e painel): texto puro com a nota, o veredito, o resumo, os pontos fortes e os de atenção. O contrato já barra HTML e endereço nesses campos. O cargo, a empresa, o endereço e o código da análise não entram. A escrita só acontece no clique, sem a permissão `clipboardWrite`, e a área de transferência nunca é lida. O E2E troca a escrita por um registro, para não mexer na área de transferência de quem roda o teste, e confere o foco e o gesto que o navegador exige.
- **O foco inicial** vai para a ação principal e a acompanha quando a tela muda, só se a pessoa não o levou a outro lugar. **`[APPSEC]`:** no aviso de envio ele vai para o **aviso**, nunca para o "Concordo". Um Enter distraído não pode virar consentimento.
- **O leitor de tela** ouve a nota e o veredito por uma região que existe desde a abertura (uma região criada junto com o texto pode não ser anunciada).
- **O contraste:** as etapas pendentes usavam `opacity: 0.7` e ficavam abaixo do AA; a transparência saiu. O teste calcula o contraste de cada par de cores do tema.
- **O zoom de 200%** cabe sem corte (780 px, com o teto de 800 px do navegador para um popup).
