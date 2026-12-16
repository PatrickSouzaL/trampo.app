// A exceção nomeada do job `deploy` (ADR-033 D6; threat-model T57 a T59): o único job com token OIDC e com o Google
// Cloud. Cada condição tem o caso negativo; o resto da política continua valendo dentro do `deploy`.
import { describe, expect, it } from "vitest";

import { auditWorkflow, DEPLOY_POLICY, type WorkflowViolation } from "../src/workflow-policy.js";

const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1";
const SETUP_NODE = "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1";
const AUTH = "google-github-actions/auth@7c6bc770dae815cd3e89ee6cdf493a5fab2cc093";
const CONDITION = "github.event_name == 'push' && github.ref == 'refs/heads/master'";
// Os 6 checks obrigatórios do ruleset (o e2e-csp desde a sessão 53, HITL-063; ADR-019, emenda da sessão 53).
const NEEDS = ["secrets", "quality", "test", "db", "image", "e2e-csp"];

const IMAGE = '"${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT}/trampo/api';
const TAGGED = IMAGE + ':${GITHUB_SHA}"';
const BY_DIGEST = IMAGE + '@${digest}"';
const REGION = '--region="${GCP_REGION}"';

const AUTH_INPUTS = {
  workload_identity_provider: "${{ vars.GCP_WIF_PROVIDER }}",
  service_account: "${{ vars.GCP_DEPLOY_SA }}",
  project_id: "${{ vars.GCP_PROJECT }}",
  create_credentials_file: true,
  cleanup_credentials: true,
};
const GCP_ENV = { GCP_PROJECT: "${{ vars.GCP_PROJECT }}", GCP_REGION: "${{ vars.GCP_REGION }}" };

const PUBLISH = [
  "set -euo pipefail",
  'gcloud auth configure-docker "${GCP_REGION}-docker.pkg.dev" --quiet',
  "docker tag trampo-api:ci " + TAGGED,
  "docker push " + TAGGED,
].join("\n");

const DEPLOY = [
  "set -euo pipefail",
  "ref=\"$(docker inspect --format='{{index .RepoDigests 0}}' " + TAGGED + ')"',
  'digest="${ref#*@}"',
  "url=\"$(gcloud run services describe trampo-api " + REGION + " --format='value(status.url)')\"",
  "gcloud run deploy trampo-api --image=" + BY_DIGEST + " " + REGION + " --quiet",
  "served=\"$(gcloud run services describe trampo-api " + REGION + " --format='value(spec.template.spec.containers[0].image)')\"",
  'node packages/ci-policy/src/check-health.ts "$url"',
].join("\n");

type Step = Record<string, unknown>;

function steps(): Step[] {
  return [
    { run: 'echo "::add-mask::$GCP_PROJECT"', env: { GCP_PROJECT: "${{ vars.GCP_PROJECT }}" } },
    { uses: CHECKOUT, with: { "persist-credentials": false } },
    { uses: SETUP_NODE, with: { "node-version": "24.22.1", "package-manager-cache": false } },
    { run: "docker build --pull -f apps/api/Dockerfile -t trampo-api:ci ." },
    { uses: AUTH, with: { ...AUTH_INPUTS } },
    { run: PUBLISH, env: { ...GCP_ENV } },
    { run: DEPLOY, env: { ...GCP_ENV } },
  ];
}

function deployJob(extra: Record<string, unknown> = {}, jobSteps: unknown[] = steps()): Record<string, unknown> {
  return {
    needs: [...NEEDS],
    if: CONDITION,
    environment: "production",
    permissions: { contents: "read", "id-token": "write" },
    "runs-on": "ubuntu-24.04",
    "timeout-minutes": 25,
    steps: jobSteps,
    ...extra,
  };
}

function plainJob(extra: Record<string, unknown> = {}, jobSteps: unknown[] = [{ run: "echo ok" }]): Record<string, unknown> {
  return { "runs-on": "ubuntu-24.04", "timeout-minutes": 10, steps: jobSteps, ...extra };
}

function workflow(jobs: Record<string, unknown>): Record<string, unknown> {
  return {
    on: { push: { branches: ["master"] }, pull_request: { branches: ["master"] } },
    permissions: { contents: "read" },
    jobs,
  };
}

function audit(deploy: Record<string, unknown>): string[] {
  return rules(auditWorkflow(workflow({ test: plainJob(), deploy })));
}

function rules(violations: readonly WorkflowViolation[]): string[] {
  return violations.map((violation) => `${violation.rule}@${violation.where}`);
}

/** O `deploy` de referência com o passo `index` trocado. */
function withStep(index: number, step: unknown): Record<string, unknown> {
  const changed: unknown[] = steps();
  changed[index] = step;
  return deployJob({}, changed);
}

function withRun(run: string): Record<string, unknown> {
  return withStep(6, { run, env: { ...GCP_ENV } });
}

describe("deploy: o job de referência", () => {
  it("não acusa nada", () => {
    expect(audit(deployJob())).toEqual([]);
  });

  it("aceita o environment como objeto só com o nome e os needs em outra ordem", () => {
    expect(audit(deployJob({ environment: { name: "production" } }))).toEqual([]);
    expect(audit(deployJob({ needs: [...NEEDS].reverse() }))).toEqual([]);
  });

  it("expõe a exceção congelada, com os valores literais do ADR-033", () => {
    expect(Object.isFrozen(DEPLOY_POLICY)).toBe(true);
    expect(DEPLOY_POLICY.job).toBe("deploy");
    expect(DEPLOY_POLICY.condition).toBe(CONDITION);
    expect(DEPLOY_POLICY.environment).toBe("production");
    expect(DEPLOY_POLICY.needs).toEqual(NEEDS);
    expect(DEPLOY_POLICY.authAction).toBe("google-github-actions/auth");
    expect(DEPLOY_POLICY.authInputs).toEqual(AUTH_INPUTS);
    expect(DEPLOY_POLICY.stepEnv).toEqual(["GCP_PROJECT", "GCP_REGION", "GCP_WIF_PROVIDER", "GCP_DEPLOY_SA"]);
    for (const list of [DEPLOY_POLICY.needs, DEPLOY_POLICY.authInputs, DEPLOY_POLICY.stepEnv]) {
      expect(Object.isFrozen(list)).toBe(true);
    }
  });
});

describe("deploy: o id-token só no job deploy (condição 10)", () => {
  it("recusa o id-token no job test e no topo", () => {
    const test = plainJob({ permissions: { contents: "read", "id-token": "write" } });
    expect(rules(auditWorkflow(workflow({ test, deploy: deployJob() })))).toEqual(["permissoes@jobs.test.permissions"]);
    const top = { ...workflow({ deploy: deployJob() }), permissions: { contents: "read", "id-token": "write" } };
    expect(rules(auditWorkflow(top))).toEqual(["permissoes@permissions"]);
  });

  it("recusa um job com outro nome que copie o deploy inteiro", () => {
    expect(rules(auditWorkflow(workflow({ release: deployJob() })))).toEqual([
      "permissoes@jobs.release.permissions",
      "action_fora_da_lista@jobs.release.steps[4]",
      "implantacao@jobs.release.steps[5]",
      "implantacao@jobs.release.steps[6]",
    ]);
  });

  it.each([
    ["ausentes", undefined],
    ["só leitura", { contents: "read" }],
    ["com uma chave a mais", { contents: "read", "id-token": "write", packages: "read" }],
    ["com escrita no conteúdo", { contents: "write", "id-token": "write" }],
    ["com id-token só de leitura", { contents: "read", "id-token": "read" }],
    ["write-all", "write-all"],
  ])("recusa as permissões do deploy %s", (_label, permissions) => {
    expect(audit(deployJob({ permissions }))).toEqual(["permissoes@jobs.deploy.permissions"]);
  });
});

describe("deploy: o portão (deploy_sem_portao, condição 11)", () => {
  it.each([
    ["sem if", undefined],
    ["no pull_request", "github.event_name == 'pull_request'"],
    ["em qualquer branch", "github.event_name == 'push'"],
    ["com a expressão entre chaves", "${{ github.event_name == 'push' && github.ref == 'refs/heads/master' }}"],
    ["com always()", "always() && github.event_name == 'push' && github.ref == 'refs/heads/master'"],
  ])("recusa o if %s", (_label, condition) => {
    expect(audit(deployJob({ if: condition }))).toEqual(["deploy_sem_portao@jobs.deploy.if"]);
  });

  it.each([
    ["ausente", undefined],
    ["outro nome", "staging"],
    ["objeto com url", { name: "production", url: "https://example.test" }],
    ["objeto com outro nome", { name: "prod" }],
    ["lista", ["production"]],
  ])("recusa o environment %s", (_label, environment) => {
    expect(audit(deployJob({ environment }))).toEqual(["deploy_sem_portao@jobs.deploy.environment"]);
  });

  it.each([
    ["ausente", undefined],
    ["sem o db", ["secrets", "quality", "test", "image", "e2e-csp"]],
    ["sem o image", ["secrets", "quality", "test", "db", "e2e-csp"]],
    ["sem o e2e-csp (os 5 de antes da sessão 53)", ["secrets", "quality", "test", "db", "image"]],
    ["com um repetido no lugar de outro", ["secrets", "quality", "test", "db", "db", "e2e-csp"]],
    ["com um a mais", [...NEEDS, "extra"]],
    ["como texto", "secrets"],
  ])("recusa os needs %s", (_label, needs) => {
    expect(audit(deployJob({ needs }))).toEqual(["deploy_sem_portao@jobs.deploy.needs"]);
  });
});

describe("deploy: a action de autenticação (condições 10 e 14)", () => {
  it("recusa o auth fora do job deploy (no image)", () => {
    const image = plainJob({}, [{ uses: AUTH, with: { ...AUTH_INPUTS } }]);
    expect(rules(auditWorkflow(workflow({ image, deploy: deployJob() })))).toEqual(["action_fora_da_lista@jobs.image.steps[0]"]);
  });

  it("recusa o auth por tag", () => {
    expect(audit(withStep(4, { uses: "google-github-actions/auth@v3", with: { ...AUTH_INPUTS } }))).toEqual([
      "action_sem_sha@jobs.deploy.steps[4]",
    ]);
  });

  it("recusa a chave de conta de serviço (credentials_json) como segredo", () => {
    const step = { uses: AUTH, with: { ...AUTH_INPUTS, credentials_json: "x" } };
    expect(audit(withStep(4, step))).toEqual(["segredo@jobs.deploy.steps[4]", "implantacao@jobs.deploy.steps[4]"]);
  });

  it.each([
    ["sem with", undefined],
    ["sem o provedor", { ...AUTH_INPUTS, workload_identity_provider: undefined }],
    ["com o provedor literal", { ...AUTH_INPUTS, workload_identity_provider: "projects/1/locations/global/workloadIdentityPools/x/providers/y" }],
    ["com outra conta", { ...AUTH_INPUTS, service_account: "${{ vars.OUTRA_SA }}" }],
    ["com o token de acesso exportado", { ...AUTH_INPUTS, token_format: "access_token" }],
    ["sem limpar a credencial", { ...AUTH_INPUTS, cleanup_credentials: false }],
    ["com o booleano em texto", { ...AUTH_INPUTS, create_credentials_file: "true" }],
    ["com uma entrada a mais", { ...AUTH_INPUTS, audience: "x" }],
  ])("recusa as entradas do auth %s", (_label, inputs) => {
    const step = inputs === undefined ? { uses: AUTH } : { uses: AUTH, with: JSON.parse(JSON.stringify(inputs)) as unknown };
    expect(audit(withStep(4, step))).toEqual(["implantacao@jobs.deploy.steps[4]"]);
  });
});

describe("deploy: o env dos passos (só os nomes do Google Cloud, por vars)", () => {
  it.each([
    ["um nome fora da lista", { ...GCP_ENV, OUTRA: "${{ vars.OUTRA }}" }],
    ["o valor literal", { ...GCP_ENV, GCP_REGION: "us-east4" }],
    ["o valor de outra variável", { ...GCP_ENV, GCP_REGION: "${{ vars.GCP_PROJECT }}" }],
    ["uma lista", ["GCP_REGION"]],
  ])("recusa %s", (_label, env) => {
    expect(audit(withStep(6, { run: DEPLOY, env }))).toEqual(["implantacao@jobs.deploy.steps[6].env"]);
  });

  it("recusa o env no nível do job deploy", () => {
    expect(audit(deployJob({ env: { ...GCP_ENV } }))).toEqual(["implantacao@jobs.deploy.env"]);
  });

  it("recusa o segredo no env do deploy (a regra de sempre)", () => {
    expect(audit(withStep(6, { run: DEPLOY, env: { ...GCP_ENV, GCP_DEPLOY_SA: "${{ secrets.SA }}" } }))).toEqual([
      "implantacao@jobs.deploy.steps[6].env",
      "segredo@",
    ]);
  });
});

describe("deploy: o gcloud e o docker push (condição 12)", () => {
  it.each([
    ["--set-secrets", "gcloud run deploy trampo-api --image=" + BY_DIGEST + " " + REGION + " --set-secrets=A=b:1"],
    ["--update-secrets", "gcloud run deploy trampo-api --image=" + BY_DIGEST + " " + REGION + " --update-secrets=A=b:2"],
    ["--set-env-vars", "gcloud run deploy trampo-api --image=" + BY_DIGEST + " " + REGION + " --set-env-vars=A=1"],
    ["--update-env-vars", "gcloud run deploy trampo-api --image=" + BY_DIGEST + " " + REGION + " --update-env-vars=A=1"],
    ["--service-account", "gcloud run deploy trampo-api --image=" + BY_DIGEST + " " + REGION + " --service-account=x"],
    ["--allow-unauthenticated", "gcloud run deploy trampo-api --image=" + BY_DIGEST + " " + REGION + " --allow-unauthenticated"],
    ["a imagem por tag", "gcloud run deploy trampo-api --image=" + TAGGED + " " + REGION],
    ["a imagem latest", "gcloud run deploy trampo-api --image=" + IMAGE + ':latest" ' + REGION],
    ["a imagem de outro registro", 'gcloud run deploy trampo-api --image="docker.io/x/y@${digest}" ' + REGION],
    ["sem a imagem", "gcloud run deploy trampo-api " + REGION],
    ["sem a região", "gcloud run deploy trampo-api --image=" + BY_DIGEST],
    ["a região literal", "gcloud run deploy trampo-api --image=" + BY_DIGEST + ' --region="us-east4"'],
    ["a flag com espaço no lugar do igual", 'gcloud run deploy trampo-api --image ' + BY_DIGEST + " " + REGION],
    ["a flag repetida", "gcloud run deploy trampo-api --image=" + BY_DIGEST + " " + REGION + " " + REGION],
    ["a --quiet com valor", "gcloud run deploy trampo-api --image=" + BY_DIGEST + " " + REGION + " --quiet=true"],
    ["outro serviço", "gcloud run deploy outro --image=" + BY_DIGEST + " " + REGION],
    ["dois serviços", "gcloud run deploy trampo-api outro --image=" + BY_DIGEST + " " + REGION],
    ["a flag antes do subcomando", "gcloud --project=x run deploy trampo-api --image=" + BY_DIGEST + " " + REGION],
    ["um subcomando vizinho do deploy", "gcloud run update trampo-api --image=" + BY_DIGEST + " " + REGION],
    ["gcloud iam", "gcloud iam service-accounts keys create k.json --iam-account=x"],
    ["gcloud projects add-iam-policy-binding", "gcloud projects add-iam-policy-binding x --member=y --role=z"],
    ["gcloud secrets", "gcloud secrets versions access 1 --secret=x"],
    ["gcloud run services update", "gcloud run services update trampo-api " + REGION + " --image=" + BY_DIGEST],
    ["gcloud run services delete", "gcloud run services delete trampo-api " + REGION],
    ["o describe com outro formato", "gcloud run services describe trampo-api " + REGION + " --format=json"],
    ["o configure-docker de outro host", 'gcloud auth configure-docker "docker.io" --quiet'],
    ["gcloud auth print-access-token", "gcloud auth print-access-token"],
    ["gcloud sem subcomando", "command -v gcloud"],
    ["gcloud depois de um ;", "echo ok; gcloud iam roles list"],
    ["gcloud com o argumento numa linha continuada", "gcloud run deploy trampo-api \\\n  --image=" + BY_DIGEST + " \\\n  " + REGION + " \\\n  --set-secrets=A=b:1"],
    ["o push para outro host", 'docker push "docker.io/x/trampo-api:${GITHUB_SHA}"'],
    ["o push de outro projeto", 'docker push "${GCP_REGION}-docker.pkg.dev/outro/trampo/api:${GITHUB_SHA}"'],
    ["o push de uma tag que não é o SHA", "docker push " + IMAGE + ':latest"'],
    ["o push sem aspas", "docker push ${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT}/trampo/api:${GITHUB_SHA}"],
    ["o push de duas imagens", "docker push " + TAGGED + " " + TAGGED],
    ["o push pelo docker image push", 'docker image push "docker.io/x/y:1"'],
    ["o docker login", "docker login -u x --password-stdin"],
    ["o buildx com --push", "docker buildx build --push -t x ."],
    ["uma variável do Google Cloud reescrita", 'GCP_REGION="evil.example/x"\ndocker push ' + TAGGED],
    ["uma variável do Google Cloud exportada", "export GCP_PROJECT=outro"],
  ])("recusa %s", (_label, run) => {
    expect(audit(withRun(run))).toEqual(["implantacao@jobs.deploy.steps[6]"]);
  });

  it("aceita o describe com a URL, o configure-docker do registro da região e as linhas continuadas", () => {
    const run = "gcloud run deploy trampo-api \\\n  --image=" + BY_DIGEST + " \\\n  " + REGION + " \\\n  --quiet";
    expect(audit(withRun(run))).toEqual([]);
    expect(audit(withRun("gcloud run deploy trampo-api\t--image=" + IMAGE + "@sha256:" + "a".repeat(64) + '" ' + REGION))).toEqual([]);
  });

  it("aceita aspas simples e duplas com espaço dentro sem quebrar a palavra", () => {
    const run = "x=\"$(gcloud run services describe trampo-api " + REGION + " --format='value(status.url)')\" && echo 'a b'";
    expect(audit(withRun(run))).toEqual([]);
    expect(audit(withRun('gcloud auth configure-docker "${GCP_REGION}-docker.pkg.dev" --quiet; echo ok | cat'))).toEqual([]);
  });

  it("recusa aspas sem fechar", () => {
    expect(audit(withRun("gcloud run services describe trampo-api " + REGION + " --format='value(status.url)"))).toEqual([
      "implantacao@jobs.deploy.steps[6]",
    ]);
  });

  it("continua recusando ${{ }} no run e download sem hash dentro do deploy", () => {
    expect(audit(withRun("echo ${{ vars.GCP_REGION }}"))).toEqual(["interpolacao_em_run@jobs.deploy.steps[6]"]);
    expect(audit(withRun("curl -o a https://example.test/a"))).toEqual(["download_sem_hash@jobs.deploy.steps[6]"]);
  });

  it("fora do deploy, todo gcloud e todo push continuam implantacao", () => {
    for (const run of ["gcloud auth configure-docker \"${GCP_REGION}-docker.pkg.dev\" --quiet", "docker push " + TAGGED, 'docker image push "x:1"']) {
      expect(rules(auditWorkflow(workflow({ test: plainJob({}, [{ run }]), deploy: deployJob() })))).toEqual([
        "implantacao@jobs.test.steps[0]",
      ]);
    }
  });
});
