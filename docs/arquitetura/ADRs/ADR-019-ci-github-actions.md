---
tipo: adr
id: ADR-019
titulo: "CI no GitHub Actions: portão do monorepo, varredura de segredos, política verificável do workflow e job do banco (SR-15)"
status: aceito
aprovacao: "Decisão técnica interna ([ARCHITECT] + [APPSEC]) dentro do ADR-001 §10, do threat-model (T26, T27; SR-03, SR-13, SR-14) e do ADR-018 (emenda ao D1). Push autorizado pelo humano em 2026-10-22 (PR #4 mergeado). Configurar a proteção do branch e as permissões de Actions no GitHub é ação humana (HITL-025, aberto ao fim da parte 1)."
data: 2026-10-22
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)", "[SCRIBE]"]
escopo: "F1-OPS-01 (.github/workflows, .gitleaks.toml, packages/ci-policy; parte 2: supabase/, apps/api test:db)"
substitui: null
relacionados: ["[ADR-001-hybrid-engine-and-monorepo](ADR-001-hybrid-engine-and-monorepo.md)", "[ADR-018-postgres-schema-rls-and-criteria](ADR-018-postgres-schema-rls-and-criteria.md)", "[threat-model](../threat-model.md)", "*supabase-local*", "*BACKLOG §F1-OPS-01*", "*BACKLOG §QA-01*"]
---

# ADR-019: CI no GitHub Actions

## 1. Contexto

O monorepo não tem CI. O portão (build, lint, typecheck, testes com cobertura de 100%, depcruise) roda só na estação, em série. Três itens esperam o CI:
- **SR-14** (varredura de segredos) e a mitigação 5 do **T26** (`--frozen-lockfile` no CI);
- **QA-01:** o SR-09 (200 ms de relógio de parede) oscila quando o `api:test` disputa CPU com o `next build`. O humano decidiu não afrouxar o orçamento e isolar no CI (2026-10-21);
- **F1-DB-01 parte 3** (emenda ao ADR-018 D1): migrations e teste de RLS do SR-15 só no *runner*, porque a estação não comporta o Supabase local (HITL-022).

O repositório `PatrickSouzaL/trampo.app` é **privado** (cota de minutos do plano gratuito) e o PR #4 foi mergeado em 2026-10-22, o que autoriza o push.

O workflow é código que roda com acesso ao repositório. Ele precisa da mesma disciplina do resto: versão fixa, privilégio mínimo e um teste que derrube regressão.

## 2. Decisões

### D1. Partição (AGENTS §4.1)
| Parte | Entrega | Verificação |
|---|---|---|
| **1** | `ci.yml` com os jobs `secrets`, `quality` e `test`; `.gitleaks.toml`; pacote `@trampo/ci-policy` com a política do workflow testada | local: política, gitleaks e portão; no GitHub: primeira execução depois do push (HITL-025) |
| **2** | Job `db`: `supabase init`, migrations do ADR-018 D2 e D3, projeto Vitest `test:db` com o SR-15 completo | só no *runner* (HITL-022); verde abre o HITL-023 |
| **3** | Renovate com atraso (actions por SHA, `minimumReleaseAge`), job do e2e da CSP (SR-02) e gate de evals (depende do F1-EVL-01) | no GitHub |

### D2. Gatilhos e permissões
- `on`: `push` no `master` e `pull_request` para o `master`. Mais nada. **Proibidos:** `pull_request_target`, `workflow_run`, `issue_comment` e qualquer gatilho que rode código de PR com permissão de escrita.
- `permissions: { contents: read }` no topo. Job nenhum pede escrita.
- **Nenhum segredo no CI.** Nem `secrets.*`, nem `GITHUB_TOKEN` explícito. O job `db` usa só as chaves de demonstração que o Supabase local gera no próprio *runner*.
- `concurrency` por workflow e ref, cancelando a execução anterior do mesmo PR.

### D3. Cadeia de suprimentos das actions (T26)
- Toda `uses:` é `dono/repo@<SHA de 40 hex>` com a tag no comentário. Tag móvel, branch, `docker://` e action local são proibidos.
- **Lista fechada de actions:** `actions/checkout` v7.0.1, `actions/setup-node` v7.1.0, `pnpm/action-setup` v6.1.0 e, na parte 2, `supabase/setup-cli`. Action nova exige mudar a política (revisão do `[APPSEC]`).
- Versão escolhida com pelo menos 7 dias de publicação (a da `setup-node` tem 14).
- `actions/checkout` sempre com `persist-credentials: false`: o token não fica no `.git/config` para os passos seguintes.
- **Sem cache** na parte 1: nem `cache` do `setup-node`, nem do `pnpm/action-setup`, e `package-manager-cache: false`. Cache compartilhado entre execuções é vetor de envenenamento. O custo (instalação a frio) é aceito; revisar com números no S-5.
- `pnpm install --frozen-lockfile`. As políticas do `pnpm-workspace.yaml` (`strictDepBuilds`, `minimumReleaseAge`, `trustPolicy`, `blockExoticSubdeps`) valem no *runner* do mesmo jeito.
- Proibidos nos `run:`: `npx`, `pnpm dlx`, `pnpx` e `curl`/`wget` com pipe para shell. Download só com `sha256sum --check` no mesmo passo.

### D4. Injeção de script
- Nenhum `run:` contém `${{ }}`. Valor de contexto entra por `env:` e é lido como variável de shell. Isso fecha a injeção por título de PR ou nome de branch.

### D5. Jobs da parte 1
- **Runner fixo** `ubuntu-24.04` (nunca `*-latest` nem `self-hosted`), `timeout-minutes` em todo job (teto de 30), **Node 24**, o piso do `engines` e a linha LTS. A estação roda 26; o CI prova o piso.
- **`secrets`:** checkout com histórico completo e **gitleaks 8.30.1** baixado do release oficial, com o sha256 do `linux_x64` fixado no workflow e conferido antes de extrair. É o binário, não a `gitleaks-action` (que pede token e licença em organizações). Varre **todo o histórico** com `--redact`. Sem Node.
- **`quality`:** install, `turbo run build lint typecheck` e `pnpm lint:deps` (SR-03 e SR-13).
- **`test`:** install e `turbo run test --concurrency=1` num job **próprio**. Cada job é uma VM nova: o SR-09 não disputa CPU com o `next build` do `quality` (QA-01). As cotas de 100% de cada pacote valem como estão. Inclui o teste do manifesto da extensão (SR-02 estático) e o da política do workflow.
- Telemetria do Turborepo desligada (`TURBO_TELEMETRY_DISABLED`, `DO_NOT_TRACK`).

### D6. Falsos positivos do gitleaks
A varredura local (2026-10-22, gitleaks 8.30.1 com o binário conferido) achou **9 ocorrências, todas *fixtures* falsas** dos testes da API: tokens JWS montados à mão (`{"sub":"a"}`, assinatura `c2lnbmF0dXJh`), a chave *secret* fictícia `sb_secret_AbC123-teste_xyz` e o prefixo legado `eyJhbGciOiJIUzI1NiJ9`.
- `.gitleaks.toml` estende a configuração padrão e libera **cada valor exato** por regex ancorada (`regexTarget = "match"`). **Não** libera caminho: um segredo real colado num arquivo de teste continua sendo pego.
- *Fixture* nova que dispare o gitleaks entra na lista com revisão do `[APPSEC]`, ou passa a ser montada em tempo de execução.
- **Emenda (2026-11-09, incidente do PR #18):**
  - o job `secrets` falhou com `leaks found: 1`. A regra padrão `generic-api-key` pegou, no commit `cd141d2` (F1-EXT-05a 05a-4), o canário `Q0FOQVJJTy1uYW8tZS1jaGF2ZQ==` do `apps/extension/test/manifest.test.ts`, base64 de `CANARIO-nao-e-chave`. Ele prova que o build recusa uma `TRAMPO_EXTENSION_KEY` fora da forma sem ecoar o valor. Falso positivo;
  - o gitleaks varre o *patch* de cada commit. Montar o valor em tempo de execução num commit novo não tira o achado do commit já publicado, e reescrever o histórico do PR exigiria *force push*. Por isso, as duas saídas do D6 foram aplicadas juntas (`56c6612`): o valor exato e ancorado entrou na lista (`[APPSEC]`: falso, ancorado, sem caminho) e o teste passou a montá-lo com `Buffer.from(...)`;
  - prova: gitleaks 8.30.1 local (binário do Windows conferido pelo `checksums.txt` do release, cujo hash do `linux_x64` é o mesmo fixado no workflow) com 0 achados nos 167 commits. Prova negativa num diretório descartável: um valor com 1 caractere diferente continua pego, e o valor exato sem a liberação também. `@trampo/ci-policy` 258/258 e extensão 1.255/1.255, os dois com 100%;
  - resultado: `secrets`, `quality`, `test` e `db` verdes no run `42624571844` (head `56c6612`);
  - lição: o CI só roda em PR para o `master`, então um achado num commit do branch só aparece no PR. Quem escrever *fixture* com cara de chave (base64 longo ao lado de `KEY`, `TOKEN` ou `SECRET`) monta o valor em tempo de execução desde o primeiro commit, ou roda o gitleaks local antes do push.

### D7. Política do workflow como teste (`@trampo/ci-policy`)
As regras D2 a D5 viram uma função pura, `auditWorkflow(documento)`, que devolve a lista de violações. Um teste carrega **todo** arquivo de `.github/workflows/` e exige zero violação. O teste roda no `pnpm test`, então o próprio CI derruba um workflow que afrouxe a política.
- Parser: `js-yaml` 4.3.2, que já está no lockfile (transitiva do ESLint), com o `CORE_SCHEMA`. Vira devDependency pelo `catalog:`; nenhum pacote novo é baixado. Os tipos são uma declaração local mínima, sem `@types/js-yaml`.
- Cobertura de 100% e mutação, como no código de produção.

### D8. Parte 2 (job `db`), fixado agora para a auditoria
- `supabase/setup-cli` por SHA, com a versão do CLI fixa.
- `supabase start` só com o necessário (Postgres, GoTrue e PostgREST); os demais serviços ficam de fora com `-x`.
- **Nunca** `supabase link`, `db push` nem `SUPABASE_ACCESS_TOKEN`. O teste recusa URL que não seja `127.0.0.1` ou `localhost`.
- As chaves vêm do `supabase status` no próprio *runner*. São as de demonstração do CLI, públicas e sem valor fora dele.
- `test:db` num projeto Vitest separado, fora do `pnpm test` (ADR-018 D7).

## 3. Auditoria `[APPSEC]`
**Sem veto.** Critérios de aceite da parte 1:

1. **Política verificada por teste**, não por revisão: SHA de 40 hex, lista fechada de actions, `persist-credentials: false`, permissões só de leitura, gatilhos fechados, nenhum `secrets.*`, nenhum `${{ }}` em `run:`, runner fixo, prazo em todo job, sem cache, `--frozen-lockfile` e download só com sha256. Cada regra com teste negativo.
2. **O workflow real passa na política** dentro do `pnpm test`.
3. **gitleaks sem achados** no histórico inteiro, com a lista de liberação só de valores exatos e falsos.
4. **Nenhum segredo** no workflow, no cofre ou no git.
5. **SR-09 isolado** num job próprio, sem mudar o orçamento.

**Riscos residuais aceitos:**
- **Action fixada por SHA ainda pode ter código malicioso naquele commit.** A lista fechada, as versões com pelo menos 7 dias e a revisão manual de cada troca (até o Renovate da parte 3) reduzem a janela.
- **Sem proteção de branch, o CI é só informativo.** Exigir os checks no `master` é configuração do repositório, que a equipe não alcança: HITL-025.
- **O gitleaks olha só o que foi commitado.** Segredo em `.env` local continua protegido só pelo `.gitignore` (T27).
- **Node 24 no CI e 26 na estação:** uma diferença de runtime aparece no CI, que é onde deve aparecer.

### 3.1 Parte 1 entregue (2026-10-22, commit `b48a6cc`, local)
Código:
- `.github/workflows/ci.yml`: jobs `secrets`, `quality` e `test` (D5);
- `.gitleaks.toml`: padrão estendido e 8 valores exatos liberados (D6);
- `packages/ci-policy`: `auditWorkflow`, `WORKFLOW_POLICY` e `parseWorkflow`, com a declaração local do `js-yaml`;
- `pnpm-workspace.yaml`: `js-yaml: 4.3.2` no `catalog:`. O lockfile ganhou só o importador e a entrada do catálogo (`pnpm install --offline`, nenhum download).

Refinamentos do desenho, sem mudar decisão:
- **Instalação fora do pnpm é proibida por inteiro** (`npm`, `yarn`, `pnpm add`), não só a sem lockfile. O `run_install` do `pnpm/action-setup` também.
- **O pipe para shell conta só na linha do `curl`/`wget`.** Download para arquivo, conferido por `sha256sum --check` no mesmo passo, é o único caminho aceito.
- **`with` que não é objeto vale como vazio**, então cai na regra (credencial ou cache) em vez de passar.
- **Segredo procurado em toda string do documento** (`env`, `with`, gatilhos, listas), não só no `run`.

Verificação:
- **Política:** 134 testes, 100% de cobertura (108/108 ramos). Cada regra tem caso negativo, e o `ci.yml` real passa com zero violação.
- **Mutação**, um mutante por vez, com o script em arquivo no scratchpad e o sha256 do original conferido depois de cada um: **74 mutantes, 72 mortos e 2 equivalentes**. Os sobreviventes R18 (`\b` antes do `sha256sum`) e U9 (`with` que não é objeto) viraram 2 testes. Os equivalentes:
  - B3 (`typeof runner !== "string"`): o `includes` já recusa o que não é string. Fica como *type guard*;
  - B7 (`typeof timeout === "number"`): o `Number.isInteger` já recusa. Fica como *type guard*.
- **gitleaks 8.30.1 local** (binário conferido pelo sha256 do release): o histórico inteiro, inclusive o commit `b48a6cc`, sai **sem achados**. Prova negativa num repositório descartável: com a fixture liberada e duas chaves novas no mesmo arquivo de teste, as duas novas são pegas.
- **Portão:** turbo 21/21 em série (`build lint typecheck test`) e depcruise sem violações (362 módulos).
- **Não verificado nesta janela:** a execução no GitHub. Ela depende do push (HITL-025).

**Auditoria `[APPSEC]` do código: sem veto.**

| Critério | Situação |
|---|---|
| 1 (política por teste) | **cumprido:** as 16 regras com caso negativo e mutação |
| 2 (workflow real na política) | **cumprido:** `repo-workflows.test.ts` no `pnpm test` |
| 3 (gitleaks sem achados) | **cumprido localmente:** zero no histórico, liberação só por valor exato. No CI, depois do push |
| 4 (nenhum segredo) | **cumprido:** o workflow não lê `secrets.*` nem `github.token`. O `.env` não foi lido: a varredura de diretório, que não vai para o CI, foi rodada uma vez com `--redact` e só listou arquivos ignorados pelo git, sem valor |
| 5 (SR-09 isolado) | **cumprido no desenho:** o job `test` é uma VM só dele. Confirmação na primeira execução (fecha o QA-01) |

Risco residual novo, aceito: **o `pnpm/action-setup` instala o pnpm do registry npm** pela versão do `packageManager`. A action está fixada por SHA, mas o pnpm baixado é conferido só pela integridade do registry. O `minimumReleaseAge` não se aplica a ele. A versão é fixa (11.4.0), então não há atualização silenciosa.

### 3.2 Parte 2 entregue (2026-10-22, local; a execução no GitHub é o HITL-026)
**HITL-025 fechado** (humano, 2026-10-22): os jobs `secrets`, `quality` e `test` ficaram verdes no GitHub Actions; as actions estão restritas e o `GITHUB_TOKEN` é só leitura; proteção do `master` pela **opção B** (GitHub Pro, PR e *status checks* obrigatórios). O **QA-01 fechou** com o job `test` verde.

Código:
- `supabase/`: `config.toml` gerado pelo `supabase init` da CLI 2.120.0 (binário do release, conferido pelo `checksums.txt`, no scratchpad), com Studio, Realtime, Storage, SMTP local, Edge Runtime, Analytics e o *seed* desligados; a migration `20261022230000_criterios_analises_feedback.sql` (ADR-018 D2 e D3, ver o ADR-018 §3.3);
- `ci.yml`: job `db` (D8). `supabase/setup-cli` **v2.1.2** por SHA (`afb1b151…`), com `version: "2.120.0"`. O passo seguinte confere por sha256 os dois binários extraídos (`supabase` e `supabase-go`) antes de qualquer comando nosso, desliga a telemetria da CLI e só então sobe a pilha com `-x` (fica só Postgres, GoTrue, PostgREST e Kong). Do `supabase status -o env` saem só `API_URL`, `DB_URL` e `PUBLISHABLE_KEY`;
- `apps/api`: `test:db` (`vitest.db.config.ts`, fora do `pnpm test`), com o guarda `test/db/support/local-stack-env.ts`, o acesso `local-stack.ts` (fetch com `redirect: "error"` e `psql` com ambiente limpo) e as consultas de catálogo `catalog-sql.ts`;
- `@trampo/ci-policy`: `supabase/setup-cli` na lista fechada e duas regras novas, cada uma com caso negativo:
  - **`versao_nao_fixa`:** o `setup-cli` exige `version` semver exata (sem `latest`, `beta`, `v`, intervalo ou pré-release), e o `github-token` conta como `segredo`;
  - **`supabase_remoto`:** em `run`, só os subcomandos `start`, `status`, `stop`, `telemetry` e `--version` (lista positiva: `link`, `db push`, `login`, `projects`, `secrets` e qualquer comando novo ficam de fora). Em todo o documento, **inclusive nas chaves de objeto**, nenhuma marca do projeto real: `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `--db-url`, `--linked`, `--project-ref` e `*.supabase.co|com|in`.

Refinamentos do desenho, sem mudar decisão:
- **`setup-cli` v2.1.2, não a v3.0.1:** as duas baixam dependências com o `bun install --frozen-lockfile` e não conferem o binário da CLI. A v3 instala a CLI pelo npm, com o `postinstall` do pacote `supabase`; a v2.1.2 baixa o tarball direto do release. A v2.1.2 tem menos peças, e o sha256 dos binários fixado no workflow fecha a lacuna do lado de cá. As duas têm mais de 7 dias (29 e 28).
- **CLI 2.120.0 (16 dias), não a 2.121.0 (8 dias):** a mesma folga da `setup-node`.
- **O guarda aceita só `127.0.0.1`** (ordem do humano de 2026-10-22, mais estrita que o D8, que admitia `localhost`). É uma lista positiva por regex ancorada, sem parser de URL: o libpq lê a URI do banco por conta própria (multi-host, `?host=`, `?hostaddr=`). O guarda também recusa a presença de `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_ID` e `SUPABASE_PROJECT_REF`, mesmo vazias, e qualquer chave que não seja publishable.
- **Nenhuma chave *secret* nem `service_role` no teste:** usuários pelo `/auth/v1/signup` (o local não confirma e-mail) com a publishable; o *cascade* sai por SQL (`delete from auth.users`) como `postgres` no banco local. O `psql` roda com ambiente limpo (só o `PATH`): nenhuma `PGHOST`, `PGHOSTADDR` ou `PGSERVICE` do runner redireciona a conexão.
- **O teste exercita o adapter real da API** (`createPostgrestUserClient` + `createSupabaseCriteriaRepository` + `SalaryCipher` com chave gerada no teste) contra o PostgREST de verdade: A lê e abre a pretensão; B, com o `userId` de A, recebe `found: false`. É a prova de que a RLS sozinha segura, mesmo se a primeira barreira errasse o dono.

Verificação local (a estação não tem Docker; o runner é a prova definitiva):
- **Simulação do runner, fora do repositório** (scratchpad): PGlite 0.5.8 (Postgres 18 em WASM, sem dependências, instalado com `--ignore-scripts`, 57 dias de publicação) com um esboço do Supabase: schema `auth`, `auth.uid()` igual ao do Supabase, `anon`, `authenticated` e `service_role` (com `BYPASSRLS`), e o *default privilege* que dá tudo a eles em tabela nova. A migration roda como um dono que não é superusuário.
  - **88 cenários SQL do SR-15** (como o PostgREST os executa: `SET ROLE` e o claim do `sub`), com as mesmas consultas de catálogo do repositório: 88/88.
  - **O próprio `rls.db.test.ts`**, por um emulador mínimo de Auth e PostgREST em `127.0.0.1` sobre o mesmo PGlite e um `psql` de mentira (compilado com o `csc` do .NET, que repassa o SQL ao emulador): **47/47**, com 100% de cobertura no `local-stack.ts` e no `catalog-sql.ts`. Ele também provou o ambiente limpo do `psql`: a variável do emulador não chegou ao processo filho.
  - Sem o ambiente, e com uma URL `*.supabase.co`, o `pnpm test:db` falha no guarda antes de qualquer conexão.
- **Mutação**, um mutante por vez, script em arquivo no scratchpad, original conferido por sha256 depois de cada um:
  - **migration, pela simulação SQL e de novo pela suíte do CI no emulador:** 65 mutantes, **63 mortos e 2 equivalentes**. O `revoke` de `PUBLIC` é equivalente porque o Supabase não dá grant padrão de tabela a `PUBLIC`; fica como defesa. O teto de 1.024 caracteres também é equivalente: o regex do envelope já limita a 402. Fica por espelhar o ADR-018 D2;
  - **`@trampo/ci-policy`:** 32 mutantes, 31 mortos e 1 equivalente (`typeof version`, um *type guard*: o regex já recusa número). Três sobreviventes da 1ª rodada viraram testes: marca em chave do `env` de um passo, subdomínio `.supabase.company` e palavra que só contém `supabase`;
  - **guarda do `test:db`:** 35 mutantes, 35 mortos. Três sobreviventes da 1ª rodada viraram testes: texto antes da URL do banco, texto antes da chave e o ponto do IP como curinga.
- **Testes:** `@trampo/ci-policy` com 175 (100%, 124/124 ramos); API com 2.162 (54 novos do guarda; 100%, 1.795/1.795 ramos).
- **Portão:** turbo 21/21 em série e depcruise sem violações (368 módulos).
- **gitleaks 8.30.1** (Windows, conferido pelo `checksums.txt`): histórico sem achados, e os 17 arquivos novos e alterados também. As *fixtures* novas são montadas em tempo de execução, então o `.gitleaks.toml` não mudou.
- **Não verificado nesta janela:** o job `db` no GitHub (HITL-026).

**Auditoria `[APPSEC]` do código e do YAML: sem veto.**

| Critério | Situação |
|---|---|
| `setup-cli` na lista fechada, por SHA e com a CLI fixa | **cumprido:** a regra `versao_nao_fixa` e o teste do workflow real |
| Nunca `link`, `db push`, token nem o projeto real | **cumprido:** lista positiva de subcomandos e marca do projeto real proibida em valor e em chave. O guarda recusa URL fora de `127.0.0.1` e as variáveis de credencial |
| Nenhuma credencial vaza | **cumprido:** o job não lê `secrets.*`; do `status` saem só 3 variáveis, nenhuma secret. O `.env` não foi lido. O gitleaks está limpo |
| D2 (gatilhos, permissões e nenhum segredo) e D4 (nenhum `${{ }}` em `run`) | **mantidos:** o job novo passa na política inteira |

**Riscos residuais novos, aceitos:**
- **A `setup-cli` roda `supabase --version` antes da nossa conferência**, ou seja, um binário ainda não conferido executa uma vez dentro da action. O job não tem segredo, o token é só leitura e a VM é descartável. Um binário trocado é pego no passo seguinte, que derruba o job antes do `start` e do teste.
- **A action instala o Bun (`oven-sh/setup-bun`, fixado por SHA dentro dela) e as dependências dela** com o `bun install --frozen-lockfile`, pela integridade do `bun.lock`, sem o `minimumReleaseAge` do nosso pnpm.
- **As imagens Docker do `supabase start`** são fixadas pela versão da CLI (tags), não por *digest*.
- **O emulador local não é o PostgREST.** As diferenças de mapeamento (status HTTP por código do Postgres e o formato do erro) aparecem só no runner. É por isso que a parte 2 fecha só com o job `db` verde.

### 3.3 Parte 2 fechada no GitHub (2026-10-23, HITL-026)
**Job `db` verde** no run `39964371879` (commit `852e852`): o Supabase local subiu no runner, a migration aplicou, e o `test:db` passou com **47/47** contra o Auth e o PostgREST de verdade. A regra do `master` passou a exigir `secrets`, `quality`, `test` e `db`. O PR #6 foi mergeado (`031fcf1`). A equipe conferiu o run e a regra pelo `gh`, só lendo.

Mudanças no caminho (todas de configuração, com a política verde):
- **Hotfix de CVE do Node (`1cc4055`, sessão própria, *SESSION-LOG* de 2026-10-23 e [threat-model](../threat-model.md) §0.2):** `node-version` `24.22.1` nos 3 jobs (antes `"24"`), `.nvmrc` `26.12.1` e `engines.node` `^24.22.1 || >=26.12.1 <27`. O teste do workflow passou a fixar `24.22.1`. Refina o D5: o Node do CI agora é exato, não só a linha.
- **Lista de actions (`35875b3`, `da1a732`, do humano):** o 1º run deu `startup_failure` com a lista mal formatada. A lista correta é separada por vírgula.
- **Build antes do `test:db` (`852e852`, do humano):** o 2º run falhou com `Failed to resolve entry for package "@trampo/contracts"`. O `test:db` roda fora do turbo, então o `^build` não dispara, e o runner não tem o `dist/` dos contratos. A correção foi o passo `pnpm exec turbo run build --filter=@trampo/api^...` entre o `install` e o `test:db`, com teste de ordem no `@trampo/ci-policy`.

**Lição (para as próximas simulações do runner):** a simulação local rodou numa árvore que já tinha os `dist/` compilados. Toda simulação de job novo parte de um *checkout* limpo (`git worktree` ou `git clone` local, sem `dist/` nem `node_modules`), e roda os passos do job na mesma ordem do YAML.

`[APPSEC]`: sem veto. O passo novo só compila pacotes do workspace, com o lockfile congelado, e não lê segredo. Os riscos residuais da §3.2 continuam valendo.

### 3.4 Emenda do 07h: contrato de autenticação no job `db` (F1-API-07, 2026-11-07, `4efd96c`)
O job `db` passa a provar também o BFF de autenticação do [ADR-004-extension-auth](ADR-004-extension-auth.md) (§4.3 e D8 item 5) contra o GoTrue da pilha local. Nada muda nos gatilhos, nas permissões, nas actions nem na lista de subcomandos da CLI.

**Engenharia do teste local:**
- **Chave ES256 do GoTrue, nascida e morta na VM.** Passo novo antes do `supabase start`: `node apps/api/test/db/support/write-signing-key.ts supabase/signing_keys.json`. O script roda direto no Node 24 (só tipo apagável e só módulos `node:`), grava uma lista com uma JWK P-256 privada e `kid` aleatório, com `wx` (nunca sobrescreve) e modo 0600, e recusa outro nome de destino. Nada vai para a saída. O comando `supabase gen signing-key` ficou de fora: as *flags* não foram confirmadas, e ele exigiria abrir a lista positiva de subcomandos.
- **`config.toml` espelhando a produção:** `jwt_expiry = 900` (o `maxTokenAge` do verificador, HITL-004) e `signing_keys_path = "./signing_keys.json"`. A rotação com reuso de 10 s e os limites 150 e 30 já estavam iguais aos do projeto real (P19).
- **Dois grupos no `test:db`** (`vitest.db.config.ts`, `groupOrder`): o grupo `db` (RLS do SR-15, gravação de critérios e o contrato de auth) e, depois, o `db-limite` (a sonda do limite por IP), porque a sonda esvazia o balde do `/token`. A cobertura do `test:db` ganhou o `auth-stack.ts`, sem ramo; a contagem da sonda (`rate-limit-probe.ts`) fecha no `pnpm test`, porque o job percorre só um dos ramos dela.
- **Só a pilha local:** os testes novos passam pelo mesmo `parseLocalStackEnv` (só `127.0.0.1` e a publishable), e o usuário nasce pelo `/signup` com senha. Nenhuma chave *secret* nem `service_role`.

**Gates novos no `@trampo/ci-policy`:**
- a chave nasce antes do `start`, e nenhum outro passo cita o `signing_keys.json`;
- o `config.toml` tem `jwt_expiry = 900`, o `signing_keys_path`, a rotação, o reuso de 10 s e os limites 150 e 30;
- o `.gitignore` barra o `supabase/signing_keys.json` e o `*.pem`;
- **regra própria do gitleaks** (`gitleaks-config.ts` e `gitleaks-config.test.ts`): `trampo-auth-seal-keys` e `trampo-auth-seal-keys-files` ([ADR-004-extension-auth](ADR-004-extension-auth.md) §4.8). O leitor aceita só o subconjunto do TOML que o repositório escreve, recusa allowlist, `entropy` ou qualquer chave desconhecida dentro de uma regra própria, e recusa regex que o RE2 e o V8 leriam diferente (lookaround, referência para trás, flag solta e `(?P<`). A árvore versionada inteira passa pelas duas regras no `pnpm test`.

**Verificação local** (a estação não tem o *daemon* do Docker, e o download do binário do gitleaks foi negado nesta sessão):
- `@trampo/ci-policy` com 258 testes e a API com 3.553, as duas com 100% nas 4 métricas; turbo 21/21 em série na 1ª rodada; depcruise sem violações (480 módulos);
- mutação dirigida, um mutante por vez, com o original conferido por sha256: **57 mutantes, 56 mortos e 1 equivalente** (a flag solta `(?i)`, que o V8 já recusa ao compilar). Quatro sobreviventes da 1ª rodada viraram testes: o valor na linha de baixo do YAML (a regra passou a aceitá-lo, porque é vazamento real), o material de exatamente 32 caracteres, a chave desconhecida com valor string numa regra e a palavra-chave separada da regex;
- o histórico do git, varrido com a regex da regra (`git log -p`, uma linha por vez), não tem atribuição ao `AUTH_REFRESH_SEAL_KEYS` nem `.pem`;
- **só no CI:** o gitleaks com a configuração nova sobre o histórico inteiro (job `secrets`), o contrato e a sonda (job `db`).

**No GitHub (PR #17, 2026-11-07):** no 1º run (`42397764768`, `4efd96c`), o `db` falhou em 1 dos 72 casos, um erro do próprio teste (Fastify mínimo em vez do `buildApp`, 500 no lugar de 401), corrigido em `316da68`. No 2º (`42398183789`), os 4 jobs passaram: `secrets` sem achado com as duas regras novas, `db` com 72/72 e cobertura de 100%, `test` e `quality`. A sonda saiu **inativa** nos dois runs: o GoTrue da CLI 2.120.0 não aplica o limite por IP. O `groupOrder` do `vitest.db.config.ts` não segurou a ordem dos grupos (a sonda rodou primeiro), e a sonda passou a devolver o balde cheio ao terminar, em modo ativo.

**Integração no remoto:** antes do push, o branch tinha recebido o `47db338` (agente Copilot, com coautoria do humano), que libera no `.gitleaks.toml` o UUID `6f0c2a4e-…-9a1b2c3d4e5f`, fixture falsa de mais de 20 testes da API. Valor exato, ancorado e falso: o `[APPSEC]` aceitou no molde do D6. Os commits locais entraram por *rebase* (o 07h passou de `7962d4f` a `4efd96c`).

`[APPSEC]`: sem veto. O passo novo gera material de chave que existe só na VM descartável e nunca sai dela (sem `cat`, sem *upload*, sem artefato). A chave só assina tokens da pilha local, que morrem com o job. Risco residual aceito: um passo futuro que leia o arquivo e o imprima vazaria uma chave sem valor fora da VM; o teste da política já recusa qualquer outra menção ao arquivo no workflow.

## 4. Consequências
- `packages/ci-policy` entra no workspace e no `turbo run test`.
- `js-yaml` entra no `catalog:` com versão exata.
- O HITL-025 abre ao fim da parte 1: push, primeira execução verde, *required checks* no `master` e as permissões de Actions do repositório.
- O QA-01 fecha quando o job `test` ficar verde no GitHub.

## Emenda da sessão 36 (2026-11-28): o job `image` e a regra `implantacao` (S-5b, [ADR-030-hosting](ADR-030-hosting.md) D7 e condição 8)
- **Job novo `image`** (o 5º): checkout sem credencial, Node 24.22.1, o gitleaks 8.30.1 baixado e conferido pelo sha256 antes de extrair (o mesmo do job `secrets`), `docker build --pull -f apps/api/Dockerfile -t trampo-api:ci .`, o `/app` exportado por `docker create` e `docker cp`, o `docker image inspect`, o `gitleaks dir` no `/app` e o `node packages/ci-policy/src/check-image.ts` (TypeScript rodado direto, só módulos `node:`). Nenhum segredo, nenhum push, nenhum registro.
- **A política da imagem** (`packages/ci-policy/src/image-policy.ts`, 100% de cobertura): usuário não-root (o vazio é root), só `dist`, `node_modules` e `package.json` no topo (e os três presentes, com o `dist/main.js`), nenhum `.env` em lugar nenhum, nenhum arquivo de teste do projeto (o `dist` e os pacotes `@trampo`; o teste publicado por um pacote de terceiros não conta), nenhum material de chave (`.pem`, `.key`, `signing_keys.json`…) e nenhum pacote de desenvolvimento (o `minimatch`, o ESLint e os plugins, o TypeScript, o Vitest, o Vite, os `@types`, o `@trampo/config`…), em qualquer profundidade do `node_modules`.
- **Regra nova `implantacao`** na política dos workflows: `docker push`, `docker login`, `gcloud` e `--push` em qualquer `run` são violação. O deploy da Fase 1 é do humano, da estação ([ADR-030-hosting](ADR-030-hosting.md) §8.2 D7).
- **O `repo-workflows.test.ts`** passa a exigir os 5 jobs, o job `image` na ordem certa, o `Dockerfile` com o Node do CI preso por digest em todo `FROM`, `USER node` e nenhum `COPY` do contexto no estágio final, e o `.dockerignore` em lista positiva.
- **Provas (commit `16dbcae`):** mutação **I- e W- 25/25**. Na estação, a política rodou dentro da própria imagem (o `docker cp` do Windows não cria os links do `.pnpm`) e deu conforme (4.004 entradas), com o controle positivo. **O job só se prova no PR**, e só passa a ser obrigatório quando o humano o puser na proteção do `master` (*publicar-branch-pr* §5).
- **Achado:** o padrão do gitleaks pula `node_modules`; ali vale a política (o `.env` e o material de chave em qualquer lugar).

## Emenda da sessão 45 (2026-12-08): a exceção nomeada do job `deploy` (desenho, sem código)
O [ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md) (proposto) desenha um job `deploy` no `ci.yml` com `id-token: write` para o Workload Identity Federation. A política do `@trampo/ci-policy` ganharia **uma** exceção nomeada e fechada (o D6 do ADR-033): o `id-token` só no job chamado `deploy`, com o `if` do push no `master`, o Environment `production` e os 5 checks em `needs`; a action `google-github-actions/auth` só nele, por SHA e com entradas fechadas; o `gcloud` só numa lista positiva que troca a imagem por digest. **Tudo o mais continua como está** (nenhum `secrets`/`github.token` em lugar nenhum, `implantacao` nos outros jobs, só `push` e `pull_request`). Nada muda no código nem no workflow antes do aval do humano (*HITL-QUEUE §HITL-056*) e de uma trilha própria com testes e mutação.

## Emenda da sessão 46 (2026-12-08): a exceção do job `deploy` entregue
Com o aval do [ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md) (*HITL-QUEUE §HITL-056* item 1), a exceção do D6 entrou no código (ADR-033 §9): o `DEPLOY_POLICY` e a regra nova `deploy_sem_portao` no `workflow-policy.ts`, o job `deploy` no `ci.yml` (o 6º job; **não** é um check obrigatório do ruleset: só roda no push ao `master`, depois dos 5) e a saúde da revisão nova (`deploy-health.ts` e `check-health.ts`). A action nova da lista, `google-github-actions/auth`, só vale no job `deploy`, por SHA (v3.0.0, `7c6bc770…`). A regra `implantacao` ficou mais ampla fora do `deploy` (o `docker image push` também conta). `@trampo/ci-policy` com 466 testes a 100%; `mut_wif01.py` 58/58. O ruleset `CI Check` não muda (os 5 checks); o Environment `production` é configuração do humano no GitHub (runbook *secret-manager-wif* §B4, **antes** do merge do PR que traz o job).

## Emenda da sessão 49 (2026-12-14): o Renovate endurecido e a política verificável (F1-OPS-01 parte 3, T26)
**Desenho (`[ARCHITECT]`, antes do código; as opções conferidas na documentação do Renovate 45.34.3 por um agente de leitura em 2026-12-14, as URLs no SESSION-LOG).** Um `renovate.json` na raiz e a regra `renovate-policy.ts` no `@trampo/ci-policy`, provada contra o arquivo real pelo `pnpm test` (o mesmo padrão do `.gitattributes`). O arquivo só configura: o Renovate só roda depois que o humano instalar o app do Renovate no repositório (painel do GitHub, Nível Vermelho; fica como pendência opcional, sem HITL bloqueante). O que o arquivo fixa:
1. **`minimumReleaseAge` "3 days"** e **`internalChecksFilter` "strict"**: o espelho dos `minimumReleaseAge: 4320` (minutos) do `pnpm-workspace.yaml`; com o filtro estrito, o branch e o PR nem nascem antes do prazo (sem ele, o PR nasceria com uma verificação pendente). Os **alertas de segurança** pulam o atraso por padrão (o `vulnerabilityAlerts` vem com `minimumReleaseAge: null`): o arquivo fixa os mesmos "3 days" dentro deles, porque o `pnpm install` recusaria a versão nova de qualquer jeito, e a subida por CVE continua a do `ADR-001 §10.2` (a triagem escrita).
2. **`automerge` false** no topo e nos alertas; nenhuma regra pode ligá-lo: todo PR passa pela revisão humana e pelos 5 checks.
3. **`rangeStrategy` "pin"**: versões exatas, como o catálogo do pnpm (o `catalog:` é lido pelo gerenciador `npm`, com o `depType` `pnpm.catalog.<nome>`); **`pinDigests` true**: as actions (já por SHA) e as imagens do `Dockerfile` (já por digest) continuam imutáveis.
4. **`lockFileMaintenance` desligado**: nada de regerar o lockfile inteiro (subidas transitivas em bloco, fora do atraso).
5. **`enabledManagers`** numa lista fechada: `npm`, `github-actions`, `dockerfile`.
6. **Major dos pacotes críticos** (`zod`, `jose`, `fastify`, `next`, `wxt`) só com a aprovação do humano no *Dependency Dashboard* (`dependencyDashboardApproval`, que cria o painel sozinho).
7. **O grupo de patch e minor:** um PR só para patch e minor do gerenciador `npm`, **excluindo os críticos** pela negação (com um padrão positivo explícito, porque a regra só com negações não está documentada). O "de dev" do pedido não se separa no catálogo (o `depType` do catálogo não diz se é dependência de produção ou de desenvolvimento); o grupo vale para todo o catálogo, e o crítico sai sempre em PR próprio.
8. **Sem `extends`**: um preset `github>` ou `local>` puxa configuração de outro repositório, um vetor de cadeia de suprimentos fora da revisão deste. A política usa lista fechada de chaves (no topo, nas regras, nos alertas e no `lockFileMaintenance`).

**Uma troca de SHA de action proposta pelo Renovate** cai no teste do `workflow-policy.ts` (a lista fechada de actions por SHA, o D3): o PR fica vermelho até o `[APPSEC]` mudar a lista, o que é o comportamento desejado (falha fechada, revisão explícita).

**Auditoria do `[APPSEC]` (sem veto; condições numeradas):**
- **R-1:** a política recusa qualquer chave fora da lista fechada (o `extends` incluído), no topo, nas regras, nos alertas e no `lockFileMaintenance`.
- **R-2:** `automerge` tem de ser `false` explícito no topo e nos alertas.
- **R-3:** o atraso do topo e o dos alertas, em minutos, nunca abaixo do `minimumReleaseAge` do `pnpm-workspace.yaml` (o teste do repositório lê os dois arquivos); só as formas `N minutes`, `N hours` e `N days`.
- **R-4:** `internalChecksFilter` "strict", `rangeStrategy` "pin", `pinDigests` true e `lockFileMaintenance.enabled` false.
- **R-5:** os gerenciadores só da lista fechada, e a lista não vazia.
- **R-6:** cada pacote crítico com uma regra de aprovação do major sem estreitamento (sem `matchManagers` nem `matchDepTypes`), e nenhuma regra com `dependencyDashboardApproval: false` (uma regra posterior que desligasse a aprovação venceria).
- **R-7:** todo grupo só com patch e minor e com a negação de cada crítico.
- **R-8:** 100% de cobertura nas 4 métricas e o `mut_renovate.py` com um mutante por condição, inclusive no `renovate.json` real, com 0 sobreviventes não equivalentes.

**Risco residual:** um PR do grupo de patch e minor junta várias subidas; a revisão humana pode deixar passar uma mudança maliciosa dentro de uma delas. A mitigação é a dos 3 dias de atraso, o `trustPolicy: no-downgrade` e o `strictDepBuilds` do pnpm, e o `pnpm audit` antes do merge.

**O E2E da CSP no `ubuntu-24.04` (só no papel; nenhum `ci.yml` muda).** A imagem do runner (lida em 2026-12-14, `20261129.29.1`) já traz o Google Chrome 158, o Chromium 158, o **Microsoft Edge 158** e o `xvfb`: o `csp.e2e.test.ts` roda sem baixar navegador (o `browser.ts` já aponta o Linux para `/usr/bin/microsoft-edge`, e a extensão entra por CDP `Extensions.loadUnpacked`, sem `--load-extension`). **Viável, com três condições antes do código:** (1) a versão do navegador não é fixa (a imagem muda toda semana): o job registra a versão e o teste falha fechado se ela estiver abaixo da mínima testada; (2) nada de `apt-get`, `npx playwright install` nem cache de navegador (o zero-download vale como hoje); (3) o job roda com o `xvfb-run` da imagem e sem segredo, como os outros. O custo é um job a mais (minutos do Actions gratuitos para repositório público). Fica como próxima fatia da parte 3, com o `[APPSEC]` revendo a regra nova do `workflow-policy.ts` (o `xvfb-run` num `run:`).

## Emenda da sessão 50 (2026-12-14): o *HITL-QUEUE §HITL-062* respondido
- **Respostas:** `renovate instalado` **sim**, `so_este_repositorio` **sim**, `dashboard` **não**.
- **Conferido pela equipe (só leitura, `gh`):** nenhuma issue *Dependency Dashboard* e nenhum PR do Renovate (aberto, fechado ou mergeado) no repositório. Pela documentação do Renovate (lida em 2026-12-14, a página de opções de configuração), o `dependencyDashboardApproval: true` da regra dos *major* críticos **cria a issue sozinho**, sem o `dependencyDashboard` ligado. A leitura: o app ainda não rodou no repositório (a issue e os primeiros PRs aparecem na 1ª execução). Nada muda no `renovate.json` nem na política; a Etapa 0 da próxima sessão confere de novo (a issue existe; nenhum PR mergeado sozinho).

## Emenda da sessão 50 (2026-12-14): o E2E da CSP no CI (F1-OPS-01 parte 3, SR-02)
**Desenho (`[ARCHITECT]`, antes do código).** Um job novo, `e2e-csp`, no `ci.yml`, que roda **só** o `csp.e2e.test.ts` (a prova no navegador real de que a CSP do build de produção bloqueia todo fetch fora da origem da API, no painel e no Service Worker) com o **Microsoft Edge da imagem** do `ubuntu-24.04` (`/usr/bin/microsoft-edge`, o caminho padrão do `browser.ts` no Linux; nenhuma variável o troca). Os passos: o checkout sem credencial, o `pnpm/action-setup` e o `actions/setup-node` (Node 24.22.1, sem cache), o `pnpm install --frozen-lockfile`; **a versão mínima do Edge conferida antes de tudo** por `node packages/ci-policy/src/check-browser.ts "$(/usr/bin/microsoft-edge --version)"` (o `browser-version.ts`, puro: só a forma `Microsoft Edge N.N.N.N` e o *major* a partir de **155**, a menor versão em que o E2E da extensão já passou na estação; fora da forma ou abaixo, o job falha fechado sem rodar o teste); o build das dependências da extensão (`turbo run build --filter=@trampo/extension^...`, como o `db` faz para a API); e o teste: `xvfb-run --auto-servernum pnpm --filter @trampo/extension test:e2e test/e2e/csp.e2e.test.ts`. O `global-setup.ts` do E2E constrói os dois builds de produção, o certificado de 1 dia e os servidores falsos em `127.0.0.1`, como na estação: nada sai da VM. Prazo de 20 minutos; só leitura; sem segredo; sem `needs` e fora do `needs` do `deploy` (que continua com os 5 checks exatos). **O job não entra no ruleset** (isso é do humano; recomendação abaixo).

**A regra nova `navegador` no `workflow-policy.ts` (a exceção nomeada `E2E_CSP_POLICY`):**
1. o `xvfb-run` só no job `e2e-csp`, e lá só com o comando exato do teste (o `run` inteiro igual, sem nada antes ou depois);
2. no `e2e-csp`, o passo da versão (o comando exato) existe e vem **antes** do passo do teste;
3. em qualquer job, nada de instalar pacote do sistema nem navegador: `apt`, `apt-get`, `dpkg`, `snap install` e `playwright install` (o `npx` já cai na `execucao_remota`);
4. a variável `TRAMPO_E2E_BROWSER` (que troca o navegador do E2E) fora do workflow inteiro, em chave ou em valor.
O resto da política vale no job novo como em todos (actions da lista fechada por SHA, checkout sem credencial, sem cache, sem `${{ }}` no `run`, runner e prazo).

**A conferência do `[APPSEC]` (sem veto, 7 condições):**
- **E-1** zero download de navegador: a regra 3 e a regra 4 (o navegador é o da imagem, no caminho fixo); nenhum cache de navegador (a regra de cache de sempre).
- **E-2** a versão do navegador não é fixa (a imagem muda toda semana): ela é conferida antes do teste e impressa no log (só a linha da versão); abaixo de 155 ou fora da forma, falha fechada. O teste prova os limites (154 recusado, 155 aceito) e a forma (texto extra, outro navegador, vazio).
- **E-3** o `xvfb-run` só onde é preciso: um mutante que o libere em outro job ou com outro comando tem de morrer.
- **E-4** sem segredo e só leitura: o job não pede permissão, não lê `secrets` nem `vars`, e os servidores falsos do E2E sobem em `127.0.0.1` com o certificado de 1 dia que nasce e morre na VM; o log não leva conteúdo de página (o teste só conta requisições).
- **E-5** o job não destrava o deploy: o `needs` do `deploy` continua exatamente os 5 checks; o `e2e-csp` não entra nele.
- **E-6** 100% de cobertura no `ci-policy` e o `mut_csp_ci.py` com um mutante por condição (no `workflow-policy.ts`, no `browser-version.ts` e no `ci.yml` real), 0 sobreviventes não equivalentes.
- **E-7** o próprio job só se prova no PR (`gh pr checks --watch` no próximo ciclo); até lá, a prova é a da estação (o mesmo comando sem o `xvfb-run`).
**Recomendação ao humano:** depois de 3 PRs com o `e2e-csp` verde, torná-lo obrigatório no ruleset do `master` (um HITL novo com o runbook *publicar-branch-pr*); até lá ele informa sem bloquear, porque a imagem pode trocar o Edge entre um PR e outro.

**Risco residual:** o Edge da imagem é de terceiro (a Microsoft, pela imagem do GitHub); um Edge comprometido na imagem veria só os builds de teste e os servidores falsos, sem segredo nenhum. Nenhuma linha nova na §9 do [threat-model](../threat-model.md).

**A implementação (sessão 50, commit `a39936a`):** o job `e2e-csp` no `ci.yml`; o `browser-version.ts` (puro) e o `check-browser.ts` (o executável, fora da cobertura como o `check-health.ts`); a regra `navegador` e a `E2E_CSP_POLICY` no `workflow-policy.ts`; o `repo-workflows.test.ts` com os 7 jobs, o Node 24.22.1 no job novo e a ordem exata dos passos. `ci-policy` **529** a 100%; lint e typecheck limpos; na estação, a versão 159 aceita e o mesmo comando sem o `xvfb-run` com o `csp.e2e.test.ts` **10/10** (a pilha do Supabase parada). `mut_csp_ci.py` **36/36** (W- 19 na regra, B- 10 na versão, Y- 7 no `ci.yml` real); a 1ª rodada achou um equivalente (o teste ausente já caía pela ordem: a cláusula redundante saiu do código e o mutante virou "o teste ausente aceito", morto). `anchors_check` e `tree_check` limpos antes e depois. **Falta só a prova no PR** (o 28º ciclo: o `e2e-csp` verde no `gh pr checks`).

## Emenda da sessão 50, hotfix (2026-12-15): o `.wxt/` gerado antes do E2E da CSP

**O fato (o 1º run do `e2e-csp`, no PR #46 do 28º ciclo):** os 5 checks obrigatórios verdes (o `test` e o `db` como o esperado); o `e2e-csp` caiu em 50 s, no passo do teste, antes de abrir o navegador: a versão do Edge passou, e o Vite do runner não transformou o `global-setup.ts` (`[TSCONFIG_ERROR] Failed to load tsconfig '.wxt/tsconfig.json': Tsconfig not found`), e o Vitest saiu com `No test files found`.

**A causa raiz:** o `tsconfig.json` da extensão estende o `./.wxt/tsconfig.json`, que o WXT gera (`wxt prepare`, dentro do `typecheck` e do `build` da extensão) e que fica fora do git. O job só constrói as **dependências** da extensão (`--filter=@trampo/extension^...`), então o `.wxt/` não existia no runner. Na estação ele existia sempre, e a prova local (10/10) não viu o buraco. Sem o `.wxt/`, a estação (Windows, Node 26) ainda passa: o `extends` ausente é tolerado e o build do `global-setup` recria a pasta. O runner (Linux, Node 24) falha fechado. A divergência foi medida na estação; a prova do runner é o PR.

**A decisão (a correção mínima):** um passo novo, entre o build das dependências e o teste: `pnpm --filter @trampo/extension exec wxt prepare`, o mesmo comando que o job `quality` já roda no `typecheck`. O `repo-workflows.test.ts` prende a lista exata dos 5 passos `run` do job (vermelho antes do `ci.yml`, verde depois). O `workflow-policy.ts` **não muda**: o passo não tem `xvfb-run`, instalação de sistema, download nem desvio do navegador, e as regras de sempre valem nele.

**Auditoria do `[APPSEC]` (sem veto):** E-1 a E-7 intactos: nenhum download de navegador nem `apt-get`, nenhum segredo, as permissões só de leitura do topo, a versão do Edge conferida antes do teste e fora do `needs` do `deploy`. O `wxt prepare` só gera tipos a partir do código do repositório e das dependências já travadas pelo `--frozen-lockfile`. Nenhuma linha nova na §9 do [threat-model](../threat-model.md).

**A implementação:** o `ci.yml` (o passo "Tipos gerados do WXT") e o `repo-workflows.test.ts`. `ci-policy` **529** a 100%; lint e typecheck limpos; `lint:deps` limpo (783 módulos); o `wxt prepare` na estação gerou o `.wxt/` completo. O `mut_csp_ci.py` não roda de novo (a política não mudou); o controle é o vermelho do `repo-workflows.test.ts` sem o passo. A prova é o `e2e-csp` verde no PR #46, e a contagem do *HITL-QUEUE §HITL-063* começa nesse verde.

## Emenda da sessão 51 (2026-12-15): o 1º PR com o `e2e-csp` verde, o *HITL-QUEUE §HITL-063* e o Renovate parado

**O `e2e-csp` no PR #46 (conferido pelo `gh`, só leitura):** o run `49640268152` (head `277dada`) todo verde; o passo da versão imprimiu `navegador: Microsoft Edge 158.0.4370.45 (mínimo 155)` e o teste terminou com `Tests 10 passed (10)`. O run do push do merge no `master` (`49642686816`, `f45fc24`) também teve o `e2e-csp` verde (13 de 13 passos). O 1º run do mesmo PR caiu antes do merge (o `.wxt/` ausente, a emenda do hotfix acima); a contagem vale por PR mergeado com o job verde no head, então o PR #46 é o 1º de 3.

**O *HITL-QUEUE §HITL-063*:** a resposta é "ainda não: menos de 3 verdes". O ruleset `CI Check` segue com os 5 checks (pela API: `secrets`, `quality`, `test`, `db`, `image`); o `e2e-csp` informa sem bloquear. **Contagem: 1 de 3.**

**O Renovate (o *HITL-QUEUE §HITL-062*, só leitura):** cerca de um dia depois da instalação, nenhuma issue *Dependency Dashboard* e nenhum PR aberto ou mergeado pelo app (as issues e os 50 PRs mais recentes conferidos; nenhum branch `renovate/` no remoto). Nada foi mergeado sozinho (o `automerge: false` vale). A causa não se vê pelo `gh`; o *renovate-app* §4 tem a conferência do humano se a issue não aparecer até 2026-12-17.

## Emenda da sessão 52 (2026-12-16): o 2º PR com o `e2e-csp` verde

**O `e2e-csp` no PR #47 (conferido pelo `gh`, só leitura):** o run `49651383165` (head `32c7887`) todo verde; o passo da versão imprimiu `navegador: Microsoft Edge 158.0.4370.45 (mínimo 155)` e o teste terminou com `Tests 10 passed (10)`. O PR foi mergeado em `257cb38`; no run do push no `master` (`49654305377`), o `e2e-csp` verde (13 passos) e o `deploy` rejeitado.

**O *HITL-QUEUE §HITL-063*:** a resposta é "ainda não: menos de 3 verdes". O ruleset `CI Check` segue com os 5 checks (pela API). **Contagem: 2 de 3.**

**O Renovate (o *HITL-QUEUE §HITL-062*, só leitura):** cerca de dois dias depois da instalação, ainda nenhuma issue *Dependency Dashboard*, nenhum PR e nenhum branch `renovate/`; nada mergeado sozinho. O humano ainda não conferiu o app (o *renovate-app* §4, até 2026-12-17).

## Emenda da sessão 53 (2026-12-16): o 3º verde, o `e2e-csp` obrigatório e no portão do `deploy`

**O `e2e-csp` no PR #48 (conferido pelo `gh`, só leitura):** o run `49824413178` (head `64a685c`) todo verde; `navegador: Microsoft Edge 158.0.4370.45 (mínimo 155)` e `Tests 10 passed (10)`. O PR foi mergeado em `a00685b`; no run do `master` (`49825315841`), os 6 verdes e o `deploy` rejeitado. **Contagem: 3 de 3.**

**O *HITL-QUEUE §HITL-063* fechado com "sim":** o humano incluiu o `e2e-csp` no ruleset `CI Check`; a API `rules/branches/master` lista **6** contextos (`secrets`, `quality`, `test`, `db`, `image`, `e2e-csp`).

**Decisão (Nível Verde, sem contrato público, sem custo e sem residual novo): o `deploy` passa a esperar o `e2e-csp`.** A emenda da sessão 50 deixou o `deploy` fora dele porque o job era informativo: uma troca do Edge na imagem não podia travar a API. Com o job obrigatório no ruleset, nenhum merge chega ao `master` sem ele verde, então o argumento caiu; mantê-lo fora do `needs` só deixaria o `deploy` correr em paralelo a um `e2e-csp` que ainda pode cair no push (a imagem do runner troca entre o PR e o merge). O portão do `deploy` passa a ser exatamente o conjunto do ruleset.
- **Código:** o `DEPLOY_POLICY.needs` com os 6 (`packages/ci-policy/src/workflow-policy.ts`, a regra `deploy_sem_portao` igual: o conjunto exato, sem subconjunto nem extra); o `needs` do `deploy` no `ci.yml`; o `repo-workflows.test.ts` passa a exigir o `e2e-csp` no `needs` do `deploy` (antes exigia a ausência); o `workflow-deploy.test.ts` com os 6 e o caso negativo "sem o `e2e-csp`" (os 5 de antes).
- **Custo do lado ruim:** se o Edge da imagem cair abaixo do mínimo no push ao `master`, o `deploy` não roda até o hotfix (falha fechada); o rollback é tirar o `e2e-csp` do `needs` e da constante no mesmo commit (o teste do repositório acusa a divergência).
- **Prova:** o `@trampo/ci-policy` com **530** testes (529 + 1) e 100% nas 4 métricas; o `mut_csp_ci.py` (Mutação Direcionada, só os mutantes novos e o alterado): D-01 (a constante sem o `e2e-csp`), D-02 (o nome trocado), D-03 (o `needs` conferido como subconjunto) e o Y-03 invertido (o `ci.yml` sem o `e2e-csp` no `deploy`), **4 de 4 mortos**, a árvore limpa pelo `tree_check.py` e 39 âncoras conferidas.

**O Renovate (o *HITL-QUEUE §HITL-062*, só leitura):** o humano conferiu que o `trampo.app` está selecionado no app; nenhuma issue, PR ou branch `renovate/`. A triagem segue manual pelo §10.2 do ADR-001.

## Emenda da sessão 54 (2026-12-18): o login explícito do Docker no job `deploy`
A exceção do `deploy` muda só no login do Docker: o `auth` com `id: auth`, `token_format: access_token` e `access_token_lifetime: 600s`; o token efêmero por `docker login --password-stdin` no registro da região, só no passo da publicação, com o logout num `trap`; o `gcloud auth configure-docker` fora da lista positiva; o `docker push` só depois do login exato. O desenho, as condições 17 a 22 e o residual: o [ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md) §11.

## Emenda da sessão 56 (2026-12-21): a prova da ociosidade do painel no job `e2e-csp`

**O quê.** O `idle.e2e.test.ts` ([ADR-025-side-panel-ui](ADR-025-side-panel-ui.md) §6.8 e §6.9; o painel pronto com o SW vivo depois de 45 s parado, e o SW encerrado pelo navegador que volta sozinho, sem aviso na tela) passa a rodar no CI, **no mesmo job `e2e-csp`**, no mesmo passo e no mesmo comando: `xvfb-run --auto-servernum pnpm --filter @trampo/extension test:e2e test/e2e/csp.e2e.test.ts test/e2e/idle.e2e.test.ts`. Recusado um job novo: ele exigiria um 7º contexto no ruleset `CI Check` (ação do humano no GitHub, Nível Vermelho) e um 7º item no `needs` do `deploy`, sem ganho sobre o job que já tem o Edge da imagem, o `xvfb-run` e a versão conferida.

- **O driver por pipe no runner:** o `pipe-browser.ts` acha o Edge pelo mesmo `browserPath` do `browser.ts` (no Linux, `/usr/bin/microsoft-edge`, o mesmo executável que o `check-browser.ts` confere antes), cria o perfil descartável no diretório temporário do sistema (`os.tmpdir()`, no runner o temporário da VM) e o apaga no `close`. Ganha o `--no-sandbox`, a mesma escolha que o Playwright já faz por padrão nos outros E2E (o `chromiumSandbox` desligado), porque o *sandbox* do Chromium depende do *namespace* de usuário que a imagem do runner pode restringir; o navegador do teste só abre a extensão do build e páginas sintéticas em `127.0.0.1`.
- **A política (`@trampo/ci-policy`):** o `E2E_CSP_POLICY.testCommand` passa a ser o comando com os dois arquivos, exato; as condições E-1 a E-7 seguem como estão (nenhum download de navegador, a versão conferida antes do teste, o `xvfb-run` só neste job e neste comando, sem segredo nem `vars`, só leitura). Um mutante que tire o arquivo da ociosidade, troque a ordem dos arquivos ou acrescente outro tem de morrer no teste da política.
- **`[APPSEC]` (sem veto):** nada novo cruza fronteira: o mesmo job, as mesmas permissões, o mesmo Edge, nenhuma rede além do `127.0.0.1` do E2E (o `idle` nem sobe servidor), nenhum segredo; o log continua sem conteúdo de página (a linha do tempo do `idle` só tem a conexão e a contagem de SWs). O `--no-sandbox` vale só para o processo do navegador do teste, na VM descartável, como nos E2E de antes. O tempo do job cresce cerca de 1 minuto (os 45 s de ociosidade e o SW que volta), dentro dos 20 minutos do `timeout-minutes`. Nenhuma linha nova na §9 do [threat-model](../threat-model.md).
- **Prova:** TDD na política (o teste vermelho com o comando novo antes do `workflow-policy.ts`), a Mutação Direcionada da política (`mut_ci_idle.py`) e a prova real no PR (`gh pr checks --watch`, o `e2e-csp` com os 12 testes), registrada no *HITL-QUEUE §HITL-037*.

## Emenda da sessão 59 (2026-12-22): o popup, a captura e o painel no job `e2e-csp`

**O quê.** O passo do teste passa a rodar cinco arquivos, nesta ordem e nesta lista exata: `csp`, `idle`, `popup`, `capture` e `panel`. Antes, os três últimos só rodavam na estação: uma quebra do popup ou da captura chegava ao `master` sem que o CI a visse.

- **Mesmo job, mesmo check:** nenhum contexto novo no ruleset, nenhuma permissão, nenhum segredo, nenhum download. O nome `e2e-csp` fica, porque é o contexto obrigatório do `CI Check`.
- **Uma rodada só do Vitest:** o `global-setup` constrói os dois builds uma vez. Um arquivo por vez (`fileParallelism: false`), porque as portas são fixas.
- **A política:** o `E2E_CSP_POLICY.testCommand` é o comando inteiro. Tirar um arquivo, trocar a ordem ou acrescentar outro cai no teste (E-3).
- **`[APPSEC]` (sem veto):** a captura responde às páginas do LinkedIn, da Gupy e da Sólides com as fixtures anonimizadas do repositório, pelo `route.fulfill`; nada sai da VM. O residual não muda.
- **Tempo, medido na estação:** 2 min 37 s para os cinco (88 testes). O teto combinado é 6 minutos **no runner**, e essa medida ainda não existe: o CI só roda em PR. O 1º PR depois desta emenda a fornece. Passando do teto, saem na ordem: `panel` primeiro; `popup` e `capture` ficam.
- **O que pode divergir no runner:** o popup do ícone nunca abriu no Edge do Linux. Se cair, a causa medida entra aqui e o arquivo volta para a estação.

**Complemento da sessão 59:** o `radar.e2e.test.ts` ([ADR-039-automatic-job-detection](ADR-039-automatic-job-detection.md)) entra como sexto e último arquivo da mesma lista. Cerca de 30 s a mais na estação.
