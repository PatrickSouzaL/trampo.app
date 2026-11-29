---
tipo: adr
id: ADR-007
titulo: "Borda da API (E0): só JSON, 413 antes do parse, 415 para compressão, timeouts explícitos, trustProxy fechado e CORS por hook próprio"
status: aceito
aprovacao: "Decisão técnica interna ([ARCHITECT] + [APPSEC]), dentro do ADR-001 §5.1 aprovado no HITL-001. Não muda contrato público."
data: 2026-10-19
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)"]
escopo: "F1-API-01 (apps/api/src/presentation e main.ts)"
substitui: null
relacionados: ["[ADR-001-hybrid-engine-and-monorepo](ADR-001-hybrid-engine-and-monorepo.md)", "[threat-model](../threat-model.md)", "[contratos-zod](../contratos-zod.md)", "*BACKLOG*"]
---

# ADR-007: Borda da API (E0)

## 1. Contexto

O ADR-001 §5.1 fixa a ordem da borda: `onRequest` sem ler o corpo → parser → `preValidation`. O **SR-07** exige 413 **sem** parse para corpo acima de 64 KiB, e 415 para tipo não JSON ou `Content-Encoding` diferente de `identity`. Os padrões do Fastify 5.12.7 são inseguros em três pontos:

- `requestTimeout: 0` **sobrescreve** o padrão de 300 s do Node e deixa a recepção sem prazo;
- `connectionTimeout: 0`;
- o Node só confere `headersTimeout` e `requestTimeout` a cada `connectionsCheckingInterval`, que é de 30 s.

Além disso, o parser `text/plain` vem registrado por padrão.

JWT (F1-API-02) e rate limit (F1-API-03) estão **fora** deste ADR. Eles entram no mesmo `onRequest`, depois do CORS.

## 2. Decisões

### D1. Um só parser, JSON
- O parser `text/plain` é removido. Fica só o `application/json` padrão do Fastify (`secure-json-parse`), com `onProtoPoisoning` e `onConstructorPoisoning` em `'error'` **declarados de forma explícita** (T17).
- **Refinamento do ADR-001:** a checagem de tipo de mídia sobe para o `onRequest`, antes de ler o corpo, porque é mais barata. Ela vale para POST, PUT e PATCH e para qualquer requisição que carregue corpo (`Transfer-Encoding` ou `Content-Length` diferente de 0). Regras:
  - a essência precisa ser exatamente `application/json`; senão, 415;
  - o `charset` só pode faltar ou ser `utf-8` (RFC 8259); senão, 415.
- O 415 do próprio parser do Fastify continua como segunda camada.

### D2. `Content-Encoding`
- Ausente ou `identity` (ignorando caixa e espaços). Qualquer outro valor dá 415, inclusive a lista `gzip, identity` e o valor vazio.
- Nenhum plugin de descompressão é registrado (T18.6).

### D3. `bodyLimit = HTTP_BODY_MAX_BYTES` (65.536 bytes)
- Vem de `@trampo/contracts/limits` e vale para a instância inteira.
- O Fastify recusa pelo `Content-Length` antes de ler o corpo e também pela contagem durante o *streaming* (`chunked`).
- Nenhuma rota pode aumentar esse limite.

### D4. Timeouts (constantes da presentation; revisar no S-5 / ADR-003)
| Opção | Valor | Por quê |
|---|---|---|
| `headersTimeout` | 5 s | Anti-*slowloris* nos headers. |
| `requestTimeout` | 10 s | Recepção completa (headers + 64 KiB). Não limita a **resposta**, então o SSE não é afetado. |
| `connectionTimeout` | 30 s | Ociosidade do socket. Fica acima do `ANALYSIS_DEADLINE_MS` (12 s), para não derrubar um SSE sem evento. |
| `keepAliveTimeout` | 5 s | O padrão do Node. O padrão de 72 s do Fastify segura sockets à toa. Atrás de um balanceador, ele precisa ser **maior** que a ociosidade do LB: revisar no S-5. |
| `connectionsCheckingInterval` | 1 s | Sem isso, os dois prazos acima só valem com até 30 s de atraso. |

- Os valores ficam em código, sem variável de ambiente: um botão a menos para configurar errado.
- Os testes trocam os valores só pela opção `timeouts` do `buildApp`, e um teste trava os padrões.
- **`clientErrorHandler` próprio:** o 408 (timeout), o 431 (headers grandes demais) e o 400 (HTTP malformado) saem como `ApiError` com `requestId: null`, porque ainda não há requisição, e `Connection: close`. O padrão do Fastify devolvia um JSON fora do contrato.

### D5. `trustProxy`
- O padrão é `false`: o `X-Forwarded-For` é ignorado.
- Para configurar, use `TRUST_PROXY` com uma lista de IPs ou CIDRs dos saltos de proxy reais, validada com Zod no `main.ts`.
- São **recusados**:
  - `true` e `*`;
  - CIDR `/0`;
  - contagem de saltos. Ela confia em qualquer coisa que esteja na frente, e só entra no ADR-003, se a hospedagem tiver IPs de proxy dinâmicos.

### D6. CORS por hook próprio (sem `@fastify/cors`)
- **Por que não o plugin:** o hook próprio tem cerca de 60 linhas, sem dependência nova. O plugin traria superfície (curingas, `RegExp`, função de origem) e mais um item de cadeia de suprimentos (T26), sem ganho para uma lista fixa de origens.
- **Origens:** `CORS_ALLOWED_ORIGINS`, lista exata, validada no `main.ts`. Aceita só:
  - `chrome-extension://<32 letras a–p>`;
  - `https://host[:porta]` sem caminho;
  - `http://localhost` e `http://127.0.0.1` (portal em dev).
- São recusados: curinga, `null`, caminho, barra final e maiúsculas. Lista vazia é o padrão e nega todas as origens de navegador (falha fechado).
- **Requisição com `Origin` fora da lista:** 403 `PROIBIDO`, **sem** cabeçalhos de CORS. A rejeição acontece na borda, não só no navegador.
- **Sem `Origin`** (cliente que não é navegador ou sonda da hospedagem): segue em frente, sem cabeçalhos de CORS. A proteção é o JWT.
- **Origem permitida:** a resposta, **inclusive a de erro**, traz `Access-Control-Allow-Origin: <origem exata>` e `Vary: Origin`. Sem `Allow-Credentials`, porque a autenticação é por `Bearer` e não por cookie.
- **Preflight** (`OPTIONS` com `Access-Control-Request-Method`):
  - os métodos são só `GET`, `POST` e `PUT`, e os headers só `authorization` e `content-type`;
  - qualquer outro dá 403;
  - a resposta é 204 com `Max-Age` de 600 s.
- **Emenda do [ADR-021-criteria-routes](ADR-021-criteria-routes.md) D8.3 (2026-10-24, F1-API-05 commit 4): CORS por rota.** A lista de origens continua única, mas só a origem de web (a que começa com `https://`, ou com `http://` no loopback do portal em dev) alcança qualquer rota. A origem da extensão (`chrome-extension://<32 letras a–p>`) só alcança as rotas de `EXTENSION_ROUTES`. O mesmo vale para qualquer outra origem que chegue ao `buildApp` sem passar pelo `edge-env`. `EXTENSION_ROUTES` é uma lista positiva e congelada de método e caminho exatos, e hoje só tem `POST /v1/analyze`:
  - o *preflight* confere o `Access-Control-Request-Method`, e a requisição real confere o método;
  - o caminho é o **cru** antes do primeiro `?`, sem decodificar nem normalizar. No Fastify, o `request.url` é o `raw.url`;
  - `%61`, barra dupla, barra final, `..`, `.`, fragmento, maiúsculas e a forma absoluta dão **403 `PROIBIDO`**, sem cabeçalhos de CORS. O 403 sai antes do JWT, do rate limit e do corpo;
  - o roteador decodifica o `%61` e chegaria à rota. Por isso, quem recusa é a comparação crua;
  - **motivo:** os critérios, com a pretensão em claro, nunca vão para a extensão, e ela já tem o token do usuário. A recusa é do servidor, como o resto deste D6;
  - os cabeçalhos do *preflight* aceito não mudam (`GET, POST, PUT` e os dois headers). Quem decide é o servidor, por rota.
- **Emenda do [ADR-004-extension-auth](ADR-004-extension-auth.md) D8 item 2 (F1-API-07 07g, 2026-11-07, `b516fd0`): rotas do BFF de autenticação.**
  - `EXTENSION_ROUTES` ganhou `POST /v1/auth/exchange`, `POST /v1/auth/refresh` e `POST /v1/auth/logout`;
  - `EXTENSION_ONLY_ROUTES` (as 3): a origem de web leva 403, no *preflight* e na requisição real. O portal terá login próprio no servidor (F1-PORTAL-01);
  - `ORIGIN_REQUIRED_ROUTES` (troca e renovação): **sem `Origin`, 403**. É exceção ao "sem `Origin` segue", porque essas duas rotas não têm JWT. É higiene, não controle;
  - as duas listas novas comparam o caminho cru **e** o padrão que o roteador casou. O `%61uth` chega à rota pelo roteador, e só a comparação crua o deixaria passar sem `Origin` ou vindo de web. A `EXTENSION_ROUTES` continua só pelo caminho cru;
  - o logout sem `Origin` segue: o Bearer o protege.

### D7. Mapeamento para `ApiError` (catálogo do contrato v1, sem código novo)
| Situação | Status | Código |
|---|---|---|
| Corpo > 64 KiB | 413 | `PAYLOAD_GRANDE_DEMAIS` |
| Tipo de mídia ou encoding recusado | 415 | `PAYLOAD_INVALIDO` |
| Timeout de recepção | 408 | `PAYLOAD_INVALIDO` |
| Headers grandes demais | 431 | `PAYLOAD_GRANDE_DEMAIS` |
| Origem ou preflight negados | 403 | `PROIBIDO` |
| JSON malformado e *proto poisoning* | 400 | `PAYLOAD_INVALIDO` |

O contrato não tem códigos específicos para 415 e 408. O `status` HTTP diferencia os casos, e a mensagem continua a do catálogo.

## 3. Consequências
- O `.env.example` ganha `CORS_ALLOWED_ORIGINS` e `TRUST_PROXY`, só com nomes e sem valores reais.
- O ID fixo da extensão de dev (chave `key`, S-3) e a origem do portal entram no `.env` quando existirem. Até lá, a lista vazia nega tudo.
- **Revisar no S-5 / ADR-003:** `keepAliveTimeout` diante do balanceador e o `TRUST_PROXY` real da hospedagem.

## Emenda do S-5 (sessão 33, 2026-11-16)
O [ADR-030-hosting](ADR-030-hosting.md) é o "ADR-003" citado no D5 e no §3. Ele decide: (1) **D5:** ao lado do `TRUST_PROXY` com CIDR exato, um modo novo `API_CLIENT_IP_SOURCE=cloudflare`, em que o IP vem do `CF-Connecting-IP` só depois de o segredo de borda (`X-Trampo-Borda`, anel `EDGE_AUTH_KEYS`) ser conferido em tempo constante, antes de tudo; a contagem de saltos continua recusada (o Fastify 5.12.8 também a proibiu). (2) **D4:** o `keepAliveTimeout` muda pelo número que a sonda medir, na fatia S-5a. Só desenho; nenhum código.

### Emenda da sessão 34 (2026-11-27): D6, a rota com parâmetro que a extensão alcança (F1-API-06, [ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) D4)
A lista `EXTENSION_ROUTES` continua exata (método e caminho cru). Para a rota de feedback, que tem parâmetro, entra a lista `EXTENSION_PATTERN_ROUTES`: a origem da extensão alcança `POST /v1/analyses/:analysisId/feedback` só quando o caminho cru (antes do `?`, sem decodificar) casa com `^/v1/analyses/[0-9a-f-]{36}/feedback$` **e**, na requisição real, o roteador casou esse padrão. No *preflight* (sem rota casada), só a regex e o método `POST` decidem. Provado por socket real: `..`, `%2F`, a barra dupla, as maiúsculas (no id e no caminho), a barra final, o sufixo, o id de 37 caracteres e o fragmento dão 403 antes do JWT, do rate limit e do corpo; sem a rota registrada, a extensão leva o 403 do CORS, nunca o 404. As rotas da conta e dos critérios continuam fora do alcance da extensão. Commit `bdf11da`; mutantes F-05 a F-08 e F-16, e o M-15 portado.

### Emenda da sessão 36 (2026-11-28): D5, o modo de IP para o Cloud Run (S-5a, [ADR-030-hosting](ADR-030-hosting.md) §8.2 D2 e D8, §8.3 e §8.4)
Desenho do `[ARCHITECT]` antes do código, auditado pelo `[APPSEC]` (sem veto, condições S5a-1 a S5a-9 abaixo).

**(a) Um "modo de IP" só, lido no boot (`presentation/edge/client-ip-mode.ts`, substitui o `behind-proxy-env.ts`).** A função `readClientIpMode(ambiente, trustProxy)` lê juntos o `API_CLIENT_IP_SOURCE`, o `API_BEHIND_PROXY` e o `TRUST_PROXY` (já validado pelo `EdgeEnvSchema`) e devolve `{ source, behindProxy }`. Uma classe de erro só (`ClientIpModeConfigError`), com mensagem fixa que não repete valor. A tabela:
| `API_CLIENT_IP_SOURCE` | `API_BEHIND_PROXY` | `TRUST_PROXY` | resultado |
|---|---|---|---|
| `socket` | `false` | `false` | sobe (a estação) |
| `socket` | `true` | saltos | sobe (o modo de hoje atrás de um proxy com IP fixo) |
| `socket` | `true` | `false` | **recusa** (o limite viraria global no IP do proxy) |
| `socket` | `false` | saltos | **recusa** (declaração contraditória) |
| `ultimo-xff` | `true` | `false` | sobe (o Cloud Run, depois da sonda) |
| `ultimo-xff` | `false` ou ausente | qualquer | **recusa** |
| `ultimo-xff` | `true` | saltos | **recusa** (o `request.ip` do Fastify não é usado nesse modo; dois mecanismos de confiança é um a mais) |
| ausente | — | — | `socket` só com `NODE_ENV=test` exato (como o `API_BEHIND_PROXY`); fora disso, **recusa** |
| outro valor (`cloudflare`, maiúsculas, espaços) | — | — | **recusa** |
| qualquer | — | — | **`EDGE_AUTH_KEYS` presente, mesmo vazio: recusa** (variável morta não fica no ambiente) |
O `API_BEHIND_PROXY` ausente em `NODE_ENV=test` continua seguindo o `TRUST_PROXY` no modo `socket`; no `ultimo-xff`, ele é exigido `true` mesmo em teste. Valores exatos, sem `trim`.

**(b) O ponto único do IP (`presentation/edge/client-ip.ts`).** O `buildApp` recebe a opção `clientIpSource` (padrão `socket`) e decora a requisição com o *getter* `request.clientIp`. Ninguém mais lê `request.ip` (o `grep` de `request.ip`, `request.ips`, `x-forwarded-for`, `x-real-ip` e `forwarded` em `src/` só acha o `client-ip.ts`): o limitador antes do JWT (`pre-auth-limit.ts`) e o rate limit por IP (`rate-limit.ts`, pelo `clientAddressBucket`) passam a usar o `request.clientIp`.
- **`socket`:** o `request.ip` do Fastify, que já respeita o `trustProxy` do D5 original.
- **`ultimo-xff`:** a **última** entrada do `X-Forwarded-For` (depois da última vírgula, com `trim`; o Node junta cabeçalhos repetidos com `, `, então a última de todas vence), conferida por `net.isIP`. Vazia, ausente, com porta, com colchetes ou fora da forma: o balde único do [ADR-014-rate-limit-and-quota](ADR-014-rate-limit-and-quota.md) D4 (`INVALID_ADDRESS_BUCKET`), **nunca outra posição e nunca o socket** (no Cloud Run, o socket é o do GFE: cair nele seria o limite global com outro nome). O corte é por `lastIndexOf(",")`, sem montar a lista: 200 entradas ou 8 KiB custam uma varredura.
- O `X-Real-IP` e o `Forwarded` nunca são lidos, em modo nenhum.

**(c) O encerramento no `SIGTERM` (`composition/shutdown.ts`).** `createShutdown({ close, streams, exit, setTimer, log })` devolve o tratador do sinal, com o relógio (o `setTimer`) injetado:
1. só a 1ª chamada vale (um 2º sinal não faz nada);
2. arma o prazo de **8 s** (`SHUTDOWN_DEADLINE_MS`), com o *timer* `unref`, que força `exit(1)`: abaixo dos 10 s do `SIGKILL` do Cloud Run (F17);
3. encerra os streams SSE abertos pelo registro `OpenStreams` (`presentation/streaming/open-streams.ts`): cada um recebe um evento `error` com `SERVICO_INDISPONIVEL` e o fim. O evento é inteiro (o `push` de um evento só), então o cliente nunca vê um `result` pela metade; a análise que ainda roda escreve depois no stream fechado, o `write` devolve `false` e nada é gravado no histórico. Um stream aberto **depois** do início do encerramento (a requisição que estava nos critérios) fecha na hora, do mesmo jeito;
4. `close()` (o `app.close()` do Fastify, que já devolve 503 aos pedidos novos) e `exit(0)`; se o `close` rejeitar, `exit(1)`;
5. depois do 1º `exit`, nada mais: nem o prazo nem o `close` atrasado chamam `exit` de novo.
O `main.ts` só liga o tratador ao `SIGINT` e ao `SIGTERM`. O registro sai do `composeApp` (no `ComposedApp`) e entra na rota de análise pela opção `streams`.

**(d) A `SUPABASE_SECRET_KEY` presente derruba o boot** (`infrastructure/supabase/secret-key-env.ts`, `assertNoSupabaseSecretKey`), mesmo vazia, com mensagem fixa; a linha sai do `.env.example` ([ADR-030-hosting](ADR-030-hosting.md) condição 5, [ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md) D1).

**O que não muda nesta fatia:** o `keepAliveTimeout` (D4) espera o número da sonda (a ociosidade do GFE não é documentada; [ADR-030-hosting](ADR-030-hosting.md) §8.2 D8); o modo `ultimo-xff` só é ligado em produção depois da sonda provar que o valor forjado pelo cliente fica à esquerda (*HITL-QUEUE §HITL-047* parte 3).

**`[APPSEC]` (sem veto), condições S5a:**
- **S5a-1.** No `ultimo-xff`, só a última entrada; nunca a primeira, nunca outra posição (teste com 2, 3 e 200 entradas, e com o cabeçalho repetido).
- **S5a-2.** Toda entrada fora da forma cai no balde único, nunca no socket (porta, colchetes, vazio, só vírgula, espaço no meio, controle, 8 KiB de lixo).
- **S5a-3.** A tabela inteira do boot, com um canário em cada variável: nenhum valor na mensagem nem no log.
- **S5a-4.** `EDGE_AUTH_KEYS` presente, mesmo vazio, e `SUPABASE_SECRET_KEY` presente, mesmo vazia, derrubam o boot.
- **S5a-5.** Nenhum leitor de IP fora do `client-ip.ts` (o `grep` acima, de novo no portão).
- **S5a-6.** Por socket real, atrás de um GFE simulado (`test/support/fake-gfe.ts`, que acrescenta `, <IP do socket>`): o cliente forja `X-Forwarded-For: 203.0.113.7`, e o limitador antes do JWT e o rate limit por IP contam os dois no balde do `127.0.0.1`. Controle positivo: sem o GFE e sem o cabeçalho, todo pedido cai no balde único; e, sem o GFE, o valor forjado vence (é o que a sonda descarta no Cloud Run).
- **S5a-7.** O encerramento com o relógio: o SSE aberto recebe o `error` e o fim, o `exit(1)` sai aos 8 s quando o `close` trava, e nada depois do 1º `exit`.
- **S5a-8.** Nada do IP no log (SR-12), em modo nenhum.
- **S5a-9.** Mutação dirigida (`mut_s5a.py`): a primeira entrada em vez da última; sem o `net.isIP`; o socket como recurso; o boot aceitando `ultimo-xff` com `TRUST_PROXY`; o boot aceitando `EDGE_AUTH_KEYS` vazio; a `SECRET_KEY` aceita; o rate limit lendo o `request.ip` direto; o encerramento sem o `exit` forçado; o SSE que não fecha no encerramento.

**Provas da emenda da sessão 36 (S-5a, commit `09e6f45`):** testes antes do código (vermelhos pelos módulos ausentes e, no socket real, pelo socket no lugar da última entrada); API 4.392 testes a 100%; mutação `mut_s5a.py` **S5- 42/42** (as 9 condições S5a, cada uma com pelo menos um mutante). Um teste lê o código de `src/` e prova que só o `client-ip.ts` lê IP (o S5a-5), com o controle positivo. Os canários das variáveis mortas nascem em tempo de execução (o gitleaks pegou dois literais no commit ainda local). O `keepAliveTimeout` segue em 5 s até a sonda medir a ociosidade do GFE.
