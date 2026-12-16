---
tipo: adr
id: ADR-033
titulo: "O deploy da API sem chave guardada (Fase 2): o Cloud Run lê os 6 segredos do Secret Manager por versão fixa, com uma conta de serviço de execução que só lê os próprios segredos; o GitHub Actions publica a imagem e implanta por Workload Identity Federation, num job único do master, atrás de um Environment com aprovação do humano, sem nenhuma chave de conta de serviço"
status: aceito
aprovacao: "Desenho interno ([ARCHITECT] + [APPSEC], sem veto, 16 condições). Aval do humano no prompt da sessão 46 (HITL-056 item 1: aval_adr033 sim); a Parte A do runbook segue pendente. A execução no Google Cloud e no GitHub é toda do humano (HITL-056, runbook secret-manager-wif); o código da regra da política e do job deploy é a trilha da sessão 46 (§8)."
data: 2026-12-08
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)", "[QA_EVALS]"]
escopo: "Fase 2: o Google Cloud (Secret Manager, IAM, Workload Identity Federation, Artifact Registry, Cloud Run), o .github/workflows/ci.yml (um job deploy), o packages/ci-policy (a regra do job deploy), os runbooks deploy-real e secret-manager-wif"
substitui: null
relacionados: ["[ADR-030-hosting](ADR-030-hosting.md)", "[ADR-019-ci-github-actions](ADR-019-ci-github-actions.md)", "[ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md)", "[threat-model](../threat-model.md)", "*deploy-real*", "*secret-manager-wif*", "[roadmap-fase2-expansao](../roadmap-fase2-expansao.md)"]
---

# ADR-033: Secret Manager e Workload Identity Federation (o deploy sem chave guardada)

## 1. Contexto
- **Hoje (Fase 1, [ADR-030-hosting](ADR-030-hosting.md) §8.2 D5 e D7):** os segredos da API são variáveis comuns do serviço do Cloud Run, coladas pelo humano a partir de um `api-env.yaml` temporário (*deploy-real* §2), e o deploy é feito da estação dele (`docker push` e `gcloud run deploy`). O `ci.yml` não tem segredo nem deploy, e a política do `@trampo/ci-policy` recusa `gcloud`, `docker push` e qualquer `secrets`/`github.token`.
- **O que incomoda:** (a) as variáveis comuns aparecem em claro para qualquer papel que lê a configuração do serviço (`run.services.get`), em todo `gcloud run services describe` e nas revisões antigas; (b) o serviço roda, por padrão, com a conta de serviço padrão do Compute, que tem o papel Editor do projeto inteiro; (c) o deploy depende da estação e do Docker dela, e o que sobe não é o artefato que o CI conferiu, e sim um build novo; (d) a rotação de um anel é editar o YAML à mão.
- **Fatos conferidos (os mesmos do [ADR-030-hosting](ADR-030-hosting.md) §8.1 F19, lidos na sessão 34, e a documentação do GitHub e do Google sobre OIDC):** o Secret Manager tem nível gratuito de **6 versões ativas** e 10.000 acessos por mês; o Cloud Run resolve um segredo exposto como variável **na partida da instância** (uma versão fixa nunca muda dentro de uma revisão; `latest` muda na próxima instância que subir); o GitHub Actions emite um token OIDC por job só quando o job pede `permissions: id-token: write`, com as *claims* `sub`, `repository_id`, `repository_owner_id`, `ref`, `workflow_ref`, `event_name` e `environment`; num job com `environment`, o `sub` vira `repo:<dono>/<repo>:environment:<nome>`; um `pull_request` vindo de *fork* nunca recebe o token; o Workload Identity Federation troca esse token no Google STS por uma credencial de curta duração de uma conta de serviço, filtrado por uma condição de atributos (CEL) no provedor.

## 2. Decisões

### D1. Os 6 segredos e o que continua variável comum
| Segredo no Secret Manager | Variável da API | Por quê |
|---|---|---|
| `trampo-groq-api-key` | `GROQ_API_KEY` | credencial de provedor (cota real) |
| `trampo-cloudflare-api-token` | `CLOUDFLARE_API_TOKEN` | credencial de provedor |
| `trampo-upstash-token` | `UPSTASH_REDIS_REST_TOKEN` | escrita no Redis (cache, baldes, `fb:*`) |
| `trampo-rate-key-pepper` | `RATE_KEY_PEPPER` | o HMAC dos pseudônimos (`sub`, `ip`, `voto`) |
| `trampo-criteria-salary-keys` | `CRITERIA_SALARY_KEYS` | o anel da pretensão (`s1`) |
| `trampo-auth-refresh-seal-keys` | `AUTH_REFRESH_SEAL_KEYS` | o anel do envelope do refresh (`r1`) |

**Ficam como variáveis comuns** (não são segredo, e cabem no nível gratuito por isso): `CLOUDFLARE_ACCOUNT_ID`, `CRITERIA_SALARY_ACTIVE_KEY` e `AUTH_REFRESH_SEAL_ACTIVE_KEY` (só o *kid* da chave ativa), `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (pública por desenho), `SUPABASE_JWKS_URL`, `UPSTASH_REDIS_REST_URL`, `CORS_ALLOWED_ORIGINS`, `LLM_PROVIDER_CHAIN`, `API_*`, `TRUST_PROXY`, `AUTH_ALLOWED_AMR`. O boot da API continua recusando `SUPABASE_SECRET_KEY` e `EDGE_AUTH_KEYS`. **O portal fica no Vercel** com o anel próprio (`PORTAL_SEAL_KEYS`, *sensitive*): nada dele entra no Secret Manager (anéis disjuntos por plataforma, [ADR-030-hosting](ADR-030-hosting.md) D5).

### D2. Versão fixa, nunca `latest`; rotação = versão nova + revisão nova
- O serviço referencia **cada segredo por número de versão** (`--set-secrets GROQ_API_KEY=trampo-groq-api-key:3`). Com `latest`, uma versão nova chegaria a instâncias novas sem revisão nova, e duas instâncias da mesma revisão poderiam ler anéis diferentes; com o máximo de 1 instância isso ainda acontece entre uma instância que morre e a próxima, sem registro.
- **Rotação de um anel** (o mesmo D5 do ADR-030): uma versão nova com o anel inteiro (a chave nova acrescentada, a antiga mantida pelo tempo de vida do que selou: 24 h no refresh, para sempre na pretensão), o deploy que troca o número da versão e, **depois** que a revisão nova serve 100%, a versão velha **destruída** (desativar não basta para sair da conta das 6 versões ativas, nem para o caso de vazamento). Trocar a *kid* ativa é a variável comum `*_ACTIVE_KEY`, no mesmo deploy.
- **Rotação de credencial de provedor** (Groq, Cloudflare, Upstash): a chave nova no provedor, a versão nova, o deploy, e só então a chave velha revogada no provedor e a versão velha destruída.
- **Teto de custo:** 6 segredos × 1 versão ativa = 6 (o nível gratuito). Durante uma rotação, por minutos, há 7 (cobra cerca de US$ 0,06 por mês proporcional ao tempo; aceitável e registrado). Os acessos: 6 por partida de instância; com mínimo 0, centenas por mês, abaixo dos 10.000.

### D3. A conta de serviço de execução
- Uma conta nova **`trampo-api-run`**, só para o serviço `trampo-api` (`--service-account`), **sem nenhum papel no projeto**. Ela recebe `roles/secretmanager.secretAccessor` **em cada um dos 6 segredos** (vínculo no recurso, nunca no projeto) e mais nada: não lê os segredos de outro serviço, não escreve log por papel extra (o Cloud Run grava o `stdout` sem papel), não acessa o Artifact Registry (quem puxa a imagem é o agente de serviço do Cloud Run).
- A conta padrão do Compute deixa de ser usada pelo serviço. Tirar dela o papel Editor é recomendado, mas mexe em outros serviços do projeto: fica como passo opcional e conferido no runbook (o projeto só tem este serviço).
- **Nenhuma chave de conta de serviço** é criada, para nenhuma conta, em nenhum momento (o runbook confere com `gcloud iam service-accounts keys list --managed-by=user` vazio).

### D4. O Workload Identity Federation
- **Um pool** `github` e **um provedor** `trampo-app` (OIDC, emissor `https://token.actions.githubusercontent.com`), com o mapeamento `google.subject=assertion.sub`, `attribute.repository_id=assertion.repository_id`, `attribute.ref=assertion.ref`, `attribute.workflow_ref=assertion.workflow_ref`, `attribute.event_name=assertion.event_name` e `attribute.environment=assertion.environment`.
- **A condição do provedor (CEL), todas juntas:** `assertion.repository_id == '<id numérico do repositório>' && assertion.repository_owner_id == '<id numérico do dono>' && assertion.ref == 'refs/heads/master' && assertion.event_name == 'push' && assertion.environment == 'production' && assertion.workflow_ref == '<dono>/trampo.app/.github/workflows/ci.yml@refs/heads/master'`. Os **ids numéricos** (não os nomes) fecham a troca de nome e a recriação do repositório por outra pessoa com o mesmo nome.
- **Uma conta de serviço de deploy** `trampo-deployer`, sem papel no projeto, com: `roles/run.developer` **só no serviço** `trampo-api`; `roles/artifactregistry.writer` **só no repositório** `trampo` do Artifact Registry; `roles/iam.serviceAccountUser` **só na** `trampo-api-run` (o *actAs* do deploy). Ela **não** lê segredo (o deploy referencia a versão pelo nome, e quem resolve o valor é a `trampo-api-run` na partida), não cria conta, não muda IAM.
- **O vínculo:** `roles/iam.workloadIdentityUser` na `trampo-deployer` para `principal://iam.googleapis.com/projects/<número>/locations/global/workloadIdentityPools/github/subject/repo:<dono>/trampo.app:environment:production` (um único *subject*, nunca um `principalSet` do repositório inteiro).

### D5. O job `deploy` no `ci.yml` (o desenho; o código só depois do aval)
- **Onde:** um job novo `deploy` no `ci.yml`, com `needs: [secrets, quality, test, db, image]`, `if: github.event_name == 'push' && github.ref == 'refs/heads/master'`, `environment: production`, `permissions: { contents: read, id-token: write }` e o mesmo runner fixo. O topo do workflow continua `permissions: { contents: read }`.
- **O Environment `production` no GitHub:** *required reviewers* = o humano (cada deploy espera o clique dele: o HITL do deploy continua humano, só sem a estação), *deployment branches* = só `master`, e as **variáveis do Environment** (não segredos, porque não são): `GCP_WIF_PROVIDER` (o nome completo do provedor), `GCP_DEPLOY_SA`, `GCP_PROJECT`, `GCP_REGION`. Nenhum *secret* de repositório ou de Environment.
- **Os passos:** o `actions/checkout` sem credencial; a action `google-github-actions/auth` (fixada por SHA, só neste job) com `workload_identity_provider` e `service_account` vindos de `${{ vars.* }}` no `with` e a limpeza do arquivo de credencial ligada; o build da imagem **igual ao job `image`** e a mesma conferência (gitleaks `dir` no `/app` e o `check-image.ts`) **na mesma imagem que vai subir**; `gcloud auth configure-docker <região>-docker.pkg.dev`; `docker push` da tag do SHA; o **digest** lido do push; `gcloud run deploy trampo-api --image <imagem>@sha256:<digest> --region <região>` e **nada mais** (sem `--set-env-vars`, `--set-secrets`, `--service-account` nem `--update-*`: variáveis, segredos e conta de serviço são do humano, pelo runbook); por fim o `GET /health` da revisão nova e a poda das imagens além das 2 mais novas.
- **O que o CI não ganha:** nenhum `secrets.*`, nenhum `github.token` em lugar nenhum; nenhuma credencial de longa duração; nenhum acesso a segredo do Secret Manager; nenhum outro job com `id-token`.

### D6. A regra do `@trampo/ci-policy` (o desenho; o código só depois do aval)
A política hoje recusa `implantacao` e `permissoes` em qualquer job. Passa a ter **uma exceção nomeada e fechada**, e continua recusando todo o resto:
1. `id-token: write` só no job chamado exatamente `deploy`; no topo ou em qualquer outro job, `permissoes` como hoje. No `deploy`, `permissions` exatamente `{ contents: read, id-token: write }` (qualquer outra chave ou nível de escrita é `permissoes`).
2. O job `deploy` precisa ter, **exatos**: o `if` acima, `environment: production` (texto ou `{ name: production }` sem `url` com interpolação), e `needs` com os 5 jobs obrigatórios. Faltar um é a regra nova `deploy_sem_portao`.
3. `google-github-actions/auth` entra na lista de actions **só para o job `deploy`** (em outro job, `action_fora_da_lista`), por SHA, com as entradas numa lista fechada (`workload_identity_provider`, `service_account`, `create_credentials_file`, `cleanup_credentials`), cada uma vinda de `${{ vars.GCP_* }}` ou literal; `credentials_json` (chave de conta de serviço) é `segredo`.
4. A regra `implantacao` continua valendo em todo job que não seja o `deploy`. No `deploy`, o `gcloud` só com os subcomandos de uma lista positiva (`auth configure-docker`, `run deploy` só com `--image` por digest e `--region`, `run revisions describe`, `artifacts docker images list` e `delete`); `docker push` só para o host `<região>-docker.pkg.dev`; `--set-env-vars`, `--update-env-vars`, `--set-secrets`, `--update-secrets`, `--service-account`, `--allow-unauthenticated` e `iam` são `implantacao`.
5. As regras de hoje não mudam para ninguém: `secrets`/`github.token` em qualquer lugar (inclusive no `deploy`) é `segredo`; `${{ }}` em `run` é `interpolacao_em_run` (no `deploy`, os valores de `vars` chegam ao `run` por `env:` do passo); só `push` e `pull_request` como gatilho; nenhuma marca do Supabase real; nenhum `EVAL_GATE_*`.
6. **Prova (quando houver código):** o teste do repositório com o `ci.yml` real; um caso negativo por regra (o `id-token` no job `test`; o `deploy` sem `environment`, sem um dos `needs`, com outro `if`; o `auth` no job `image`; `credentials_json`; `--set-secrets` e `--service-account` no `run`; `gcloud iam`; `docker push` para outro host; um `secrets.X` no `deploy`) e o `mut_wif01.py` com um mutante por condição.

### D7. A ordem da migração e o rollback
1. **O aval deste ADR** (HITL-056 item 1). Sem ele, nada muda.
2. **Secret Manager e conta de execução (só o humano, pelo runbook, sem código):** os 6 segredos (replicação gerenciada pelo usuário em `us-east4`, a mesma região do serviço), as versões coladas a partir do gerenciador de senhas pela entrada padrão (nunca num arquivo nem no histórico do shell), a `trampo-api-run` com os 6 vínculos, e **um deploy da estação** que troca as 6 variáveis comuns por `--set-secrets` por versão, põe o `--service-account trampo-api-run` e remove as 6 variáveis antigas (`--remove-env-vars`). Conferência: `/health`, uma análise real e o `describe` do serviço sem nenhum valor de segredo. **Rollback:** a revisão anterior por `update-traffic` (ela ainda tem as variáveis comuns), e depois apagar as revisões com valor em claro.
3. **Higiene:** apagar as revisões antigas que têm os segredos como variável comum (elas guardam os valores); conferir `keys list` vazio nas três contas.
4. **WIF e o job `deploy` (código, só depois do item 2 e de outro aval):** a regra da política e o job numa trilha própria, com o PR do humano; o pool, o provedor, a `trampo-deployer` e o Environment pelo runbook; o 1º deploy pelo CI aprovado pelo humano, com a conferência do digest no Cloud Run contra o do log do job.
5. **Rollback do WIF:** desativar o provedor (`workload-identity-pools providers disable`) corta o CI na hora, sem tocar no serviço; o deploy volta a ser da estação pelo *deploy-real*. Apagar o Environment tira as variáveis.

### D8. O que NÃO entra
- Nenhum segredo do portal (Vercel) no Google; nenhum deploy do portal pelo CI (o Vercel continua com o `master` como produção).
- Nenhum acesso a segredo pelo CI, nenhum `secrets` no GitHub, nenhuma chave de conta de serviço, nenhum *self-hosted runner*.
- Nenhum deploy automático sem aprovação: o Environment exige o clique do humano em cada um (a Matriz de Autonomia do AGENTS §1.7 continua: escrita em infraestrutura real é HITL).
- Nenhum Cloud KMS nem CMEK (a chave gerenciada pelo Google basta na Fase 2; CMEK é custo e operação sem ganho no modelo de ameaça de hoje).

## 3. Auditoria do `[APPSEC]` (sem veto, 16 condições)
1. Segredo nunca por `latest`; versão fixa por número (D2).
2. A versão velha **destruída** depois de cada rotação, conferida por `versions list --filter=state=enabled` com 1 por segredo.
3. A `trampo-api-run` só com `secretAccessor` nos 6 segredos, por recurso; nenhum papel no projeto (conferido por `get-iam-policy` do projeto sem a conta).
4. O serviço roda com a `trampo-api-run`; a conta padrão do Compute fora do serviço.
5. Nenhuma chave de conta de serviço em nenhuma conta (`keys list --managed-by=user` vazio nas três).
6. A condição do provedor com os **ids numéricos** do repositório e do dono, o `ref` do `master`, o evento `push`, o Environment `production` e o `workflow_ref` exato.
7. O vínculo `workloadIdentityUser` por `principal://…/subject/…` único, nunca por `principalSet` do repositório.
8. A `trampo-deployer` só com `run.developer` no serviço, `artifactregistry.writer` no repositório e `serviceAccountUser` na conta de execução; nunca `secretAccessor`, `iam.*Admin` ou papel de projeto.
9. O Environment `production` com o humano como revisor obrigatório e só o `master` como branch.
10. `id-token: write` só no job `deploy`; a política prova a ausência nos outros e no topo.
11. O job `deploy` só com `needs` dos 5 checks, o `if` do push no `master` e o Environment; a política prova cada falta.
12. O deploy só troca a imagem, por digest; variáveis, segredos e conta de serviço nunca pelo CI.
13. A imagem que sobe é a que o próprio job conferiu (gitleaks e `check-image.ts` na mesma imagem, antes do push).
14. Nenhum `secrets.*` nem `github.token` no workflow inteiro, inclusive no `deploy`; os nomes do GCP em `vars`, nunca em `run` por interpolação.
15. As revisões antigas com segredo em claro apagadas depois da migração (item 3 do D7).
16. O rollback do WIF (desativar o provedor) testado uma vez no runbook antes do 1º deploy pelo CI.

## 4. Ameaças novas (o [threat-model](../threat-model.md), fronteiras TB16 a TB18 e ameaças T57 a T59)
- **TB16, GitHub OIDC → Google STS:** o token OIDC do job `deploy` vira uma credencial de 1 h da `trampo-deployer`.
- **TB17, a conta de serviço de deploy → Cloud Run e Artifact Registry:** o que ela escreve vira a API de produção.
- **TB18, Secret Manager → a instância do Cloud Run:** os 6 segredos saem do Secret Manager para o processo na partida.
- **T57, workflow de PR forjando o token OIDC:** um PR (do próprio repositório) muda o `ci.yml` para pedir `id-token` e chamar o `auth`; o `pull_request` roda o workflow do PR. **Mitigação:** a condição do provedor exige `ref == refs/heads/master`, `event_name == push`, o Environment `production` (que só aceita o `master`) e o `workflow_ref` do `master`; o PR nunca satisfaz; *forks* nem recebem o token; a política recusa o `id-token` fora do `deploy` (o PR que a afrouxa é visto no diff, e o merge é do humano). **Residual B.**
- **T58, rotação de segredo sem reimplantar:** uma versão nova por `latest` muda o anel sem revisão nova, ou a velha fica ativa depois de um vazamento. **Mitigação:** versão fixa, a versão velha destruída, a conferência das versões ativas. **Residual B.**
- **T59, conta de deploy com papel amplo (ou a de execução):** uma credencial da `trampo-deployer` vazada (o arquivo de credencial do runner, uma action comprometida) muda o serviço, lê segredos ou cria chaves. **Mitigação:** papéis por recurso (D4), sem `secretAccessor` nem IAM; a credencial vive 1 h; a action `auth` fixada por SHA e só no `deploy`; o Environment com aprovação; a imagem conferida antes do push. **Residual M** (uma action comprometida dentro do job aprovado ainda implanta uma imagem; o controle é a fixação por SHA e a revisão do humano).

## 5. Plano de testes (`[QA_EVALS]`, quando houver código)
- `@trampo/ci-policy`: os casos do D6 item 6, com o `ci.yml` real sem violação; 100% nas 4 métricas; `mut_wif01.py`.
- O runbook confere o resto no Google, só por leitura e por nomes: as versões ativas, as políticas de IAM, as chaves, a condição do provedor e o digest servido.

## 6. Alternativas consideradas
- **Chave de conta de serviço como `secret` do GitHub:** recusada (credencial de longa duração num terceiro; exatamente o que o WIF evita).
- **`latest` com reimplantação manual:** recusada (o T58: a mudança chega sem revisão).
- **Segredos montados como volume:** possível, mas a API lê variáveis de ambiente no boot; o volume pede mudança de código e não muda o risco.
- **Um workflow `deploy.yml` separado, disparado por `workflow_run`:** recusado (o `workflow_run` roda com o contexto do branch padrão e complica a condição do `workflow_ref`; um job com `needs` no mesmo `ci.yml` é mais simples de provar).
- **Ficar na Fase 1:** aceitável até o beta; este ADR é a condição do portão da Fase 2 para "publicação só via CI" ([threat-model](../threat-model.md) §8) estender-se à API.

## 7. Emendas a outros documentos
- [ADR-030-hosting](ADR-030-hosting.md) D5 e D7 (§8.2): a Fase 2 é este ADR.
- [ADR-019-ci-github-actions](ADR-019-ci-github-actions.md): a exceção nomeada do job `deploy` (o D6), só depois do aval e do código.
- [threat-model](../threat-model.md): TB16 a TB18, T57 a T59 e as linhas da §9.
- *deploy-real*: a seção da Fase 2 (o que muda e a ordem), apontando para o *secret-manager-wif*.

## 8. Aceite (sessão 46, 2026-12-08, *HITL-QUEUE §HITL-056* item 1)
**Aceito pelo humano, sem condição mudada.** A Parte A do *secret-manager-wif* (os 6 segredos e a `trampo-api-run`) segue pendente e não bloqueia o código: a regra do D6 e o job `deploy` do D5 entram no código na sessão 46 (a trilha B3 do [ADR-034-phase2-opening](ADR-034-phase2-opening.md)), provados pela política com o `ci.yml` real e pelo `mut_wif01.py`. O job nunca roda em PR (o `if`), então nada toca no Google Cloud antes da Parte B, que o humano faz depois do merge; o 1º deploy pelo CI é o fecho da Parte B.

## 9. Implementação do D5 e do D6 (sessão 46, 2026-12-08; a trilha B3 do [ADR-034-phase2-opening](ADR-034-phase2-opening.md))
**O código:** a exceção nomeada em `packages/ci-policy/src/workflow-policy.ts` (o `DEPLOY_POLICY` e a regra nova `deploy_sem_portao`), o job `deploy` no `.github/workflows/ci.yml` e a saúde da revisão nova em `packages/ci-policy/src/deploy-health.ts` (com o executável `check-health.ts`). A action `google-github-actions/auth` está fixada na release **v3.0.0**, commit `7c6bc770dae815cd3e89ee6cdf493a5fab2cc093` (a tag `v3` aponta para o mesmo commit; publicada em 2025-08-28; as entradas conferidas no `action.yml` desse commit). **O que a política prova (o D6, item a item):** o `id-token: write` só no job chamado `deploy`, com `permissions` exatamente `{ contents: read, id-token: write }` (no topo e em qualquer outro job, `permissoes`; um job com outro nome que copie o `deploy` inteiro cai em quatro regras); o `if` exato do push no `master`, o `environment: production` (texto ou `{ name: production }`, nada mais) e os 5 checks em `needs` (`deploy_sem_portao`); nenhum `env` no nível do job, e o `env` de cada passo só com `GCP_PROJECT`, `GCP_REGION`, `GCP_WIF_PROVIDER` e `GCP_DEPLOY_SA`, cada um com o próprio `${{ vars.<nome> }}`; o `auth` só no `deploy`, por SHA, com as entradas **exatas** (o provedor, a conta e o projeto pelas `vars`, `create_credentials_file` e `cleanup_credentials` em `true`; `credentials_json` é `segredo`; qualquer outra entrada, como `token_format`, é `implantacao`); no `run` do `deploy`, o `gcloud` só pela lista positiva (`auth configure-docker` do registro da região; `run deploy trampo-api` com `--image` por digest do registro da região e `--region` da variável; `run services describe trampo-api` com `--region` e um `--format='value(...)'`), com as flags só na forma `--flag=valor`, sem repetir, e o `docker push` só de uma imagem do registro da região com a tag do SHA; o `docker login`, o `--push` e a reescrita de uma variável `GCP_*` são `implantacao`. Fora do `deploy`, todo `gcloud` e todo `docker push` (também `docker image push`, uma lacuna antiga fechada) continuam `implantacao`. As regras de sempre (nenhum `secrets`/`github.token`, nada de `${{ }}` no `run`, download com sha256) valem dentro do `deploy`.

**Refinamentos do desenho na implementação (`[ARCHITECT]` + `[APPSEC]`, sem aumento de superfície):**
1. **A poda das imagens sai do CI** e vira a política de limpeza do Artifact Registry (manter as 2 versões mais novas), configurada pelo humano na Parte B: o papel `artifactregistry.writer` não apaga, e dar o `repoAdmin` à `trampo-deployer` seria papel a mais. O `gcloud artifacts` fica fora da lista positiva.
2. **O projeto vem da entrada `project_id` do `auth`** (que o exporta ao `gcloud`), não de um `--project` em cada comando: a lista de flags fica menor.
3. **O log do CI é público:** o 1º passo do `deploy` mascara o projeto, o provedor e a conta (`::add-mask::`) e falha se faltar uma variável do Environment; a URL do serviço é lida e mascarada **antes** do `gcloud run deploy` (que a imprime), porque a origem do Cloud Run é o T53.
4. **A revisão servida é conferida** contra a imagem por digest (`spec.template` do serviço) antes da saúde; o digest vem do `docker inspect` depois do push e passa pela forma `sha256:` + 64 hex antes do deploy.
5. **A saúde** (`check-health.ts`): `GET /health` só da origem https, `redirect: "manual"`, 10 s por tentativa, até 3 tentativas com 5 s entre elas, corpo até 1 KiB e exatamente `{"status":"ok"}`; a saída nunca traz a URL.
6. **A imagem** é a do *deploy-real* (`<região>-docker.pkg.dev/<projeto>/trampo/api`), construída e conferida no próprio job **antes** do `auth` (o arquivo de credencial do `auth` nasce na pasta do repositório depois do `docker build`, então nunca entra no contexto da imagem).
7. **O Environment antes do merge:** o GitHub cria na hora um Environment citado por um job que não existe, **sem proteção**. Por isso o runbook pede o Environment `production` com o revisor e só o `master` **antes** do merge do PR que traz o job; mesmo sem ele, o 1º passo falha sem as variáveis (falha fechada) e o `auth` não tem provedor.

**Prova:** `@trampo/ci-policy` com **466 testes a 100%** (o `workflow-deploy.test.ts` com um caso negativo por regra do D6 item 6, o `deploy-health.test.ts` e o teste do repositório com o `ci.yml` real: a ordem dos passos, a máscara antes de tudo, a construção igual à do job `image` antes do `auth`, só `run` depois dele, a conferência do digest antes do deploy, a revisão servida e a saúde no fim); `mut_wif01.py` **58/58** (W- 38 na política, H- 10 na saúde, C- 10 no `ci.yml` real; o H-05, o teto do corpo, sobreviveu na 1ª rodada porque o corpo grande do teste também tinha uma chave a mais, e virou um corpo saudável com espaço no fim). **Residual (o T59, M, sem mudança):** a política é análise estática do texto do workflow, não um *sandbox*: um passo depois do `auth` roda código do repositório (o `check-health.ts`) com a credencial no ambiente; o controle é a revisão do diff do PR pelo humano e a aprovação de cada deploy. O job nunca roda em PR (o `if`): o 1º deploy real é o fecho da Parte B do *HITL-QUEUE §HITL-056*.

## 10. O §B0 e o merge do PR #42 (sessão 47, 2026-12-11; conferido pela API, só leitura)
**O que aconteceu:** o Environment `production` foi criado às 15:40:00 UTC, **depois** do merge do PR #42 (`ff8a91f`, 15:38:33), sem regra; o run do push no `master` (`48815863222`) criou o *deployment* às 15:41:21 e o job `deploy` rodou às 15:41:24 **sem esperar aprovação**. As regras (o dono como *Required reviewer*, `can_admins_bypass` falso, a política de branch só com o `master`) foram salvas às 15:43:52. **O desenho segurou:** o 1º passo (a máscara) falhou com "variável do Environment production ausente" (as três `vars.GCP_*` vazias: 0 variáveis e 0 segredos no Environment e no repositório), os outros 10 passos ficaram *skipped*, nenhum token do OIDC foi trocado e nada chegou ao Google Cloud; o log público mostra só os nomes das variáveis, vazios. É a falha fechada do refinamento 7 do §9, agora observada no real.

**Consequências:** (1) a ordem do §B0 ("antes do merge") continua certa e fica como lição no runbook: um Environment citado por um job nasce sem proteção; (2) o `master` ficou com o run vermelho por esse job, e até a Parte B cada merge traz o `deploy` em *Waiting*, rejeitado pelo humano; (3) o bloco "GITHUB_TOKEN Permissions" do log desse job lista só `Contents` e `Metadata`: a troca do token do OIDC (o `id-token: write` do job) só se prova no `auth` do 1º deploy (§B6), e uma falha ali é falha fechada; (4) nada muda no código nem na política. **Parte A e Parte B do *HITL-QUEUE §HITL-056*: pendentes** (o §7 do *secret-manager-wif* sem resposta).

**Sessão 48 (2026-12-11, conferido pela API, só leitura):** o run do push do merge do PR #43 no `master` (`48846355130`, `9c55c32`) parou o `deploy` em *Waiting* e o humano o **rejeitou** (a API de aprovações do run mostra `rejected` pelo dono, no Environment `production`); o job terminou sem nenhum passo executado. O Environment segue como na sessão 47: o dono como *Required reviewer*, `can_admins_bypass` falso, a política de branch só com o `master`, 0 variáveis. **Parte A e Parte B do *HITL-QUEUE §HITL-056*: pendentes.**

**Sessão 49 (2026-12-14, conferido pela API, só leitura):** o run do push do merge do PR #44 no `master` (`48864576658`, `db50f0e`) teve o `deploy` **rejeitado** pelo dono (a API de aprovações mostra `rejected` no `production`), sem nenhum passo executado. O Environment continua igual (o dono como *Required reviewer*, `can_admins_bypass` falso, só o `master`, 0 variáveis). **Parte A e Parte B do *HITL-QUEUE §HITL-056*: pendentes.**

**Sessão 50 (2026-12-14, conferido pela API, só leitura):** o run do push do merge do PR #45 no `master` (`49342247980`, `da1e639`) teve o `deploy` **rejeitado** pelo dono (`rejected` no `production`), sem nenhum passo executado. O Environment continua igual (o dono como *Required reviewer*, `can_admins_bypass` falso, só o `master`, 0 variáveis). **Parte A e Parte B do *HITL-QUEUE §HITL-056*: pendentes.**

**Sessão 51 (2026-12-15, conferido pela API, só leitura):** o run do push do merge do PR #46 no `master` (`49642686816`, `f45fc24`) teve o `deploy` **rejeitado** pelo dono (`rejected` no `production`), sem nenhum passo executado (0 passos no job). O Environment continua igual (o dono como *Required reviewer*, `can_admins_bypass` falso, só o `master`, 0 variáveis e 0 segredos). **Parte A e Parte B do *HITL-QUEUE §HITL-056*: pendentes.**

**Sessão 52 (2026-12-16, conferido pela API, só leitura):** o run do push do merge do PR #47 no `master` (`49654305377`, `257cb38`) teve o `deploy` **rejeitado** pelo dono (`rejected` no `production`), sem nenhum passo executado (0 passos no job). O Environment continua igual (o dono como *Required reviewer*, `can_admins_bypass` falso, só o `master`, 0 variáveis e 0 segredos). **Parte A e Parte B do *HITL-QUEUE §HITL-056*: pendentes.**
