---
tipo: adr
id: ADR-033
titulo: "O deploy da API sem chave guardada (Fase 2): o Cloud Run lê os 6 segredos do Secret Manager por versão fixa, com uma conta de serviço de execução que só lê os próprios segredos; o GitHub Actions publica a imagem e implanta por Workload Identity Federation, num job único do master, atrás de um Environment com aprovação do humano, sem nenhuma chave de conta de serviço"
status: proposto
aprovacao: "Desenho interno ([ARCHITECT] + [APPSEC], sem veto, 16 condições). Pede o aval do humano antes de qualquer código (a política do CI passa a aceitar id-token num job, o que é aumento de superfície) e a execução é toda do humano no Google Cloud e no GitHub (HITL-056, runbook secret-manager-wif)."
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
