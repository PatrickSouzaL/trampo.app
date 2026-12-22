<div align="center">

# 🧭 Trampo.app

**Seu exocérebro de carreira: abra uma vaga, clique na extensão e saiba em segundos se ela combina com você.**

[![CI](https://github.com/PatrickSouzaL/trampo.app/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/PatrickSouzaL/trampo.app/actions/workflows/ci.yml)
![Testes](https://img.shields.io/badge/testes-10.255-brightgreen)
![Cobertura](https://img.shields.io/badge/cobertura-100%25%20nas%204%20m%C3%A9tricas-brightgreen)
![Mutação](https://img.shields.io/badge/muta%C3%A7%C3%A3o-0%20sobreviventes-brightgreen)
[![Segurança](https://img.shields.io/badge/seguran%C3%A7a-SECURITY.md-blue)](./SECURITY.md)

![TypeScript](https://img.shields.io/badge/TypeScript-5.9%20strict-3178C6?logo=typescript&logoColor=white)
![Node](https://img.shields.io/badge/Node-24%20%7C%2026-339933?logo=nodedotjs&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![WXT](https://img.shields.io/badge/WXT-Manifest%20V3-67A5F8)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS-3FCF8E?logo=supabase&logoColor=white)
![Upstash](https://img.shields.io/badge/Upstash-Redis-00E9A3?logo=upstash&logoColor=white)

</div>

---

## 📌 Sumário

- [Visão geral e proposta de valor](#-visão-geral-e-proposta-de-valor)
- [Como funciona na prática](#-como-funciona-na-prática)
- [Diferenciais de engenharia e privacidade](#-diferenciais-de-engenharia-e-privacidade)
- [Arquitetura, stack e mapa do monorepo](#-arquitetura-stack-e-mapa-do-monorepo)
- [Qualidade e confiabilidade](#-qualidade-e-confiabilidade)
- [Como rodar localmente](#-como-rodar-localmente)
- [Aprofundamento](#-aprofundamento)

---

## 💡 Visão geral e proposta de valor

**O problema:** quem procura emprego lê dezenas de vagas por semana, e a maioria não serve. O modelo é presencial quando você só aceita remoto, o salário não fecha, a senioridade é outra, a stack não tem nada a ver. Descobrir isso exige ler cada anúncio inteiro, com atenção, toda vez.

**O que o Trampo.app faz:** você diz uma vez, no portal, o que importa para você (modelo de trabalho, cidade, salário, senioridade, tecnologias, tipo de contrato, benefícios e o peso de cada um). Depois, em qualquer vaga do LinkedIn, da Gupy, da Sólides ou de outro site, basta **um clique** na extensão: em poucos segundos aparece uma **nota de 0 a 100**, um **veredito**, os pontos a favor, os alertas (o salário que não aparece, a cultura de pressão) e o que a vaga simplesmente não informa.

**Por que a abordagem é híbrida:**

| | |
|---|---|
| 🧮 **Regras determinísticas primeiro** | Boa parte das vagas se resolve sem IA: um deal-breaker explícito (presencial quando você só quer remoto) já decide. É rápido, grátis e explicável. |
| 🤖 **IA só sob demanda, e só para extrair fatos** | Quando o texto é ambíguo, um LLM lê a vaga e devolve **fatos estruturados** (título, senioridade, stack, salário). Ele **nunca dá a nota**: quem pontua é um motor em TypeScript puro, com os **seus** pesos. |
| 🔒 **Privacidade por construção** | O seu perfil e a sua pretensão salarial **nunca vão para a IA**. A IA vê só o texto público da vaga, com e-mails, telefones e documentos mascarados. |
| 💸 **Custo zero em produção** | Tudo roda nos planos gratuitos (Cloud Run, Vercel, Supabase, Upstash, Groq e Cloudflare Workers AI), com cache, cotas e um fallback determinístico quando a IA não responde. |

---

## 🚶 Como funciona na prática

1. **Configure uma vez:** entre no portal com Google ou GitHub e preencha os seus critérios, com o peso de cada um.
2. **Abra uma vaga:** no LinkedIn, na Gupy, na Sólides ou em qualquer página.
3. **Clique no ícone da extensão** (ou use Alt+Shift+V): só então ela lê a página (nenhuma permissão ampla; sem clique, nada é lido), descartando o texto escondido que poderia enganar a IA.
4. **Receba o relatório em segundos:** o cartão do ícone mostra a nota, o veredito e o resumo; **Ver detalhes completos** abre o painel lateral com o porquê, e **Copiar resumo** leva o texto para onde você quiser.
5. **Opine, se quiser:** "concordo" ou "discordo" ajuda a medir a qualidade; com o histórico ligado, as análises ficam no portal por 90 dias, com filtros, um resumo do que mais falta nas vagas, a comparação de duas vagas lado a lado e uma planilha para baixar. Você pode exportar ou apagar tudo.
6. **Quer um aviso?** Ligue, por site (LinkedIn, Gupy ou Sólides), o ponto no ícone quando houver uma vaga aberta. Ele olha só o endereço da aba, sem ler a página e sem gastar cota.

```mermaid
flowchart LR
    U(["👤 Você clica<br/>no ícone"]) --> X["🧩 Extensão<br/>lê só o texto visível"]
    X -->|"texto da vaga"| B["🛡️ API<br/>login, limites e<br/>máscara de dados pessoais"]
    B --> R{"Regras<br/>determinísticas<br/>decidem?"}
    R -->|"sim"| N["🧮 Motor de nota<br/>com os seus pesos"]
    R -->|"não"| C{"Fatos já<br/>em cache?"}
    C -->|"sim"| N
    C -->|"não"| L["🤖 IA extrai fatos<br/>(nunca a nota)"]
    L --> G["✅ Guarda valida<br/>a saída da IA"]
    G --> N
    N --> P["📊 Relatório no<br/>painel lateral"]
```

<details>
<summary><b>O caminho técnico completo (as peças versionadas do funil)</b></summary>

<br/>

Cada peça tem versão própria, que entra no relatório e na chave do cache: `n1` normaliza o texto (NFKC, invisíveis, máscaras de PII e links), `sel1` escolhe os trechos relevantes, `pf1` extrai sinais determinísticos, `rt1` escolhe a rota (R1 a R4), o cache guarda fatos por 10 dias pelo sha256 do texto normalizado, `p3` é o prompt de extração com envelope de *nonce*, `g4` é a guarda da saída do LLM, `fr1` funde os fatos com proveniência, `se1` calcula a nota e `rc1` monta o relatório por catálogo fechado. O relatório sai por SSE.

A jornada dado a dado está em [`docs/guia/01-jornada-dos-dados-ponta-a-ponta.md`](./docs/guia/01-jornada-dos-dados-ponta-a-ponta.md).

</details>

---

## 🛡️ Diferenciais de engenharia e privacidade

| Benefício | Como é garantido | Para mergulhar |
|---|---|---|
| **O seu perfil e o seu salário nunca vão para a IA** | A IA recebe só o texto público da vaga, mascarado. A pretensão salarial é cifrada na API (AES-256-GCM, com o seu id como dado associado) antes de chegar ao banco. | [ADR-001](./docs/arquitetura/ADRs/ADR-001-hybrid-engine-and-monorepo.md), [threat model](./docs/arquitetura/threat-model.md) |
| **Uma vaga não consegue "se dar nota 100"** | Texto oculto é descartado no navegador, a vaga vai num envelope com *nonce* de 128 bits, a injection forte nem chega à IA, a saída da IA passa por uma guarda estrita, e **a nota é calculada por código, não pela IA**. | [ADR-008](./docs/arquitetura/ADRs/ADR-008-llm-output-guard.md), [ADR-016](./docs/arquitetura/ADRs/ADR-016-deterministic-pre-filter.md), [ADR-023](./docs/arquitetura/ADRs/ADR-023-generic-dom-extractor.md) |
| **A extensão só lê o que você mandar** | Só `activeTab` e `scripting` sob o seu clique, e nenhum site na instalação. O aviso de vaga aberta é opcional, ligado por site, e olha só o endereço da aba ([ADR-039](./docs/arquitetura/ADRs/ADR-039-automatic-job-detection.md)). O painel lateral não tem rede nem acesso à sessão (CSP `connect-src 'none'`, regras de lint e varredura do artefato). | [ADR-004](./docs/arquitetura/ADRs/ADR-004-extension-auth.md), [ADR-025](./docs/arquitetura/ADRs/ADR-025-side-panel-ui.md) |
| **Exportar e apagar de verdade (LGPD)** | "Baixar meus dados" traz critérios, histórico, avaliações e a identidade da conta; "excluir a conta" apaga tudo por uma função do banco, sem chave de administrador. O histórico é opcional, desligado por padrão, e some em 90 dias. | [ADR-029](./docs/arquitetura/ADRs/ADR-029-account-export-and-delete.md), [ADR-031](./docs/arquitetura/ADRs/ADR-031-analysis-history-and-feedback.md) |
| **Nada abre quando algo cai** | Banco, Redis ou chaves de login fora do ar viram 503, nunca "liberado". A IA fora do ar vira análise determinística, e você recebe um relatório mesmo assim. | [ADR-014](./docs/arquitetura/ADRs/ADR-014-rate-limit-and-quota.md), [ADR-009](./docs/arquitetura/ADRs/ADR-009-llm-provider-router.md) |
| **Banco que se defende sozinho** | RLS habilitada **e forçada** em todas as tabelas; a API só fala com o banco com o token do próprio usuário. Um hook de token recusa sessões com mais de 24 h. | [ADR-018](./docs/arquitetura/ADRs/ADR-018-postgres-schema-rls-and-criteria.md), [ADR-026](./docs/arquitetura/ADRs/ADR-026-custom-access-token-hook.md) |
| **Um fato errado da IA não fica preso no cache** | Quando três pessoas diferentes dizem que um fato daquela vaga veio errado, a entrada compartilhada é apagada e a próxima análise extrai de novo, guardando só pseudônimos. | [ADR-015](./docs/arquitetura/ADRs/ADR-015-job-facts-cache.md) |
| **A chave do salário troca sem chave mestra** | Na rotação, a sua pretensão é relacrada com a chave nova na próxima vez que você lê os seus critérios, com o **seu** token e um pedido condicional que nunca sobrescreve uma gravação sua; se falhar, a leitura não muda. Nenhuma varredura com chave de administrador. | [ADR-018](./docs/arquitetura/ADRs/ADR-018-postgres-schema-rls-and-criteria.md) |
| **Mudança de prompt só entra pela medida** | Um prompt novo da IA passa por um portão com 83 vagas reais e critérios escritos **antes** da medida. O `p4` da Workers AI venceu numa amostra de 10 vagas e foi **reprovado nas 83** (recusas da guarda e campos inferidos errados): ficou fora da produção, e a trilha foi encerrada no `p3`. | [ADR-035](./docs/arquitetura/ADRs/ADR-035-workers-ai-json-object.md), [ADR-032](./docs/arquitetura/ADRs/ADR-032-eval-gate-ci.md) |
| **Telemetria sem dado pessoal** | Logs e métricas aceitam só uma lista fechada de campos e rótulos; nenhum id, e-mail, IP ou texto de vaga sai da API. Os alertas de custo e de falha (cota esgotada, fallback sem IA acima de 20%) leem só números do intervalo, com o filtro do Cloud Logging provado por teste contra a linha real. | [ADR-010](./docs/arquitetura/ADRs/ADR-010-log-allowlist-and-telemetry.md) |
| **A política de privacidade não pode mentir** | Cada número da página `/privacidade` (retenções, teto do texto, operadores, países) é conferido contra o código por teste; o texto da loja (propósito único, permissões, Uso Limitado) é um arquivo versionado que o empacotador confere contra o manifesto e que a página repete palavra por palavra; "não treina com seus dados" só aparece onde os termos do provedor confirmam. | [ADR-031 §7.12](./docs/arquitetura/ADRs/ADR-031-analysis-history-and-feedback.md) |

<details>
<summary><b>Mais detalhes de segurança (sessões, cadeia de suprimentos, repositório público)</b></summary>

<br/>

- **Sessões:** na extensão, login PKCE com um BFF na API, o refresh selado (só a API abre) e o token de acesso de no máximo 15 minutos em `storage.session`. No portal, PKCE no servidor e cookies `__Host-` `HttpOnly; Secure; SameSite=Lax` selados, com CSP de *nonce* por pedido.
- **Cadeia de suprimentos:** actions fixadas por SHA, versões exatas no catálogo do pnpm, `--frozen-lockfile`, pacote com menos de 3 dias recusado na instalação, binários (gitleaks, CLI do Supabase) conferidos por sha256 e uma política do próprio CI provada por teste (`@trampo/ci-policy`). O Renovate, quando instalado, segue o mesmo atraso, nunca faz *automerge*, não aceita preset de outro repositório e só propõe o *major* de `zod`, `jose`, `fastify`, `next` e `wxt` com aprovação humana; a política do `renovate.json` também é um teste.
- **Deploy sem chave guardada (Fase 2, no código):** os segredos da API no Secret Manager por versão fixa, lidos só por uma conta de serviço da própria API; o GitHub implanta por Workload Identity Federation, sem nenhuma chave guardada, num job único do `master` que espera a aprovação humana, constrói e confere a imagem antes de pegar a credencial, só troca a imagem por digest e confere a revisão servida e o `/health`; a política do CI prova a exceção comando a comando ([ADR-033](./docs/arquitetura/ADRs/ADR-033-secret-manager-and-wif.md) §9). A ativação no Google Cloud é um passo humano.
- **Repositório público:** gitleaks no histórico inteiro a cada PR, Secret Scanning e Push Protection ligados, e uma varredura própria de caminhos, hosts e identificadores antes de todo push.
- O modelo de ameaças completo (T1 a T74 e requisitos SR-01 a SR-36, com a versão 3 da Fase 2 aceita: as fronteiras da cobrança, das lojas e dos outros navegadores) está em [`docs/arquitetura/threat-model.md`](./docs/arquitetura/threat-model.md).

</details>

---

## 🏗️ Arquitetura, stack e mapa do monorepo

| Peça | Tecnologia | Papel |
|---|---|---|
| [`apps/extension`](./apps/extension) | WXT + React 19, Manifest V3 (Chrome e Edge) | o *dumb client*: captura sob clique, login PKCE no Service Worker, relatório no painel lateral e o pacote reprodutível para as lojas |
| [`apps/web-portal`](./apps/web-portal) | Next.js 16 (App Router), React 19, Tailwind 4 | login, critérios com modelos prontos, histórico com filtros, resumo, planilha, comparação e avaliação, exportar e excluir a conta, página pública de privacidade; formulários sem JavaScript próprio |
| [`apps/api`](./apps/api) | Fastify 5, Zod 4, jose, arquitetura limpa | o "Gateway de Decisão": borda, BFF de login da extensão, funil híbrido, nota, relatório por SSE e as rotas da conta |
| [`apps/probe`](./apps/probe) | Node puro, zero dependências | a sonda que mediu o Cloud Run (cabeçalhos, caminho cru, *buffer* de SSE) antes do deploy |
| [`packages/contracts`](./packages/contracts) | Zod (`z.strictObject`) | a língua comum: todos os schemas e limites, compartilhados pela extensão, pela API e pelo portal |
| [`packages/config`](./packages/config) | ESLint 9, typescript-eslint, dependency-cruiser | `tsconfig` base, lint de segurança e as fronteiras entre camadas e apps |
| [`packages/ci-policy`](./packages/ci-policy) | TypeScript + js-yaml | a política verificável do CI, do gitleaks, da imagem Docker e do fim de linha do SQL |
| [`evals`](./evals) | Vitest | o golden dataset (83 vagas, inclusive com *prompt injection* plantada) e o gate de evals que roda no CI sem rede nem cota |
| [`supabase`](./supabase) | Postgres 17, CLI do Supabase | migrations com RLS forçada, o hook de sessão, a exclusão da própria conta e o histórico com retenção |

**Infraestrutura (planos gratuitos):** API no **Google Cloud Run** · portal na **Vercel** · **Supabase** (Postgres, PostgREST e Auth) · **Upstash Redis** (limites, cota, cache) · IA pelo **Groq** com fallback na **Cloudflare Workers AI** e, por fim, a análise determinística · CI no **GitHub Actions**.

<details>
<summary><b>As camadas da API e as fronteiras do monorepo</b></summary>

<br/>

```mermaid
flowchart TB
    subgraph apps
        EXT["extension"]
        WEB["web-portal"]
        API["api"]
    end
    CT["contracts"]
    CF["config"]
    EXT --> CT
    WEB --> CT
    API --> CT
    EXT -. "proibido (dependency-cruiser)" .-x API
    WEB -. "proibido" .-x API
```

| Camada da API | Regra | Exemplos |
|---|---|---|
| `domain` | código **puro**: sem rede, relógio, aleatoriedade, framework nem LLM | normalizador, pré-filtro, roteador, fusão de fatos, motor de nota, compositor do relatório |
| `application` | casos de uso e **portas** (interfaces) | `AnalyzeJob`, roteador de LLM com *circuit breaker*, guarda de saída, cache de fatos |
| `infrastructure` | adaptadores das portas, sem SDKs opacos | clientes REST próprios do Upstash, PostgREST e GoTrue; Groq e Workers AI; AES-256-GCM |
| `presentation` | Fastify: borda, rotas, SSE e log de lista fechada | `/v1/analyze`, `/v1/criteria`, `/v1/auth/*`, `/v1/account/*`, `/health` |
| `composition` | monta tudo a partir do ambiente, falhando no boot | `compose-app.ts`, `production-app.ts` |

O catálogo arquivo por arquivo (258 arquivos de código e migrations) está em [`docs/guia/03-mapa-completo-de-arquivos.md`](./docs/guia/03-mapa-completo-de-arquivos.md).

</details>

---

## ✅ Qualidade e confiabilidade

| Métrica | Hoje |
|---|---|
| Testes automatizados | **10.255** (API 4.991 · extensão 2.689 · portal 939 · contratos 932 · ci-policy 563 · evals 111 · sonda 30) |
| Cobertura | **100%** nas 4 métricas (linhas, ramos, funções e instruções) em todo pacote com limiar |
| Banco de verdade | 272 testes contra a pilha local do Supabase (RLS, privilégios, hook de sessão, exportação, a troca condicional da recifragem e a identificação da vaga no histórico) |
| Navegador real | E2E da extensão construída e do portal no Edge, em 3 rodadas, com o login falso que segue a regra real do Supabase Auth; os da extensão (a CSP, a ociosidade, a captura, o painel, o popup e o aviso de vaga) rodam também no CI, no Edge da imagem do runner |
| Testes de mutação | cada tarefa crítica ganha mutantes dirigidos; só fecha com **0 sobreviventes** não equivalentes |
| Gate de evals | o funil inteiro de produção nos 83 casos × 8 perfis × 2 modos, com a IA servida por cassetes gravados (sem segredo, rede ou cota) e a nota de cada par presa numa linha de base |
| CI | **6 checks obrigatórios** no `master`: `secrets` (gitleaks no histórico), `quality` (lint, tipos, fronteiras), `test`, `db` (Supabase local), `image` (a imagem da API varrida) e `e2e-csp` (a CSP da extensão no Edge, com a versão mínima conferida, e desde a sessão 56 a prova de que o painel parado não cai); e o `deploy`, só no push ao `master`, depois dos 6 e atrás da aprovação humana. O CI do PR é o portão oficial do monorepo inteiro: a estação local roda só os pacotes mexidos |

<details>
<summary><b>Status do roadmap (MVP e Fase 2)</b></summary>

<br/>

*Conferido em 2026-12-22. O próximo passo vive no [`next-step.md`](./next-step.md).*

| Área | Estado |
|---|---|
| Funil da API (domínio, borda, cache, cadeia de LLM, nota e relatório por SSE) | ✅ concluído |
| Extensão: captura, extratores por plataforma, painel lateral, login e avaliação | ✅ no código, com E2E no Edge |
| Portal: login, critérios, histórico, exportar e excluir a conta, `/privacidade` | ✅ no ar na Vercel; a política completa (operadores, transferência internacional, Uso Limitado) no código desde 2026-12-08 |
| Polimento visual e de usabilidade do MVP (portal e painel lateral) | ✅ no código (sessão 53): um design system com Tailwind 4 (tema claro, fonte do sistema, foco visível), a página inicial com os 3 passos e a privacidade, a navegação da conta, os critérios em blocos com dicas, o histórico com a nota e a faixa do veredito em cores, e zonas de perigo nas ações que apagam; o painel da extensão com as mesmas cores, a barra da nota e os avisos de instrução escondida em destaque. Zero JavaScript próprio no portal e nenhum estilo em linha (a CSP com nonce intacta); falta a validação visual no navegador real |
| Painel lateral que não cai parado e os ajustes da 1ª validação visual | ✅ no código (sessão 55; [ADR-025](./docs/arquitetura/ADRs/ADR-025-side-panel-ui.md) §6.8 e [ADR-028](./docs/arquitetura/ADRs/ADR-028-portal-criteria.md)): o navegador desligava o Service Worker depois de 30 s parado e o painel caía (provado no Edge com um teste que não mantém o Service Worker acordado); agora ele fica vivo enquanto o painel estiver aberto, sem rede e sem permissão nova, e o painel religa sozinho até 3 vezes seguidas. No portal, a importância dos critérios diz o efeito na nota, ligar um critério opcional já o faz contar, e o histórico recolhe os botões de uma vaga já avaliada num "Alterar avaliação". Na sessão 56, pela 2ª rodada da validação visual, a queda que ainda acontece não aparece mais na tela: o painel religa em silêncio, um "Analisar" clicado nesse meio-tempo espera a conexão nova, e o aviso só vem se a extensão ficar fora do ar de verdade ([ADR-025](./docs/arquitetura/ADRs/ADR-025-side-panel-ui.md) §6.9) |
| Cargo, empresa, link e detalhe da nota no histórico | ✅ no ar ([ADR-037](./docs/arquitetura/ADRs/ADR-037-history-score-detail-and-job-identity.md)), só para quem dá um segundo aceite |
| Popup compacto no ícone, com o painel lateral a um clique | ✅ no código ([ADR-025](./docs/arquitetura/ADRs/ADR-025-side-panel-ui.md) §6.10), sem permissão nova |
| Aviso automático de vaga aberta, sem gastar cota | ✅ no código ([ADR-039](./docs/arquitetura/ADRs/ADR-039-automatic-job-detection.md)): opcional, por site, só pelo endereço da aba |
| Histórico com filtros, resumo, planilha e comparação de duas vagas; critérios com modelos prontos e em arquivo | ✅ no código ([ADR-040](./docs/arquitetura/ADRs/ADR-040-history-search-summary-and-csv.md) e [ADR-028](./docs/arquitetura/ADRs/ADR-028-portal-criteria.md)), sem migration nova |
| API hospedada no Cloud Run, banco e histórico com consentimento | ✅ no ar; a 1ª análise real com critérios configurados feita em 2026-12-18 |
| Gate de evals no CI com cassetes do Groq e da Workers AI | ✅ no job `test` |
| Invalidação do cache por "discordo" recorrente e limites no resumo de telemetria | ✅ no código |
| Cadeia de suprimentos: Renovate com 3 dias de atraso e política verificável | ✅ no código ([ADR-019](./docs/arquitetura/ADRs/ADR-019-ci-github-actions.md), emenda da sessão 49); o app instalado só neste repositório, ainda sem a 1ª execução (nenhuma issue nem PR dele; nada mergeado sozinho); enquanto isso, a triagem manual (sessão 53) não achou vulnerabilidade alcançável em produção, e na sessão 55 o `cross-spawn` (os avisos críticos, só no Windows e só nas ferramentas de lint), o React e um plugin da API subiram depois da quarentena de 2 semanas; na sessão 56, o Fastify subiu para a versão que corrige um aviso alcançável, e os 8 avisos novos do Next.js foram triados como fora de alcance no portal ([ADR-001](./docs/arquitetura/ADRs/ADR-001-hybrid-engine-and-monorepo.md) §10.2) |
| E2E da CSP da extensão no CI | ✅ obrigatório ([ADR-019](./docs/arquitetura/ADRs/ADR-019-ci-github-actions.md), emendas da sessão 50): o job `e2e-csp` com o Edge da imagem do runner, sem download, e a versão mínima conferida antes; o 1º run caiu antes do navegador (faltava gerar os tipos do WXT) e foi corrigido; os PRs #46, #47 e #48 foram verdes (Edge 158, 10 de 10), e ele é **obrigatório** desde a sessão 53, no ruleset e no portão do `deploy`; desde a sessão 56, o mesmo passo roda também a ociosidade do painel (12 testes) |
| Câmbio do dia para salários em dólar, euro ou peso | ❌ não implementado por decisão ([ADR-036](./docs/arquitetura/ADRs/ADR-036-live-fx-rates.md), rejeitado na sessão 52): a conversão segue pela tabela fixa da política de nota, sem dependência externa nova. A sensibilidade foi medida antes de decidir a tabela: nos 83 casos do dataset, com o critério em reais, um erro de 20% na taxa muda a faixa de 2 de 1.328 combinações (0,15%), mas nessa vaga a nota salta até 50 pontos; a tabela tem revisão trimestral com gatilho de 15% (a próxima em 2027-03), por decisão humana |
| Rotação da chave da pretensão salarial sem chave mestra | ✅ no código ([ADR-018](./docs/arquitetura/ADRs/ADR-018-postgres-schema-rls-and-criteria.md), emenda da sessão 49): a recifragem preguiçosa na leitura do próprio dono |
| Correção das omissões da Workers AI | ✅ encerrada no `p3` (sessão 50; [ADR-035](./docs/arquitetura/ADRs/ADR-035-workers-ai-json-object.md) **rejeitado**, §11), depois de medida e **reprovada pelo critério escrito antes**: a combinação (o `json_object` com o schema no prompt e o título depois da stack) zerou as omissões nas 10 vagas do diagnóstico e também nas 7 de injection, mas, nas 83 vagas do gate, teve 6 recusas da guarda e errou mais a senioridade e os anos de experiência ([ADR-035](./docs/arquitetura/ADRs/ADR-035-workers-ai-json-object.md) §10). A produção segue no prompt `p3`, com a fusão com as regras cobrindo as omissões; o modo de variantes com rede saiu do código |
| Publicação nas lojas (Chrome Web Store e Edge Add-ons) | 🟡 pacote reprodutível pronto; o rascunho e a troca de ID esperam o passo humano |
| Fase 2, o beta público (privacidade revisada, lojas, cobrança, custo por análise) | 🟡 aberta ([ADR-034](./docs/arquitetura/ADRs/ADR-034-phase2-opening.md) e o *threat model* v3 aceitos): B0a (privacidade e listagem da loja) ✅ no código, com o ZDR do Groq e o treino do Vercel desligado; B3 (deploy sem chave) ✅ no código; B4 (custo e falha) ✅ no código, com o orçamento do Cloud Billing ligado e os alertas de log esperando o próximo deploy; B2 (lojas) espera o rascunho; B1 (cobrança) e o Supabase pago parados: o projeto segue em **modo portfólio**, com custo zero |
| Deploy sem chave guardada (Secret Manager e Workload Identity Federation) | ✅ no ar ([ADR-033](./docs/arquitetura/ADRs/ADR-033-secret-manager-and-wif.md) §9 a §11): o 1º deploy da API pelo próprio CI saiu verde em 2026-12-16, com a aprovação humana no Environment `production`; desde a sessão 54, o envio da imagem faz o login no registro com um token de 10 minutos, para um erro de permissão falhar com a causa em vez de virar acesso anônimo; o deploy do PR #50 (2026-12-21) foi o 1º com esse login e passou na 1ª tentativa |
| Busca automática, carta e currículo (Fase 2, depois do beta) e Firefox (Fase 3) | 🧊 ([roadmap](./docs/arquitetura/roadmap-fase2-expansao.md)) |

</details>

---

## 💻 Como rodar localmente

Pré-requisitos: Node `^24.22.1 || >=26.12.1 <27` e pnpm 11 (ou `corepack enable`).

```bash
pnpm install --frozen-lockfile

# o portão completo, em série e sem cache (o mesmo do CI)
pnpm turbo run build lint typecheck test --concurrency=1 --force
pnpm lint:deps
```

<details>
<summary><b>Outros comandos (banco, navegador, extensão e portal)</b></summary>

<br/>

| Objetivo | Comando |
|---|---|
| Testes de um pacote | `pnpm --filter @trampo/api test` (ou `@trampo/extension`, `@trampo/web-portal`, `@trampo/contracts`, `@trampo/ci-policy`, `@trampo/evals`) |
| Banco de verdade (exige Docker) | `npx supabase@2.120.0 start` e depois `pnpm --filter @trampo/api test:db` |
| Extrator num navegador real (Edge ou Chrome) | `pnpm --filter @trampo/extension test:browser` |
| E2E da extensão construída, no Edge | `pnpm --filter @trampo/extension test:e2e` |
| Build da extensão e o pacote de loja | `pnpm --filter @trampo/extension build` e `build:loja` |
| Portal em desenvolvimento | `pnpm --filter @trampo/web-portal dev` |

> ⚠️ **Subir a API localmente gasta cota real do LLM**, porque a cadeia é a de produção. Os testes **não** chamam provedores nem o Supabase real: usam falsos em sockets reais e a pilha local do Supabase.
>
> 🔐 Cada app tem um `.env.example` só com os **nomes** das variáveis; os valores ficam no `.env` local, que nunca é versionado.

</details>

---

## 📚 Aprofundamento

- 🗺️ **Comece pelo guia:** [`docs/guia/00-indice-e-visao-geral.md`](./docs/guia/00-indice-e-visao-geral.md): a visão geral, a jornada dos dados, a infraestrutura e a segurança explicadas sem jargão, o mapa de arquivos e a operação da esteira.
- 🏛️ **Arquitetura:** [`docs/arquitetura/`](./docs/arquitetura/): 34 ADRs (as decisões e as suas emendas), o *threat model*, os contratos Zod e o roadmap da Fase 2.
- 🔐 **Segurança:** [`SECURITY.md`](./SECURITY.md): a política de divulgação de vulnerabilidades.
- 🤝 **Como o projeto é construído:** por uma equipe multiagente com 6 personas (`[ORCHESTRATOR]`, `[ARCHITECT]`, `[APPSEC]` com poder de veto, `[DEV]`, `[QA_EVALS]` e `[SCRIBE]`), em sessões de 5 fases com toda ação humana registrada numa fila HITL. As regras estão em [`AGENTS.md`](./AGENTS.md); o estado operacional fica num cofre privado, e a pasta `docs/` é o espelho público e sanitizado dele.
