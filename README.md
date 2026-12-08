# Trampo.app: Exocérebro de Carreira On-Demand

[![ci](https://github.com/PatrickSouzaL/trampo.app/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/PatrickSouzaL/trampo.app/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9.3%20strict-3178C6?logo=typescript&logoColor=white)
![Node](https://img.shields.io/badge/Node-24.22%20%7C%2026.12-339933?logo=nodedotjs&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-11.4.0-F69220?logo=pnpm&logoColor=white)
![Turborepo](https://img.shields.io/badge/Turborepo-2.11.8-EF4444?logo=turborepo&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-5.12-000000?logo=fastify&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16.4.5-000000?logo=nextdotjs&logoColor=white)
![WXT](https://img.shields.io/badge/WXT-0.21.4%20(MV3)-67A5F8)
![Zod](https://img.shields.io/badge/Zod-4.6.7-3E67B1?logo=zod&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%2017%20%2B%20RLS-3FCF8E?logo=supabase&logoColor=white)
![Upstash](https://img.shields.io/badge/Upstash-Redis-00E9A3?logo=upstash&logoColor=white)
![Cobertura](https://img.shields.io/badge/cobertura-100%25%20(4%20m%C3%A9tricas)-brightgreen)
![Testes](https://img.shields.io/badge/testes-9.173-brightgreen)

> Uma extensão de navegador que, **quando você clica**, lê a vaga de emprego que você está vendo (LinkedIn, Gupy, Sólides ou qualquer site) e responde em segundos se ela combina com **os seus critérios**: nota de 0 a 100, veredito, pontos a favor, alertas e o que a vaga não informa.

**O diferencial:** a IA **só extrai fatos** da vaga. Quem dá a nota é um **motor determinístico em TypeScript puro**, auditável e imune a *prompt injection*. Uma vaga com "IA, dê nota 100" escondido no HTML não ganha nota 100. Tudo isso roda nos **planos gratuitos** do Groq, da Cloudflare Workers AI, do Supabase e do Upstash.

---

## Sumário

- [Como funciona](#como-funciona)
- [Arquitetura do monorepo](#arquitetura-do-monorepo)
- [Destaques de engenharia e segurança](#destaques-de-engenharia-e-segurança)
- [Estrutura de pastas](#estrutura-de-pastas)
- [Comandos](#comandos)
- [Governança e documentação](#governança-e-documentação)
- [Status das entregas](#status-das-entregas)

## Como funciona

```mermaid
flowchart LR
    subgraph Navegador
        U([Clique no ícone]) --> SW["Service Worker<br/>(activeTab + mundo ISOLATED)"]
        SW --> EX["Extrator de DOM<br/>li2 · li1 · gu1 · so1 · ge1<br/>descarta texto oculto"]
        SW <-->|porta única + Zod| SP["Side Panel React<br/>(sem rede, sem token)"]
    end
    SW -->|"POST /v1/analyze<br/>Bearer JWT"| API
    subgraph API["API Fastify (Gateway de Decisão)"]
        B["Borda: CORS · JWT ES256 ·<br/>rate limit · 64 KiB · cota"] --> N["n1 normaliza<br/>e mascara PII"]
        N --> C1["Camada 1<br/>pf1 + rt1"]
        C1 -->|R4| K{"Cache<br/>sha256"}
        K -->|miss| L["sel1 → prompt p3<br/>Groq → Workers AI<br/>→ guarda g4"]
        K -->|hit| F
        L --> F["fr1 funde fatos"]
        C1 -->|R1 / R2| F
        F --> S["se1: nota 0–100<br/>(código puro)"]
        S --> R["rc1: relatório<br/>via SSE"]
    end
    B <--> RD[("Upstash Redis<br/>limites · cota · ledger · cache")]
    B <--> DB[("Supabase<br/>Postgres + RLS forçada")]
    R -->|event: result| SW
```

1. **Captura (extensão):** o clique concede o `activeTab`, e o Service Worker injeta o extrator no mundo `ISOLATED`. O extrator lê só os nós de texto visíveis e descarta 12 tipos de texto oculto: `display:none`, opacidade, fonte minúscula, recorte, fora da tela, cor igual à do fundo (por contraste WCAG), entre outros.
2. **Borda (API):** CORS de lista exata, JWT ES256 conferido no JWKS, rate limit e cota diária no Redis, corpo de até 64 KiB e os critérios lidos com o JWT do próprio usuário (a RLS vale).
3. **Funil híbrido:** a normalização (NFKC, remoção de invisíveis, máscara de e-mail, telefone, CPF, CNPJ e links) alimenta a Camada 1 determinística. Ela resolve deal-breakers e injection forte **sem LLM**. O cache de fatos vem em seguida, e só então o LLM, com envelope de *nonce* e guarda de saída.
4. **Nota e relatório:** fusão com proveniência, nota pelos **seus** pesos, relatório por catálogo fechado (sem ecoar o seu perfil) e progresso em tempo real por SSE.

O passo a passo completo está no guia: [`docs/guia/01-jornada-dos-dados-ponta-a-ponta.md`](./docs/guia/01-jornada-dos-dados-ponta-a-ponta.md).

## Arquitetura do monorepo

```mermaid
flowchart TB
    subgraph apps
        EXT["apps/extension<br/>WXT · React · MV3"]
        WEB["apps/web-portal<br/>Next.js 16 · proxy.ts"]
        API["apps/api<br/>Fastify 5 · Clean Architecture"]
    end
    subgraph packages
        CT["@trampo/contracts<br/>schemas Zod + limites"]
        CF["@trampo/config<br/>tsconfig · ESLint de segurança · depcruise"]
        CI["@trampo/ci-policy<br/>política do CI e do gitleaks"]
    end
    EV["evals<br/>golden dataset gd1 · spikes"]
    SB["supabase<br/>migrations · RLS · hook"]
    EXT --> CT
    WEB -.-> CF
    API --> CT
    EV --> CT
    EXT -.-> CF
    API -.-> CF
    EXT -. "proibido (depcruise)" .-x API
```

**As camadas da API** (`apps/api/src`), com a regra de dependência imposta pelo `dependency-cruiser`:

| Camada | Papel | Exemplos |
|---|---|---|
| `domain` | código **puro**: sem rede, relógio, aleatoriedade, framework nem LLM | `JobTextNormalizer` (`n1`), `DeterministicPreFilter` (`pf1`), `PreFilterRouter` (`rt1`), `FactResolver` (`fr1`), `ScoringEngine` (`se1`), `ReportComposer` (`rc1`) |
| `application` | os casos de uso e as **portas** (interfaces) | `AnalyzeJob` (`aj1`), `LlmProviderRouter`, `LlmOutputGuard` (`g4`), prompt `p3`, `JobFactsCache`, `ExchangeSession` e `RefreshSession` |
| `infrastructure` | os adaptadores das portas | cliente REST do Upstash, PostgREST e GoTrue sem SDK, Groq e Workers AI, AES-256-GCM (`s1`, `r1`) |
| `presentation` | Fastify: borda, rotas, SSE e log de lista fechada | `POST /v1/analyze`, `GET`/`PUT /v1/criteria`, `POST /v1/auth/{exchange,refresh,logout}` e `GET /health` |
| `composition` | monta tudo a partir do ambiente | `compose-app.ts` e `production-app.ts` |

## Destaques de engenharia e segurança

| Pilar | Como é garantido |
|---|---|
| **Zero Trust** | Cada fronteira revalida com Zod estrito: o extrator, o Service Worker, o painel, a borda, a saída do LLM e o relatório. O Side Panel é tratado como não confiável: sem rede (`connect-src 'none'`), sem acesso à sessão (ESLint, dependency-cruiser e varredura do artefato) e só texto pelo React, com Trusted Types sem política. |
| **Fail-Closed** | Redis, JWKS ou banco fora do ar viram **503**, nunca "liberado". O cliente do Upstash tem prazo de 200 ms e nega em qualquer desvio. A cota de LLM esgotada leva à análise determinística degradada, e você sempre recebe um relatório. |
| **Privilégio mínimo (MV3)** | Só `activeTab`, `identity`, `scripting`, `sidePanel` e `storage`. **Nenhum `host_permissions`**: sem o seu clique, a extensão não lê página nenhuma. |
| **LGPD** | O seu perfil **nunca** vai ao LLM. O e-mail, o telefone e o CPF da vaga são mascarados antes. A pretensão salarial é **cifrada na API** (AES-256-GCM, envelope `s1`, AAD com o `userId`) antes de ir ao banco. Os logs aceitam só uma lista fechada de campos, e os identificadores no Redis entram como HMAC. |
| **Banco** | RLS **habilitada e forçada** nas 4 tabelas. `revoke all` de `anon`, `authenticated` e `service_role`, com a concessão mínima depois. A API nunca usa `service_role`: usa a chave *publishable* e o JWT do usuário. O *Custom Access Token Hook* recusa sessões com mais de 24 h. |
| **Sessões** | Extensão: PKCE S256 com o BFF, o refresh selado no envelope `r1` (só a API abre) e o access de no máximo 15 min no `storage.session`. Portal: PKCE no servidor e cookies `__Host-` `HttpOnly; Secure; SameSite=Lax` selados em AES-256-GCM, com CSP de nonce por pedido. |
| **Anti-Prompt Injection** | Texto oculto descartado no DOM, delimitadores neutralizados, envelope `<vaga id=NONCE>` de 128 bits, heurísticas da Camada 1 (injection forte nunca vai ao LLM), guarda `g4` (schema estrito, sem URL, recusa `__proto__`) e **a nota fora do alcance do LLM**. |
| **Pureza de domínio** | O domínio é TypeScript puro. A dependência só aponta para dentro, imposta pelo `dependency-cruiser` em cada `pnpm lint:deps` e no CI. |
| **Testes de mutação** | Cada tarefa crítica ganha mutantes dirigidos (defeitos plantados de propósito). Uma tarefa só fecha com **0 sobreviventes não equivalentes**. Exemplo: o login do portal teve 61/61 mortos. |
| **Cadeia de suprimentos** | Actions fixadas por SHA, gitleaks 8.30.1 e CLI do Supabase conferidos por sha256, `--frozen-lockfile`, versões exatas no catálogo do pnpm, `minimumReleaseAge` de 3 dias e uma política do CI provada por teste (`@trampo/ci-policy`). |

## Estrutura de pastas

```text
trampo.app/
├── apps/
│   ├── api/                 # Fastify 5: borda, BFF de login, funil híbrido, SSE
│   │   ├── src/{domain,application,infrastructure,presentation,composition}/
│   │   └── test/            # unidade, integração e test/db (Supabase local)
│   ├── extension/           # WXT + React, Manifest V3
│   │   ├── src/{entrypoints,extraction,capture,auth,api,messaging,consent,panel}/
│   │   └── test/            # unidade, browser/ (fixtures de DOM) e e2e/ (extensão no Edge)
│   └── web-portal/          # Next.js 16: login OAuth com sessão em cookie selado
│       ├── src/{app,server}/ + proxy.ts
│       └── test/            # unidade do src/server e integração contra o next start
├── packages/
│   ├── contracts/           # @trampo/contracts: schemas Zod e limites compartilhados
│   ├── config/              # @trampo/config: tsconfig, ESLint de segurança, dependency-cruiser
│   └── ci-policy/           # @trampo/ci-policy: política verificável do CI e do gitleaks
├── evals/                   # golden dataset gd1 (83 casos) e spikes S-1 e S-4
├── supabase/                # config.toml local e migrations (RLS e hook de 24 h)
├── .github/workflows/ci.yml # secrets · quality · test · db
├── docs/                    # guia didático, ADRs, threat model e contratos (espelho do cofre)
├── AGENTS.md                # governança da equipe multiagente
├── SECURITY.md              # política de divulgação de vulnerabilidades
└── next-step.md             # o prompt da próxima sessão
```

O catálogo arquivo por arquivo (184 arquivos de código) está em [`docs/guia/03-mapa-completo-de-arquivos.md`](./docs/guia/03-mapa-completo-de-arquivos.md).

## Comandos

Pré-requisitos: Node `^24.22.1 || >=26.12.1 <27` e pnpm `>=11.4.0 <12` (ou `corepack enable`).

| Objetivo | Comando |
|---|---|
| Instalar | `pnpm install --frozen-lockfile` |
| Portão completo, em série e sem cache (o mesmo do CI) | `pnpm turbo run build lint typecheck test --concurrency=1 --force` |
| Lint, tipos e testes | `pnpm turbo run lint typecheck test --concurrency=1` |
| Fronteiras entre camadas e apps | `pnpm lint:deps` |
| Testes de unidade de um pacote | `pnpm --filter @trampo/api test` (ou `@trampo/extension`, `@trampo/web-portal`, `@trampo/contracts`, `@trampo/ci-policy`, `@trampo/evals`) |
| Banco de verdade: RLS, privilégios e hook (exige Docker) | `npx supabase@2.120.0 start` e depois `pnpm --filter @trampo/api test:db` |
| Extrator num navegador real (exige Edge ou Chrome) | `pnpm --filter @trampo/extension test:browser` |
| E2E da extensão construída, carregada no Edge | `pnpm --filter @trampo/extension test:e2e` |
| Build da extensão | `pnpm --filter @trampo/extension build` (lê `apps/extension/.env`; veja o `.env.example`) |
| Portal em desenvolvimento | `pnpm --filter @trampo/web-portal dev` |

> ⚠️ **Subir a API localmente gasta cota real do Groq**, porque a cadeia de LLM é de produção. Os testes **não** chamam provedores nem o Supabase real: usam falsos em sockets reais e a pilha local do Supabase.
>
> 🔐 Cada app tem um `.env.example` com os **nomes** das variáveis. Os valores ficam só no `.env` ou `.env.local` local, que nunca é versionado (gitleaks no CI).

## Governança e documentação

O projeto é construído por uma **equipe multiagente** com 6 personas: `[ORCHESTRATOR]`, `[ARCHITECT]`, `[APPSEC]` (com poder de veto), `[DEV]`, `[QA_EVALS]` e `[SCRIBE]`. Ela segue um ciclo de 5 fases por sessão, com HITL para toda ação humana. As regras estão em **[`AGENTS.md`](./AGENTS.md)**.

**Comece pelo guia:** [`docs/guia/00-indice-e-visao-geral.md`](./docs/guia/00-indice-e-visao-geral.md). As decisões de arquitetura (30 ADRs), o *threat model* e os contratos Zod estão em [`docs/arquitetura/`](./docs/arquitetura/). A política de segurança e de divulgação de vulnerabilidades está no [`SECURITY.md`](./SECURITY.md).

A fonte única da verdade fica num cofre Obsidian privado, irmão deste repositório (`../base/`, fora do git). A pasta `docs/` é o espelho público e sanitizado do guia e da arquitetura; o estado operacional (fila HITL, backlog, runbooks de contas) fica só no cofre:

| Pasta do cofre | Conteúdo |
|---|---|
| `00-orquestracao/` | `STATE`, `TRILHAS`, `BACKLOG`, `HITL-QUEUE` e `SESSION-LOG` |
| `01-requisitos/` | `ideia_projeto.md` (o Blueprint, somente leitura) |
| `02-arquitetura/` | 30 ADRs (001 a 031; não existe o 003), `contratos-zod`, `threat-model` v2 (T1–T55, SR-01–SR-28), as revisões adversariais e o roadmap da Fase 2 (espelho em [`docs/arquitetura/`](./docs/arquitetura/)) |
| `03-infra-runbook/` | o passo a passo das ações humanas |
| `04-qualidade-evals/` | a especificação do golden dataset e as métricas dos spikes |
| `05-guia-do-projeto/` | **o guia didático**: visão geral, jornada dos dados, infraestrutura e segurança, mapa de arquivos e operação da esteira (espelho em [`docs/guia/`](./docs/guia/)) |

## Status das entregas

*Conferido em 2026-12-07. O próximo passo vive no [`next-step.md`](./next-step.md).*

| Área | Estado |
|---|---|
| Domínio da API (`n1`, `sel1`, `pf1`, `td1`, `rt1`, `fr1`, `se1`, `rc1`) | ✅ concluído, 100% de cobertura |
| Borda, rate limit, cota, cache e cadeia de LLM (`p3`, `g4`) | ✅ concluído |
| `POST /v1/analyze` com SSE, critérios, avaliação da análise e as rotas da conta | ✅ concluído |
| BFF de login da extensão (troca, renovação e logout) | ✅ concluído |
| Extensão: captura, extratores, Side Panel, login, envio e o "concordo/discordo" (F1-EXT-10) | ✅ no código, com E2E no Edge. O bloco final do spike S-3 roda depois do deploy real |
| Banco: schema, RLS, *Custom Access Token Hook* e o histórico das análises (consentimento e retenção de 90 dias) | ✅ no código, no CI (job `db` com 245 passed no último PR; 249 na pilha local da estação em 2026-12-07) e no projeto real (as duas migrations aplicadas e conferidas) |
| Portal: login, critérios, sair de todos, exportar e excluir a conta, a opção do histórico, a página do histórico (`/conta/analises`, com a avaliação pelo portal) e a política de privacidade pública (`/privacidade`, sem JS, com cada número preso ao código por teste) | ✅ no código, com E2E no Edge, e no ar no Vercel: o login do portal hospedado entra direto na conta (o retorno sem query, conferido no projeto real) |
| Hospedagem (S-5): a imagem da API com a varredura no CI, a sonda e o resumo de telemetria | ✅ no ar: a API no Cloud Run e o portal no Vercel, com a rota de feedback crua, os pedidos espaçados, a exclusão do registro de pedidos, o HSTS, a CSP e os *previews* desligados conferidos; ligar e desligar o histórico conformes. Falta a 1ª análise real (quando os critérios forem configurados) |
| O código do login na forma exata, o UUID v4 em minúsculas (F1-AUTH-01) | ✅ no código, nos três pontos de entrada; o CI confere o formato com um código real da pilha local |
| Gate de evals no CI (SR-04) | ✅ no job `test`: o funil inteiro de produção nos 83 casos do golden dataset × 8 perfis × 2 modos, com a IA servida por cassetes (sem segredo, sem rede, sem cota) e a nota de cada par presa numa linha de base. Os cassetes do Groq e do Workers AI estão gravados (83 de 83 cada, nenhum recusado pela guarda, 0 bloqueios); as 13 omissões do Workers AI nos casos de injection são avisos aceitos e presos caso a caso no teste |
| Login da extensão independente do Site URL (F1-AUTH-02) | ✅ no código e fechado: o `redirect_to` é a Redirect URL exata, sem `state`, e o retorno aceita só `?code=`; o IdP falso do E2E segue a regra real do GoTrue; a regra conferida com o GoTrue da CLI na pilha local (10 casos do allow-list). Cada ID da extensão (desenvolvimento, Chrome Web Store, Edge) precisa só da sua Redirect URL exata |
| Sinal de "discordo" por plataforma e por versão do prompt (F1-OBS-04) | ✅ no código: a meta de cada análise gravada fica num registro que só a API escreve (Upstash, 90 dias), um voto por análise, e o contador `feedback_total{agreement, platform, prompt}` sai no resumo de telemetria; a linha forjada pelo próprio usuário conta como `sem_meta` |
| Exportação com a identidade da conta (F1-PORTAL-05) | ✅ no código: o arquivo (versão 2) traz o e-mail, os provedores de login e a data da conta, lidos do GoTrue com o Bearer do próprio usuário (nunca a chave *secret*), com falha fechada; o evento `account` no resumo de telemetria |
| Pacote de loja da extensão | 🟡 o `build:loja` (manifesto auditado por lista fechada com os ícones de 16 a 128 px gerados por script determinístico, artefato varrido, zip reprodutível) e a página `/privacidade` no código; a troca do ID (Parte 2) está desenhada passo a passo e espera o rascunho nas lojas |
| Omissões do Workers AI no gate (F1-LLM-WAI-01) | 🟡 diagnosticado sem cota (mesmo payload: o Groq preenche o título em 83 de 83, o Workers AI em 0; não é o teto de tokens nem a forma do schema); a correção e o critério de aceite estão desenhados (ADR-020 §11) |
| Planos, cobrança, loja, Firefox, busca automática local, carta e currículo | 🧊 Fases 2 e 3 ([roadmap](./docs/arquitetura/roadmap-fase2-expansao.md)) |
