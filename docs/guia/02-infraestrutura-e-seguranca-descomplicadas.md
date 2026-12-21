---
tipo: guia
atualizado: 2026-11-13
dono: "[SCRIBE]"
revisado-por: "[APPSEC]"
fonte-da-verdade: "código do trampo.app no commit 815ab06 (branch spike/s1-extraction)"
relacionados: ["[00-indice-e-visao-geral](00-indice-e-visao-geral.md)", "[01-jornada-dos-dados-ponta-a-ponta](01-jornada-dos-dados-ponta-a-ponta.md)", "[threat-model](../arquitetura/threat-model.md)", "[ADR-014-rate-limit-and-quota](../arquitetura/ADRs/ADR-014-rate-limit-and-quota.md)", "[ADR-018-postgres-schema-rls-and-criteria](../arquitetura/ADRs/ADR-018-postgres-schema-rls-and-criteria.md)", "[ADR-004-extension-auth](../arquitetura/ADRs/ADR-004-extension-auth.md)", "[ADR-026-custom-access-token-hook](../arquitetura/ADRs/ADR-026-custom-access-token-hook.md)", "[ADR-027-portal-login](../arquitetura/ADRs/ADR-027-portal-login.md)", "[ADR-025-side-panel-ui](../arquitetura/ADRs/ADR-025-side-panel-ui.md)"]
---

# 02. Infraestrutura e segurança, descomplicadas

> **Regra desta nota:** nenhum valor real aparece aqui. As variáveis de ambiente são citadas só pelo **nome**, e os valores vivem no `.env` de cada app, que nunca entra no git nem no cofre. Os exemplos de chave são falsos e óbvios.

## Os três princípios que explicam quase tudo

| Princípio | Em uma frase | Exemplo no projeto |
|---|---|---|
| **Zero Trust** | Nenhuma sala confia na anterior: cada uma revalida o que recebe. | O Service Worker valida com Zod o que o extrator devolve. O painel revalida o que o Service Worker manda. A API revalida o relatório que ela mesma montou. |
| **Fail-Closed** (falhar fechado) | Na dúvida, **nega**. Uma dependência fora do ar nunca vira "liberado". | Redis fora do ar no rate limit vira **503**, nunca "passa". JWKS fora do ar vira 503, nunca "aceito sem conferir". |
| **LGPD por desenho** | O dado pessoal não sai de onde precisa estar. | O LLM nunca recebe o seu perfil. O e-mail e o telefone da vaga são mascarados. A pretensão salarial é cifrada antes de ir ao banco. Os logs só aceitam uma lista fechada de campos. |

Existe uma exceção consciente ao Fail-Closed: o **cache de fatos**. Se o Redis falhar ali, a análise segue para o LLM (vira "não achei"), porque o cache é só uma otimização, não uma barreira de segurança ([01-jornada-dos-dados-ponta-a-ponta §D.1 Cache de fatos (`JobFactsCache`)](01-jornada-dos-dados-ponta-a-ponta.md#d1-cache-de-fatos-jobfactscache)).

## 1. Upstash Redis: as quatro funções

O Upstash é um Redis acessado por HTTP (REST). No trampo.app ele tem quatro funções, cada uma num adaptador próprio em `apps/api/src/infrastructure/`:

| # | Função | Arquivo | O que grava (padrão da chave) | Se o Redis cair |
|---|---|---|---|---|
| 1 | **Rate limit** por usuário e por endereço | `limits/redis-rate-limiter.ts` | `rl:<classe>:u:<HMAC do usuário>:<janela>` e `rl:<classe>:ip:<HMAC do IP>:<janela>` | **503** (falha fechado) |
| 2 | **Cota diária** de 50 análises | `limits/redis-daily-quota.ts` | `quota:<HMAC do usuário>:<dia de Brasília>`, um *set* de `requestId` | **503** (falha fechado) |
| 3 | **`QuotaLedger`**, o orçamento de LLM | `limits/redis-quota-ledger.ts` | `llm:global:<dia>`, `llm:rpm:…`, `llm:rpd:…`, `llm:tpm:…`, `llm:tpd:…`, `llm:block:<provedor>` | sem LLM: análise determinística com `analise_degradada` |
| 4 | **Cache de fatos** da vaga | `cache/redis-job-facts-store.ts` | `jobfacts:v1:{extractorVersion}:{sha256}` | cache miss: segue para o LLM |

### 1.1 Rate limit

- Janela de 60 s, deslizante aproximada (`application/limits/windows.ts:25-31`). Os limites ficam em `RATE_LIMIT_POLICY` (`application/limits/limit-policy.ts`):

  | Classe | Por usuário | Por endereço | Onde |
  |---|---|---|---|
  | `padrao` | 60 | 120 | as rotas sem classe |
  | `analise` | 5 | 20 | `POST /v1/analyze` |
  | `criterios` | 10 | 30 | `GET` e `PUT /v1/criteria` |
  | `conta` | 3 | 10 | exportar e excluir a conta, e a opção do histórico |
  | `feedback` | 10 | 30 | a avaliação de uma análise ("concordo/discordo") |
  | `historico` | 10 | 30 | a página do histórico no portal (`GET /v1/account/analyses`) |

- Uma classe desconhecida usa a mais estrita (`conta`). Os pedidos negados também contam. A guarda (`limit-guards.ts`) confere a classe numa lista fechada: uma classe nova que fique fora dela faz a rota responder 503 (falha fechada).
- **Privacidade:** o identificador do usuário e o IP **nunca** entram no Redis em claro. Entram como `HMAC-SHA256(RATE_KEY_PEPPER, …)`, truncado em 128 bits (`crypto/hmac-key-pseudonymizer.ts`). O IPv6 conta pelo prefixo /64, porque um usuário controla o bloco inteiro.
- Antes do JWT, há um limite **em memória**, só nas rotas públicas de login: 10 trocas e 30 renovações por minuto por IP (`presentation/edge/pre-auth-limit.ts`).

### 1.2 Cota diária

- São **50 análises por usuário por dia**, no **dia de Brasília** (UTC−3) (`limit-policy.ts:29-32`).
- **Idempotente:** a chave é um *set* de `requestId`. Repetir o mesmo pedido (`SADD` devolve 0) não cobra de novo.
- Esgotou: 429 até a meia-noite de Brasília.

### 1.3 `QuotaLedger`: não estourar os limites dos provedores

Os provedores gratuitos publicam limites. O ledger os respeita com **15% de folga** (`headroom: 0.85`, `limit-policy.ts:108-131`):

| Provedor | Limites publicados que o ledger protege |
|---|---|
| Groq | 30 pedidos/min, 1.000 pedidos/dia, 8.000 tokens/min e 200.000 tokens/dia |
| Workers AI | 60 pedidos/min e cerca de 99 chamadas/dia, calculadas pelos 10.000 *neurons* diários divididos pelo custo medido de uma chamada; 84 com a folga |
| Global | **400 chamadas de LLM por dia**, somando os provedores (um disjuntor do projeto) |

**A reserva pessimista de 3.000 tokens (só no Groq):**
- Antes de chamar o Groq, o ledger **reserva** 3.000 tokens no contador por minuto e no contador do dia. O número vem de medida real: 2.509 tokens de entrada + 331 de saída = 2.840, arredondado para cima em passos de 500 (`limit-policy.ts:79-106`).
- Depois da resposta, o `recordUsage` **acerta a conta** com o uso real.
- Uma chamada que não volta 200 fica com a reserva cheia: na dúvida, o ledger presume que gastou.
- Por que reservar antes: se dez análises chegam juntas, cada uma "segura" a sua fatia **antes** de chamar. Ninguém descobre o estouro depois do fato.

**Quando o provedor responde 429**, o ledger grava `llm:block:<provedor>` pelo tempo do `Retry-After` (60 s se não vier, entre 1 s e 1 h), e todos os processos da API respeitam o bloqueio.

### 1.4 Por que um cliente HTTP próprio e não o SDK oficial

O arquivo é `apps/api/src/infrastructure/redis/upstash-rest-client.ts`. O motivo está no [ADR-014-rate-limit-and-quota](../arquitetura/ADRs/ADR-014-rate-limit-and-quota.md) (linhas 59 e 60):

- O `@upstash/ratelimit` **libera o pedido quando dá timeout** (falha aberta, a ameaça T39), traz *analytics* e faz a lógica em scripts **Lua** (`EVALSHA`), que nenhum Redis simulado de teste executa. A regra ficaria sem teste.
- O `@upstash/redis` faz **nova tentativa com backoff** por padrão, o que estoura o prazo da borda.

O cliente próprio faz uma coisa só: um `POST {url}/multi-exec` (uma transação `MULTI/EXEC`, atômica no servidor). A regra de negócio fica em TypeScript, testável. As garantias:

- **Prazo de 200 ms** (`UPSTASH_CLIENT_POLICY.timeoutMs`, `:20`), e acima dele o guarda da aplicação, com 250 ms (`LIMIT_GUARD_POLICY`).
- **Falha fechado em qualquer desvio**, não só em queda ou lentidão (`:4-6`): status diferente de 200, redirecionamento, corpo grande demais, JSON ou UTF-8 inválido, tamanho de array errado, um comando com `error` ou um tipo inesperado. Todos viram `null`, e quem recebe o `null` decide pela negação (503).
- **O token vai só no cabeçalho** `authorization: Bearer …`, nunca na URL, e com `redirect: "error"`, para o token nunca seguir para outro host.
- Tetos de 16 comandos por transação e 16 KiB por resposta. O cache usa outra instância, com teto de 128 KiB.

## 2. Supabase: Postgres com RLS e o GoTrue (login)

### 2.1 O banco

As tabelas estão em `supabase/migrations/20261022230000_criterios_analises_feedback.sql`:

| Tabela | Guarda |
|---|---|
| `public.user_criteria` | os seus critérios. A pretensão salarial fica só cifrada, na coluna `salary_ciphertext`, e o JSON `criteria` é **proibido** de conter `salary` |
| `public.analyses` | o registro das análises |
| `public.analysis_feedback` | o retorno do usuário sobre cada análise (FK composta: o dono da análise e o do feedback são o mesmo) |

**RLS (*Row Level Security*) forçada.** RLS é o banco filtrar **cada linha** pelo dono, dentro do próprio Postgres. As três tabelas têm `enable` **e** `force row level security` (`:68-74`). O `force` vale até para o dono da tabela: ninguém "esquece" a regra.

- As 8 políticas são todas `to authenticated` e `(select auth.uid()) = user_id`.
- Os privilégios começam do zero: `revoke all … from public, anon, authenticated, service_role`. Depois, só o `authenticated` ganha `select`, `insert` e `update`. **Nenhum `delete`** (só por cascata, quando a conta some) e **nada para `anon`**.

### 2.2 Por que a API nunca usa a `service_role`

A `service_role` é a "chave mestra": ela **ignora a RLS**. Uma API que a usasse em rota de usuário bastaria errar um `WHERE` para mostrar os dados de todo mundo.

O trampo.app faz o contrário (`infrastructure/supabase/postgrest-user-client.ts`):
- manda a chave **publishable** (pública, sem poder especial) no `apikey`;
- manda o **JWT do próprio usuário** no `authorization`, um token por chamada, nunca guardado.

O Postgres então vê "é o usuário X" e aplica a RLS. Fica uma defesa em camadas:
1. **Na API:** o filtro pelo `sub` do token verificado.
2. **No banco:** a RLS.
3. **Na cifra:** o AAD da pretensão salarial (ver §3), que impede abrir a linha de outro dono.

**Os clientes recusam qualquer outra chave já no construtor.** Só aceitam o prefixo `sb_publishable_` e recusam `sb_secret_` e as chaves legadas `eyJ…` (`postgrest-user-client.ts:85-87`, `gotrue-token-client.ts:64-65`). A conferência de `service_role` no `apps/api/src` só achou o comentário dessa recusa. O `.env.example` da API já prevê uma `SUPABASE_SECRET_KEY` para o futuro "apagar conta" (F1-PORTAL-03), mas **nenhum código a lê** hoje.

### 2.3 GoTrue: o login

O GoTrue é o serviço de autenticação do Supabase. Os dois apps conversam com ele **sem SDK**, por clientes próprios:
- `apps/api/src/infrastructure/supabase/gotrue-token-client.ts`, o BFF da extensão;
- `apps/web-portal/src/server/gotrue.ts`, o portal.

Os dois têm prazo de 5 s, resposta de até 32 KiB, `redirect: "error"` e uma lista fechada de cabeçalhos. Nenhum cabeçalho do cliente, como `X-Forwarded-For`, chega ao GoTrue.

**Verificação do token (JWT):**
- O algoritmo é **ES256 fixo**. `none` e `HS256` nunca chegam à busca de chave.
- A chave pública vem do **JWKS** do Supabase, com prazo de 3 s e cache de 10 min.
- As *claims* conferidas são `iss`, `exp` e idade máxima de **900 s**, além de `aud` **exatamente** `"authenticated"` (uma lista é recusada), `role`, `is_anonymous` falso, `sub` UUID e `amr` numa lista permitida (`AUTH_ALLOWED_AMR`, padrão só `oauth`).
- Os arquivos são `infrastructure/auth/jose-access-token-verifier.ts` (API) e `apps/web-portal/src/server/verifier.ts` (portal).

**Proteções do login da extensão (o BFF):** o `GotrueEgress` (`application/auth/gotrue-egress.ts`) controla o volume de chamadas ao GoTrue:
- **orçamento por janela de 5 min** abaixo do limite por IP do Supabase;
- **bulkhead** de no máximo 4 chamadas simultâneas, em que a troca de código nunca ocupa a última vaga;
- **balde de rajada.**

Assim, um pico de logins não queima o limite do projeto real.

### 2.4 O *Custom Access Token Hook* (F1-DB-02): a sessão expira em 24 h

O hook está na migration `supabase/migrations/20261112210000_custom_access_token_hook.sql` e no [ADR-026-custom-access-token-hook](../arquitetura/ADRs/ADR-026-custom-access-token-hook.md).

**O que é:** uma função do Postgres (`trampo_hooks.custom_access_token`) que o GoTrue chama **toda vez que vai emitir um token**: no login, na troca de código e em cada renovação.

**O que faz:**
1. Lê o `session_id` do token e busca a criação da sessão em `auth.sessions.created_at`.
2. Se a sessão **não existe** ou tem **mais de 86.400 s (24 h)**, recusa com `{"error": {"http_code": 403, "message": "sessao acima da idade maxima"}}` (`:39-49`).
3. Se o evento chegar fora da forma esperada, recusa com 500.
4. Se a `aud` vier numa lista de um item só, devolve só a string. Isso corrige um comportamento do GoTrue no 1º token depois da partida, visto no PR #24 (ADR-026 §6.1).

**Na prática:** mesmo com um refresh token roubado, ninguém renova uma sessão além de 24 h. Um access já emitido vale até o próprio `exp`, no máximo 15 min.

**Proteção da função:** fica num schema próprio, fora da API REST. O `execute` foi revogado de todos e dado só ao `supabase_auth_admin`. Ela usa `security invoker` e `search_path = ''`.

**Estado:** ligado só na pilha local de testes (`supabase/config.toml:296-298`). No projeto real, ligar o hook é o *HITL-QUEUE §HITL-040* (runbook *supabase-hook-real*).

### 2.5 Excluir a conta sem a "chave mestra" (F1-PORTAL-03)

O jeito comum de apagar um usuário no Supabase é a API de administração, que **exige a `service_role`**. O trampo.app não a tem em processo nenhum (§2.2), e não passou a ter por causa de um botão.

**Como funciona** (`supabase/migrations/20261115150000_delete_own_account.sql`, [ADR-029-account-export-and-delete](../arquitetura/ADRs/ADR-029-account-export-and-delete.md)):
- uma função no banco, `public.delete_own_account()`, **sem parâmetro**: ela apaga a conta de quem chama, e só ela. Quem chama é o `sub` do JWT que o PostgREST já verificou;
- a API a chama pelo mesmo cliente de usuário do §2.2 (a *publishable* e o JWT do usuário);
- a função roda com o privilégio do dono (`security definer`), que pode apagar em `auth.users`. O usuário comum não pode: sem a função, ele não apaga nada;
- o Postgres apaga o resto **em cascata**: as identidades, as sessões, os critérios, as análises e as avaliações. A função apaga também dois lugares que a cascata não alcança (o fluxo de login em andamento e a trilha de auditoria, que guarda o e-mail).

**Login recente:** a função só apaga se a sessão do token nasceu há no máximo **10 minutos**. Um cookie roubado ontem não apaga a conta. A conferência fica no banco porque a função é alcançável direto pela internet, com a chave pública: uma regra só na API seria contornável.

**No portal** (`/conta/dados`): duas páginas sem JavaScript. A de confirmação pede que você digite `excluir minha conta`. O portal só diz "conta excluída" quando a API confirma; se a resposta se perder no caminho, ele diz que não conseguiu confirmar, sem prometer nem negar.

**Levar os dados:** o botão "Baixar meus dados" entrega um arquivo JSON com os critérios (com a pretensão salarial), o registro das análises e as avaliações. O e-mail e o provedor de login não entram (ficam no serviço de autenticação).

**Estado:** a função está no projeto real desde 2026-11-16 (*HITL-QUEUE §HITL-045*, fechado: a exportação e duas exclusões numa conta de teste, conforme).

### 2.6 Gravar o histórico e apagá-lo em 90 dias (F1-API-06)

A API vai gravar **uma linha mínima por análise**: o id, a data, o caminho de decisão, o veredito e a nota. Nunca o texto da vaga, o título ou a empresa. Sobre essa linha, o usuário dá o feedback ("concordo" ou "discordo").

**O problema:** o usuário tem o próprio JWT, e a chave *publishable* é pública. Então tudo o que a API grava em nome dele, ele também consegue gravar direto no banco. Antes desta entrega, dava para mandar uma data no futuro (e escapar da retenção) e gravar linhas sem fim.

**Como o banco se defende** (`supabase/migrations/20261116150000_analyses_history.sql`, [ADR-031-analysis-history-and-feedback](../arquitetura/ADRs/ADR-031-analysis-history-and-feedback.md)):
- um gatilho troca a data mandada pelo relógio do banco;
- o mesmo gatilho limita cada usuário a **100 análises em 24 horas** (o dobro da cota diária), com uma trava por usuário que vale também para pedidos simultâneos;
- uma função apaga as análises com **mais de 90 dias**, de hora em hora, pelo agendador do Postgres (`pg_cron`). Só o dono do banco a executa: nenhuma chave de alto privilégio entra.

**Estado:** o banco está pronto e testado na pilha local; o projeto real é o *HITL-QUEUE §HITL-049*. A API só passa a gravar depois do consentimento (*HITL-QUEUE §HITL-048*).


**A avaliação e o histórico na tela (sessão 38):**
- **No painel da extensão** ([ADR-025-side-panel-ui](../arquitetura/ADRs/ADR-025-side-panel-ui.md) §6.7), o "Concordo / Discordo" só vale para o relatório que o Service Worker **entregou àquele painel**: um painel adulterado não consegue mandar o id de outra análise. O motivo é de uma lista fechada, e só com "Discordo". Com o histórico desligado, a API responde o mesmo 404 de uma análise que não existe (sem dizer se ela é de outra pessoa), e o painel diz "Esta análise não foi guardada".
- **No portal** ([ADR-031-analysis-history-and-feedback](../arquitetura/ADRs/ADR-031-analysis-history-and-feedback.md) §7.9), a página do histórico lê 20 análises por vez pela rota `GET /v1/account/analyses`. A "próxima página" usa um **cursor** com a data crua do banco e o id da última linha, conferido antes de qualquer leitura. Ele não é assinado, porque toda leitura filtra pelo dono do token: um cursor inventado só muda o ponto de partida dentro das próprias análises. A resposta nunca traz o texto, o título nem a empresa da vaga.
## 3. Criptografia de dupla camada (AEAD AES-256-GCM)

**AEAD** quer dizer "cifra autenticada com dados associados". O AES-256-GCM faz duas coisas ao mesmo tempo:
1. **Esconde** o conteúdo (cifra).
2. **Lacra** o envelope: qualquer bit alterado faz a abertura falhar. Ele não abre "um pouco errado"; simplesmente não abre.

O **AAD** ("dados associados") é um rótulo que entra no lacre sem ser cifrado. Se você tentar abrir o envelope com outro rótulo, ele não abre. É o que impede **copiar e colar** um envelope válido de um contexto para outro.

O formato comum é `<versão>.<kid>.<iv>.<cifrado>.<tag>` em base64url. O IV (*nonce*) tem 96 bits, aleatório a cada selagem, e a tag, 128 bits (`infrastructure/crypto/aead-envelope.ts`).

Cada finalidade tem o **próprio anel de chaves**: de 1 a 4 chaves, e a ativa sela. Duas finalidades **não podem** repetir o material da chave (`assertDisjointKeyrings`). A troca de chave é sem quebra: adicione a nova, mude a ativa, e as antigas continuam abrindo.

**E como a chave antiga sai do anel da pretensão? (F1-SEC-02, sessão 49)** Pela **recifragem preguiçosa**: quando você lê os seus critérios (no portal ou numa análise) e a sua linha ainda está lacrada com a chave antiga, a API devolve a resposta normalmente e, **em segundo plano**, regrava só o envelope com a chave ativa, usando o **seu** token (nunca uma chave mestra). O pedido é condicional: se você salvou os critérios no meio, a troca não casa e nada é sobrescrito. Se a regravação falhar, a sua leitura não muda; ela tenta de novo na próxima. O contador `criteria_rewrap_total` mostra ao operador quando quase ninguém mais está na chave antiga ([ADR-018-postgres-schema-rls-and-criteria](../arquitetura/ADRs/ADR-018-postgres-schema-rls-and-criteria.md), emenda da sessão 49).

| Envelope | O que guarda | AAD (o rótulo) | Quem consegue abrir | Variáveis (só os nomes) |
|---|---|---|---|---|
| **`s1`**, `SalaryCipher` (`crypto/salary-cipher.ts`) | a **pretensão salarial** dos seus critérios, **sempre**, até quando é `null`, para a coluna não revelar quem informou | `trampo:user_criteria.salary:s1:<userId>` | só o processo da API | `CRITERIA_SALARY_KEYS`, `CRITERIA_SALARY_ACTIVE_KEY` |
| **`r1`**, `RefreshSealer` (`crypto/aead-refresh-sealer.ts`) | `{ rt, sid, sst, iat }`: o refresh token, o id, o início da sessão e a emissão | `trampo:auth.refresh:r1:<Origin>` | só o processo da API. **A extensão guarda e devolve o envelope sem conseguir abri-lo** | `AUTH_REFRESH_SEAL_KEYS`, `AUTH_REFRESH_SEAL_ACTIVE_KEY` |
| **Portal `s1`**, sessão (`apps/web-portal/src/server/seal.ts`) | `{ at, rt, sid, sst, iat, ate }`: os tokens da sessão do portal | `trampo:portal.sessao:s1:<PORTAL_ORIGIN>` | só o servidor do portal. **O navegador vê um cookie opaco** | `PORTAL_SEAL_KEYS`, `PORTAL_SEAL_ACTIVE_KEY` |
| **Portal `f1`**, fluxo de login | `{ v, p, iat }`: o verifier do PKCE (o `state` saiu no HITL-052, [ADR-027-portal-login](../arquitetura/ADRs/ADR-027-portal-login.md) §13) | `trampo:portal.fluxo:f1:<PORTAL_ORIGIN>` | só o servidor do portal, por 300 s | idem |

**Por que cifrar o salário se o banco já tem RLS?** Por defesa em profundidade. Um backup vazado, um dump, um erro de política ou um acesso administrativo ao banco **não revela** a pretensão de ninguém, porque as chaves vivem só no `.env` da API, longe do banco. E o AAD com o `userId` faz o envelope do usuário B, colado na linha do usuário A, simplesmente não abrir.

**Por que selar o refresh token da extensão?** O `storage.session` da extensão é memória do navegador. Se algo o ler, leva um envelope que **só a API abre**, e a API ainda confere a idade máxima e a inatividade da sessão **antes** de chamar o GoTrue (`application/auth/refresh-session.ts`). Uma ressalva honesta, escrita no próprio código: o `Origin` no AAD é **higiene, não autenticação**, porque um script fora do navegador consegue forjar o `Origin` (`aead-refresh-sealer.ts:2-4`).

**O portal (ADR-027):** os tokens **nunca** vão para o JavaScript da página.
- O PKCE roda no servidor, e o verifier fica no cookie de fluxo selado.
- Os cookies `__Host-trampo-sessao` e `__Host-trampo-fluxo` são `Path=/; HttpOnly; Secure; SameSite=Lax`, sem `Domain`. O prefixo `__Host-` obriga o navegador a recusar o cookie se esses atributos faltarem.
- A sessão vive no máximo 24 h, com 4 h de inatividade.
- O logout é só por `POST`, com `Origin` exato.
- A CSP leva um **nonce novo a cada pedido** (`proxy.ts`): `script-src 'self' 'nonce-…' 'strict-dynamic'`, `frame-ancestors 'none'`, `object-src 'none'` e `base-uri 'none'`.
- O `next.config.ts` acrescenta `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`, HSTS e COOP/CORP `same-origin`. O `Referrer-Policy` era `no-referrer`, até o E2E da sessão 29 mostrar que, com ele, o navegador manda `Origin: null` no formulário "Sair", e o logout caía no 403. Com `same-origin`, nenhum Referer sai para outro site, e o POST do próprio portal leva a origem exata.

## 4. Isolamento do Side Panel na extensão

### 4.1 O modelo mental

A extensão tem dois "cômodos":

| Cômodo | Confiança | Pode |
|---|---|---|
| **Service Worker** (`src/entrypoints/background.ts`) | o "cofre" | guardar tokens no `storage.session`, chamar a API, fazer o login (PKCE e `launchWebAuthFlow`) e injetar o extrator |
| **Side Panel** (React, `src/entrypoints/sidepanel/` e `src/panel/`) | **não confiável** | só desenhar texto e conversar com o Service Worker por **uma** porta |

**Por que o painel é "não confiável"?** Porque é a parte que **mostra** conteúdo que veio de fora: o relatório, que veio da API, que leu a vaga, que veio de um site qualquer. Se um dia houver um bug de renderização, o estrago fica preso num cômodo **sem tokens e sem rede**.

### 4.2 As travas (e o que cada uma de fato cobre)

O próprio código admite: o navegador **deixaria** o painel ler o `storage.session`, porque ele é uma página da extensão. A barreira é nossa, em quatro camadas (`apps/extension/eslint.config.js:132-134`):

| Camada | Trava | Cobre |
|---|---|---|
| **B1 · ESLint** | bloco `@trampo/extension/panel`: proíbe `storage`, `indexedDB`, `caches`, `localStorage`, `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `BroadcastChannel`, `location`, `open`, `import()` dinâmico e importar `auth/`, `api/` ou `session-store` | armazenamento **e** rede, no código-fonte |
| **B2 · ESLint por módulo do Service Worker** | cada capacidade sensível mora num arquivo só: `fetch` só no `src/api/api-client.ts`, `browser.identity` só no `src/auth/web-auth-flow-source.ts`, `executeScript` só no `src/capture/capture.ts` (sem a opção `files:`), `storage.onChanged` só em `src/auth` | o Service Worker inteiro, não só o painel |
| **B3 · dependency-cruiser** | regra `extension-panel-no-auth` (`packages/config/dependency-cruiser.cjs:58-66`): o painel não importa `src/auth`, `src/api`, `messaging/session-store.ts` nem os contratos de auth | impede o painel de **alcançar o código** que lê a sessão |
| **B4 · CSP do painel** | meta CSP só no painel (`panel-csp.ts:7`): `connect-src 'none'; form-action 'none'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types 'none'` | **toda** a rede do painel, inclusive para a própria API. Nenhum *sink* de HTML aceita string. Não cobre armazenamento |
| **B5 · teste do artefato** | `test/manifest.test.ts` procura `storage.session`, `launchWebAuthFlow`, `.identity.`, `/v1/auth/` e a origem do Supabase em **todo arquivo** gerado do painel, e confere que a meta CSP é única e vem antes de qualquer script | o que o **build** de fato gerou |

E mais:
- O `fetch` é proibido em **todo** o `src/`, menos no `src/api/api-client.ts`.
- O painel renderiza **só texto pelo React**: o preset de segurança proíbe `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `dangerouslySetInnerHTML`, `document.write` e elementos que navegam ou carregam recurso (`a`, `img`, `iframe`…).
- A mensagem de erro que vem do servidor **não é exibida** (`src/panel/texts.ts`).
- **A porta única:** `runtime.connect` com o nome `trampo/sidepanel/v1`. O Service Worker aceita só essa porta, do mesmo `runtime.id` e da página do painel. Cada mensagem passa pelo `PanelToWorkerSchema` (7 tipos), e qualquer falha **desconecta** (`src/messaging/worker-port.ts`). Não há `onMessage`, `onMessageExternal` nem `onConnectExternal`.

## 5. Onde cada segredo mora (sem os valores)

| App | Arquivo local (fora do git) | Nomes das variáveis sensíveis |
|---|---|---|
| API | `apps/api/.env` | `UPSTASH_REDIS_REST_TOKEN`, `RATE_KEY_PEPPER`, `CRITERIA_SALARY_KEYS`, `AUTH_REFRESH_SEAL_KEYS`, `GROQ_API_KEY`, `CLOUDFLARE_API_TOKEN` |
| Extensão (build) | `apps/extension/.env` | nenhuma sensível: só origens (`TRAMPO_API_ORIGIN`, `TRAMPO_SUPABASE_ORIGIN`) e a chave **pública** `TRAMPO_EXTENSION_KEY`. Lido por lista fechada, com teto de 16 KiB |
| Portal | `apps/web-portal/.env.local` | `PORTAL_SEAL_KEYS` |

**Defesas contra vazamento:**
- O **gitleaks 8.30.1** roda no CI sobre todo o histórico, com três regras próprias (`trampo-auth-seal-keys`, `trampo-portal-seal-keys` e `trampo-auth-seal-keys-files`).
- O pacote `@trampo/ci-policy` prova por teste que a allowlist só tem valores exatos (`^…$`).
- **O gate de evals (sessão 41, [ADR-032-eval-gate-ci](../arquitetura/ADRs/ADR-032-eval-gate-ci.md), SR-04):** no job `test`, o funil inteiro de produção roda os 83 casos do golden dataset para 8 perfis de usuário, com a IA "gravada" (cassetes) em vez de chamada: sem segredo, sem rede e sem cota. Ele bloqueia se um canário de injection aparecer num relatório, se uma vaga com injection sair do nível alto, se um controle negativo cair no nível alto, ou se a nota de qualquer par mudar sem a linha de base ser regenerada (e uma queda de mais de 2 pontos só entra aceita por escrito). A política do CI recusa a regeneração dentro do workflow.
- Uma fixture de teste com cara de chave **nasce em tempo de execução**, nunca escrita no arquivo.

## 6. Hospedagem (S-5, aceita na sessão 39)

Até aqui, o portal e a API só rodaram na sua máquina. O [ADR-030-hosting](../arquitetura/ADRs/ADR-030-hosting.md) propõe onde eles vão morar, sem custo:
- **a API** num processo de verdade (não numa função que liga e desliga) no **Koyeb**, em Washington, D.C.;
- **o portal** no **Vercel**, também perto de Washington;
- os dois perto do banco e do Redis (Virginia). Hoje, cada passo do login e da exclusão atravessa o equador de ida e volta; hospedados, só o seu navegador faz essa viagem.

**Como a API sabe o IP de quem chama:** a **Cloudflare** fica na frente da API e põe em todo pedido um cabeçalho secreto. A API só aceita pedido com esse cabeçalho, e só então confia no IP que a Cloudflare informa. Quem tentar chegar direto na API, pulando a Cloudflare, recebe "proibido".

**Segredos:** cada plataforma recebe só as chaves dela. O portal nunca recebe as chaves da API: se ele vazar, a pretensão salarial e as sessões da extensão continuam fechadas.

**Estado:** proposta. As contas, o domínio e uma sonda de medição (sem segredo real) são o *HITL-QUEUE §HITL-047*.

**Atualização (sessões 34 e 36): Cloud Run, sem Cloudflare.** O humano escolheu o **Google Cloud Run** em `us-east4` para a API, sem domínio próprio e sem Cloudflare. O que mudou no código (S-5a e S-5b):
- **o IP de quem chama:** todo pedido passa pelo *front end* do Google, que deve acrescentar o IP real **no fim** do cabeçalho `X-Forwarded-For` (o começo é do cliente, que pode inventar). No modo `ultimo-xff`, a API lê só a última entrada, confere que é um IP e, se não for, põe o pedido num balde único, nunca no endereço do *front end*. Esse modo só liga depois de a sonda provar o comportamento do Google;
- **o desligamento:** quando o Cloud Run manda parar, a API fecha os streams abertos com um aviso inteiro ("serviço indisponível"), fecha o servidor e sai em menos de 8 s;
- **a imagem:** um contêiner só com o código compilado e as dependências de produção, sem `.env`, sem testes e sem as ferramentas de lint, rodando sem privilégio. O CI constrói e varre a imagem a cada PR, mas nunca a publica: o deploy da Fase 1 é feito pelo humano, da estação;
- **as métricas:** a cada 15 minutos, no fim de um pedido, uma linha de log com os contadores (nenhum identificador);
- **a sonda:** uma imagem pequena, sem nenhum segredo, que mede o IP, o caminho e o SSE no Cloud Run antes do deploy real (*hospedagem-s5* §7).

**Atualização (sessão 39): a sonda confirmou, e o deploy real ficou pronto no papel.** No Cloud Run, um `X-Forwarded-For` inventado pelo cliente chegou à esquerda, com o IP real no fim: o modo `ultimo-xff` vale. O SSE chegou pedaço por pedaço, a partida a frio levou 1,4 s e o custo do mês ficou em R$ 0,00. O passo a passo do deploy real (a API, o portal e a extensão), com as últimas conferências no ambiente de verdade, está no *deploy-real*.

**O código do login, na forma exata (sessão 39):** o código que o Supabase Auth devolve depois do login é sempre um UUID v4 em letras minúsculas. A extensão, a API e o portal recusam qualquer outra forma antes de mandar o pedido, e o CI confere esse formato com um código de verdade, gerado pelo login por e-mail da pilha local (o Mailpit é a caixa de correio de mentira dessa pilha).

**A sessão 43, em quatro frases:** o portal ganhou uma página pública de privacidade (`/privacidade`), sem JavaScript próprio e sem cookie, em que cada número (90 dias de histórico, 10 dias de cache, 30 dias de registros, 15.000 caracteres) é conferido contra o código por teste; a extensão ganhou ícones gerados por script, sempre iguais byte a byte. O arquivo de "baixar meus dados" passou a trazer o seu e-mail e os provedores de login, lidos do Supabase Auth com a sua própria sessão (a API nunca usa a chave de administrador para isso), e falha inteiro se essa leitura falhar. O "discordo" agora vira um número por plataforma e por versão do prompt, num registro que só a API escreve: um usuário que forja uma análise para si mesmo não consegue pesar na taxa. E o login da extensão não depende mais do Site URL do Supabase, então a troca para o ID da loja é só acrescentar a URL exata do novo ID.

**A sessão 44, em quatro frases:** os cassetes que o CI usa para medir a IA sem gastar cota passaram a guardar também, por vaga, quantos valores a guarda tirou da resposta e quantos tokens ela teve (só números), o que permite descobrir por que o 2º provedor deixa campos vazios sem fazer chamada nenhuma. Todo arquivo `.sql` do repositório agora fica em fim de linha Unix, preso por uma regra que o próprio CI confere, e o teste do banco na estação passa de primeira. O cache compartilhado dos fatos de uma vaga é apagado quando três pessoas diferentes dizem que um fato veio errado, guardando só um pseudônimo de cada uma (um código derivado do id com um segredo do servidor, num domínio diferente do usado no limite de pedidos). E os bloqueios por excesso de pedidos (o erro 429) passaram a aparecer no resumo de telemetria por tipo de limite, com o teto de séries do resumo revisto para caber todas as combinações possíveis.

**A sessão 45, em quatro frases:** para descobrir por que o Llama da Workers AI deixa o título vazio, a equipe montou um modo de teste que troca só o corpo do pedido (cinco variantes, dez vagas do golden dataset), sem mexer em nada do produto, e que você roda quando quiser pelo *HITL-QUEUE §HITL-055* (o Passo B). Um desenho novo, ainda sem código, tira as chaves da API das variáveis do Cloud Run e as põe no **Secret Manager** do Google, lidas por uma conta só da API, e deixa o GitHub implantar a API sem nenhuma chave guardada (o **Workload Identity Federation**), sempre com o seu clique de aprovação ([ADR-033-secret-manager-and-wif](../arquitetura/ADRs/ADR-033-secret-manager-and-wif.md), *HITL-QUEUE §HITL-056*). Você abriu a **Fase 2**: o [ADR-034-phase2-opening](../arquitetura/ADRs/ADR-034-phase2-opening.md) põe o beta público (a privacidade revisada, as lojas, a cobrança e a medida do custo) antes dos épicos de expansão, e o modelo de ameaças ganhou a versão 3 com as fronteiras novas: o gateway de pagamento, as lojas (uma conta de loja roubada publicaria código para todo mundo) e os outros navegadores. As decisões de negócio (o modelo de cobrança, o gateway, o Supabase pago) estão no *HITL-QUEUE §HITL-057*, cada uma com a recomendação da equipe.

**A sessão 46, em quatro frases:** você aprovou a Fase 2 e o deploy sem chave guardada, e o CI ganhou um 6º job, o `deploy`: ele só roda num push ao `master`, depois dos 5 checks, espera o seu clique no Environment `production`, constrói e confere a imagem como o job `image` antes de pegar qualquer credencial, entra no Google Cloud pelo Workload Identity Federation (nenhuma chave guardada em lugar nenhum) e só troca a imagem do serviço, por digest, conferindo depois que a revisão no ar é essa imagem e que o `/health` responde. A política do CI ganhou uma única exceção nomeada para esse job: o token do GitHub, a action de autenticação e uma lista fechada de comandos do `gcloud` só valem nele; e os nomes do Google Cloud e a URL do serviço aparecem mascarados no log, porque o log do CI é público ([ADR-033-secret-manager-and-wif](../arquitetura/ADRs/ADR-033-secret-manager-and-wif.md) §9). A página `/privacidade` virou a política completa em português: quem processa os seus dados, em que país (Estados Unidos) e para quê, as medidas de segurança, os seus direitos com a petição à ANPD, e o texto do *Uso Limitado* e das permissões igual palavra por palavra ao da listagem da loja, que o empacotador confere contra o manifesto ([ADR-031-analysis-history-and-feedback](../arquitetura/ADRs/ADR-031-analysis-history-and-feedback.md) §7.12). A leitura dos termos de cada provedor achou um ponto de atenção: o Vercel Hobby, onde o portal roda, pode usar o conteúdo para treinar modelos se você não desligar, e não permite uso comercial; desligar o treino, ligar o ZDR do Groq e decidir o mecanismo legal da transferência estão no *HITL-QUEUE §HITL-058*.

**A sessão 47, em quatro frases:** o job de deploy rodou uma vez no `master` antes de o ambiente protegido existir e parou sozinho no primeiro passo, porque as variáveis do Google Cloud ainda não estavam lá: o desenho "falha fechada" foi visto funcionando no real ([ADR-033-secret-manager-and-wif](../arquitetura/ADRs/ADR-033-secret-manager-and-wif.md) §10). As variantes da Workers AI mostraram duas causas diferentes para os campos vazios (a posição do título no schema e a decodificação guiada nos outros campos); a combinação das duas virou uma variante nova, com o critério de aceite escrito antes de medir ([ADR-035-workers-ai-json-object](../arquitetura/ADRs/ADR-035-workers-ai-json-object.md)). A linha de resumo da telemetria ganhou um campo pequeno, só com números do intervalo (análises, quedas para o caminho sem IA e cota esgotada), porque a documentação do Cloud Logging mostra que um alerta não consegue somar os contadores acumulados ([ADR-010-log-allowlist-and-telemetry](../arquitetura/ADRs/ADR-010-log-allowlist-and-telemetry.md), emenda da sessão 47). O passo a passo dos alertas e do orçamento, com os preços conferidos na fonte, está no *alertas-observabilidade*.

**A sessão 48, em quatro frases:** a equipe rodou ela mesma, na cota gratuita e com a sua autorização, a medida que faltava: com o schema no fim da mensagem de sistema e o título depois da lista de tecnologias, o Llama da Workers AI deixou de esvaziar campos (0 de 10 vazios em todos, contra o título vazio em 10 de 10 na versão atual, medida no mesmo dia como controle), sem nenhuma resposta recusada pela guarda ([ADR-035-workers-ai-json-object](../arquitetura/ADRs/ADR-035-workers-ai-json-object.md) §7). A correção virou o prompt `p4`, mas mora num branch separado (`wai/w2-correcao`): lá o gate de evals recusa o prompt novo de propósito até os dois cassetes serem gravados de novo, e só os critérios escritos antes (nenhuma queda acima de 2 pontos, nenhum achado de injeção, no máximo 2 recusas em 83 vagas) deixam o `p4` chegar ao branch principal (*HITL-QUEUE §HITL-060*). O Groq, o 1º provedor, continua recebendo exatamente o mesmo pedido, e um teste agora compara o corpo dele byte a byte. Você ligou o alerta de orçamento do Google Cloud e decidiu manter o projeto em modo portfólio, com custo zero no Supabase gratuito: a cobrança, o Supabase pago e o beta aberto ficam parados até você pedir ([ADR-034-phase2-opening](../arquitetura/ADRs/ADR-034-phase2-opening.md) §6).

**A sessão 50, em quatro frases:** você decidiu ficar com o prompt atual (`p3`) na Workers AI depois que a correção `p4` foi reprovada nas 83 vagas, então a trilha das omissões fechou: a fusão com a Camada 1 continua cobrindo o título, os 13 avisos do gate ficam aceitos, e o modo que gastava cota para testar variantes saiu do código (ele agora recusa antes de ler qualquer chave; [ADR-035-workers-ai-json-object](../arquitetura/ADRs/ADR-035-workers-ai-json-object.md) §11). O CI ganhou um 7º job, o `e2e-csp`: ele abre a extensão de verdade no Microsoft Edge que já vem na máquina do GitHub, sem baixar navegador e sem segredo, e prova que a CSP bloqueia toda conexão fora da API; antes, confere que o Edge é pelo menos o 155, porque a imagem muda toda semana ([ADR-019-ci-github-actions](../arquitetura/ADRs/ADR-019-ci-github-actions.md), emenda da sessão 50). Ele só informa, sem travar o merge; depois de 3 PRs verdes você pode torná-lo obrigatório (*HITL-QUEUE §HITL-063*). Você instalou o Renovate só neste repositório; ele ainda não rodou, e a issue do painel aparece sozinha na 1ª execução.

**A sessão 51, em quatro frases:** o PR #46 fechou o 28º ciclo com o CI inteiro verde (9.610 testes, 252 no banco) e foi o 1º com o teste da CSP no Edge do GitHub passando, o 1º de 3 antes de ele poder virar obrigatório. A equipe desenhou, só no papel, o câmbio do dia como opção ([ADR-036-live-fx-rates](../arquitetura/ADRs/ADR-036-live-fx-rates.md), proposto): hoje uma vaga em dólar, euro ou peso é convertida por uma tabela fixa de julho, e a proposta busca a taxa do dia numa fonte gratuita, sem mandar nada seu, mas só aceita o número se ele cair entre a metade e o dobro da tabela e tiver no máximo 5 dias; em qualquer falha (fonte fora do ar, resposta gigante, taxa invertida, prazo de 0,9 s estourado) a nota volta à tabela. A opção nasce desligada, e o relatório passa a dizer de que dia é a taxa usada na linha do salário. A escolha da fonte é sua (o banco central brasileiro, o Frankfurter ou o ExchangeRate-API, ou não fazer), no HITL-064.

Próximo: [03-mapa-completo-de-arquivos](03-mapa-completo-de-arquivos.md).

**A sessão 52, em quatro frases:** o PR #47 fechou o 29º ciclo com o CI inteiro verde (9.610 testes, 252 no banco) e foi o 2º com o teste da CSP no Edge passando, faltando um para ele poder virar obrigatório. Você decidiu não implementar o câmbio do dia (o HITL-064 com D): poucas vagas estrangeiras não pagam uma dependência externa nova, então a proposta ficou só como registro ([ADR-036-live-fx-rates](../arquitetura/ADRs/ADR-036-live-fx-rates.md), rejeitado) e a ameaça que ela trazia saiu do modelo de ameaças. A equipe mediu, sem rede e sem cota, quanto uma taxa errada pesa: nos 83 casos do dataset, com o seu critério em reais, um erro de 20% troca a faixa de só 2 de 1.328 combinações, todas numa vaga argentina perto de um salário mínimo obrigatório, mas nessa vaga a nota salta até 50 pontos. Por isso a atualização da tabela de julho é uma decisão sua (o HITL-065): atualizar agora, revisar a cada trimestre e mudar só se alguma taxa se afastar mais de 15% (a recomendação), ou manter.

**A sessão 53, em quatro frases:** o PR #48 fechou o 30º ciclo com o CI inteiro verde e foi o 3º com o teste da CSP no Edge passando, então você o tornou obrigatório, e o deploy da API agora também espera por ele (são 6 checks). O portal ganhou cara de produto: uma página inicial que explica o Trampo e a privacidade, uma navegação da conta, os critérios em blocos com dicas, o histórico com a nota em destaque e uma etiqueta colorida por faixa, e as ações que apagam dados em zonas vermelhas, tudo sem JavaScript próprio e sem estilo em linha (a política de segurança do conteúdo continua intacta). O painel da extensão usa as mesmas cores e mostra a nota com uma barra, os avisos de instrução escondida em destaque e um contador no "colar o texto". A triagem das dependências não achou nada explorável em produção, e a tabela de câmbio fica como está até a revisão de março de 2027.

**As sessões 54 e 55, em quatro frases:** o PR #49 fechou o 31º ciclo e trouxe o 1º deploy da API feito pelo próprio CI, e o passo que publica a imagem agora faz o login no registro com um token de 10 minutos, para um erro de permissão aparecer com a causa em vez de virar acesso anônimo. O painel da extensão caía depois de 30 segundos parado (o navegador desliga o Service Worker ocioso, e o teste antigo não via isso porque o próprio teste o mantinha acordado): agora o Service Worker se mantém vivo enquanto o painel estiver aberto, sem rede e sem permissão nova, e o painel religa sozinho, no máximo 3 vezes seguidas, se a conexão ainda cair. No portal, a importância dos critérios diz o efeito na nota ("Não conta na nota", "Conta médio", "Eliminatório"), ligar salário, localização, idiomas ou benefícios já faz o critério contar, e o histórico esconde os botões de uma vaga já avaliada atrás de um "Alterar avaliação". Três dependências subiram depois de duas semanas de quarentena (a que tinha os avisos críticos só no Windows, o React e um plugin da API), e um teste que falhava 1 vez a cada 256 rodadas foi corrigido pela causa, medida.

**A sessão 56, em três frases:** o PR #50 fechou o 32º ciclo, e o deploy da API pelo CI passou na 1ª tentativa, já com o login explícito no registro. Quando a conexão do painel ainda cai (o navegador desligou o Service Worker por outro motivo), a tela agora fica como estava, sem aviso: o painel religa em silêncio, um "Analisar" clicado nesse meio-tempo espera a conexão nova e sai por ela, e o aviso só aparece se a extensão ficar fora do ar de verdade; a prova de que o painel parado não cai passou a rodar no CI, no mesmo job do teste da CSP. O Fastify subiu para a versão que corrige um aviso de segurança alcançável (o handler que podia rodar depois de um 401 com o cliente desconectado); o Next.js e o jose ficaram, porque os avisos novos do Next.js não se aplicam ao portal e a versão nova do jose ainda está na quarentena; e o pedido de guardar o cargo, a empresa e o link no histórico virou um desenho no papel (o ADR-037), que só se implementa com o aval do dono.

**A sessão 57, em duas frases:** o PR #51 fechou o 33º ciclo, e a prova de que o painel parado não cai rodou pela primeira vez no CI, no Linux. O dono aprovou o ADR-037, e o histórico ganhou o contrato e o banco para guardar o resumo da nota, o cargo, a empresa e o link limpo, só para quem aceitar a versão nova do aceite (sem ele, o próprio banco descarta esses campos, e desligar apaga); a API, a extensão e o portal entram nas próximas fatias.
