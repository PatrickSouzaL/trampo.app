// Política dos workflows do GitHub Actions (ADR-019 D2 a D5; threat-model T26, T27).
// Função pura: recebe o documento já lido do YAML e devolve as violações. O teste do repositório
// exige zero violação em todo arquivo de .github/workflows, então afrouxar a política derruba o CI.

export type WorkflowRule =
  | "documento"
  | "gatilho"
  | "permissoes"
  | "job"
  | "passo"
  | "runner"
  | "prazo"
  | "action_fora_da_lista"
  | "action_sem_sha"
  | "checkout_com_credencial"
  | "cache"
  | "segredo"
  | "interpolacao_em_run"
  | "instalacao_sem_lockfile"
  | "execucao_remota"
  | "download_sem_hash"
  | "versao_nao_fixa"
  | "supabase_remoto"
  | "implantacao"
  | "deploy_sem_portao"
  | "gate_de_evals_regenerado"
  | "navegador";

export interface WorkflowViolation {
  readonly rule: WorkflowRule;
  /** Caminho no documento, como `jobs.test.steps[2]`. Nunca carrega valor. */
  readonly where: string;
}

export const WORKFLOW_POLICY = Object.freeze({
  /** Gatilhos que não rodam código de PR com permissão de escrita (D2). */
  allowedEvents: Object.freeze(["push", "pull_request"]),
  /** Lista fechada de actions (D3). Action nova exige mudar a política. */
  allowedActions: Object.freeze(["actions/checkout", "actions/setup-node", "pnpm/action-setup", "supabase/setup-cli"]),
  /**
   * Subcomandos da CLI do Supabase permitidos em `run` (ADR-019 D8): só a pilha local do runner. Lista positiva,
   * então `link`, `db push`, `login`, `projects` e qualquer comando novo da CLI ficam de fora.
   */
  allowedSupabaseCommands: Object.freeze(["start", "status", "stop", "telemetry", "--version"]),
  /** Runner fixo: nunca `*-latest` nem `self-hosted` (D5). */
  allowedRunners: Object.freeze(["ubuntu-24.04"]),
  maxTimeoutMinutes: 30,
});

/**
 * A exceção nomeada e fechada do job `deploy` (ADR-033 D5 e D6; threat-model T57 a T59): o único job que pede o token
 * OIDC e fala com o Google Cloud. Ele só roda no push ao `master`, depois dos 6 checks obrigatórios do ruleset (o
 * `e2e-csp` desde a sessão 53, ADR-019), atrás do Environment com a
 * aprovação do humano, e só troca a imagem do serviço, por digest. Todo o resto da política continua valendo nele.
 */
export const DEPLOY_POLICY = Object.freeze({
  job: "deploy",
  condition: "github.event_name == 'push' && github.ref == 'refs/heads/master'",
  environment: "production",
  needs: Object.freeze(["secrets", "quality", "test", "db", "image", "e2e-csp"]),
  authAction: "google-github-actions/auth",
  /** O `id` do passo do `auth`: o login do Docker lê a saída `access_token` por ele (ADR-033 §11). */
  authStepId: "auth",
  /**
   * As entradas exatas da action: os nomes do Google Cloud vêm do Environment, nunca uma chave de conta de serviço. O
   * token de acesso nasce no próprio passo (um erro de IAM falha ali, com a causa, e não no push) e vive 10 minutos.
   */
  authInputs: Object.freeze({
    workload_identity_provider: "${{ vars.GCP_WIF_PROVIDER }}",
    service_account: "${{ vars.GCP_DEPLOY_SA }}",
    project_id: "${{ vars.GCP_PROJECT }}",
    create_credentials_file: true,
    cleanup_credentials: true,
    token_format: "access_token",
    access_token_lifetime: "600s",
  }),
  /** O `env` dos passos do deploy: só estes nomes, cada um com o valor `${{ vars.<nome> }}`. */
  stepEnv: Object.freeze(["GCP_PROJECT", "GCP_REGION", "GCP_WIF_PROVIDER", "GCP_DEPLOY_SA"]),
  /** O token efêmero do `auth`: só no `env` do passo do login, com este nome e este valor (ADR-033 §11, condição 18). */
  tokenEnv: Object.freeze({ name: "GCP_ACCESS_TOKEN", value: "${{ steps.auth.outputs.access_token }}" }),
  /**
   * A única forma do login do Docker (condição 17): o token pela entrada padrão, nunca na linha de comando; o usuário
   * fixo do Artifact Registry; o registro da região. Sem o credential helper, o Docker não cai no anônimo (o §B6).
   */
  registryLogin:
    'printf %s "$GCP_ACCESS_TOKEN" | docker login --username=oauth2accesstoken --password-stdin "${GCP_REGION}-docker.pkg.dev"',
});

/**
 * A exceção nomeada do job `e2e-csp` (ADR-019, emenda da sessão 50; condições E-1 a E-5): o E2E da CSP com o Edge da
 * imagem. O `xvfb-run` só nele e só com o comando exato do teste, e a versão do navegador conferida antes. Todo o resto
 * da política continua valendo nele. Desde a sessão 53 (HITL-063) ele é obrigatório no ruleset e o `deploy` o espera.
 * Desde a sessão 56, o mesmo passo roda também a prova da ociosidade do painel (o driver por pipe, sem depurador no SW).
 * Desde a sessão 59, também o popup, a captura, o painel e o radar: a regressão da extensão que antes só rodava na estação.
 */
export const E2E_CSP_POLICY = Object.freeze({
  job: "e2e-csp",
  versionCheck: 'node packages/ci-policy/src/check-browser.ts "$(/usr/bin/microsoft-edge --version)"',
  testCommand:
    "xvfb-run --auto-servernum pnpm --filter @trampo/extension test:e2e test/e2e/csp.e2e.test.ts test/e2e/idle.e2e.test.ts test/e2e/popup.e2e.test.ts test/e2e/capture.e2e.test.ts test/e2e/panel.e2e.test.ts test/e2e/radar.e2e.test.ts",
});

type Doc = Readonly<Record<string, unknown>>;

const USES_PATTERN = /^([\w.-]+\/[\w.-]+)@([0-9a-f]{40})$/;
const SECRET_EXPRESSION = /\$\{\{[^}]*\b(?:secrets|github\.token)\b/;
const PNPM_INSTALL = /\bpnpm\s+(?:install|i)\b/;
const OTHER_INSTALL = /\b(?:npm|yarn)\s+(?:install|i|add|ci)\b|\bpnpm\s+add\b/;
const REMOTE_EXECUTION = /\bnpx\b|\bpnpx\b|\bpnpm\s+dlx\b|\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/;
const DOWNLOAD = /\b(?:curl|wget)\b/;
const HASH_CHECK = /\bsha256sum\s+(?:--check|-c)\b/;
/**
 * O CI constrói e varre a imagem da API, mas nunca a publica nem faz deploy (ADR-030 §8.2 D7: o deploy da Fase 1 é
 * do humano, da estação). Publicar exigiria credencial no workflow, que continua sem segredo.
 */
const DEPLOYMENT = /\bdocker\s+(?:image\s+)?(?:push|login)\b|\bgcloud\b|\s--push\b/;

/**
 * Dentro do `deploy` (ADR-033 D6 item 4): o `--push` do buildx e a reescrita de uma variável do Google Cloud continuam
 * proibidos; o `gcloud` só pela lista positiva abaixo, o login do Docker só na forma exata do `registryLogin` (§11) e o
 * `docker push` só para o Artifact Registry da região, com a tag do SHA, depois desse login.
 */
const DEPLOY_FORBIDDEN = /\s--push\b|\bGCP_[A-Z_]+=/;
const LINE_CONTINUATION = /\\\n[ \t]*/g;
const DOCKER_LOGIN = /\bdocker\s+login\b/;
const DOCKER_PUSH = /\bdocker\s+(?:image\s+)?push\b/g;
const GCLOUD = /\bgcloud\b/g;
const PUSH_TARGET = /^"\$\{GCP_REGION\}-docker\.pkg\.dev\/\$\{GCP_PROJECT\}\/[a-z0-9-]+\/[a-z0-9-]+:\$\{GITHUB_SHA\}"$/;
const IMAGE_BY_DIGEST =
  /^"\$\{GCP_REGION\}-docker\.pkg\.dev\/\$\{GCP_PROJECT\}\/[a-z0-9-]+\/[a-z0-9-]+@(?:sha256:[0-9a-f]{64}|\$\{[a-z_]+\})"$/;
const REGION_VALUE = /^"\$\{GCP_REGION\}"$/;
const READ_FORMAT = /^'value\([\w.[\]]+\)'$/;

interface GcloudCommand {
  readonly path: readonly string[];
  /** O único argumento posicional aceito. */
  readonly target: string;
  /** Flag aceita → o padrão do valor (`--flag=valor`), ou `null` para a flag sem valor. */
  readonly flags: ReadonlyMap<string, RegExp | null>;
  readonly required: readonly string[];
}

/**
 * Os únicos `gcloud` do deploy: o deploy por digest e a leitura do serviço. O `auth configure-docker` saiu na sessão 54
 * (ADR-033 §11): o credential helper deixava o Docker empurrar anônimo quando a personificação falhava (o §B6).
 */
const DEPLOY_GCLOUD: readonly GcloudCommand[] = Object.freeze([
  {
    path: ["run", "deploy"],
    target: "trampo-api",
    flags: new Map([
      ["--image", IMAGE_BY_DIGEST],
      ["--region", REGION_VALUE],
      ["--quiet", null],
    ]),
    required: ["--image", "--region"],
  },
  {
    path: ["run", "services", "describe"],
    target: "trampo-api",
    flags: new Map([
      ["--region", REGION_VALUE],
      ["--format", READ_FORMAT],
    ]),
    required: ["--region"],
  },
]);
/** A versão da CLI que o `supabase/setup-cli` instala: exata, nunca `latest`, `beta` nem intervalo. */
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
const SUPABASE_COMMAND = /\bsupabase\s+(\S+)/g;
/** Qualquer marca do projeto real, em valor ou em chave (ADR-019 D8): token da CLI, senha, URL ou projeto ligado. */
const SUPABASE_REMOTE =
  /\bSUPABASE_ACCESS_TOKEN\b|\bSUPABASE_DB_PASSWORD\b|--db-url\b|--linked\b|--project-ref\b|\.supabase\.(?:co|com|in)\b/;

/**
 * O gate de evals só compara no CI (ADR-032 D5, condição 13): regenerar a linha de base ou aceitar uma queda acima de
 * 2 pp é ato local, visível no diff do PR. Vale em valor e em chave, em qualquer lugar do documento.
 */
const EVAL_GATE_UPDATE = /\bEVAL_GATE_(?:UPDATE|ACEITAR)\b/;

/** Nenhum job instala pacote do sistema nem navegador (E-1): o E2E usa o Edge que já vem na imagem. */
const SYSTEM_INSTALL = /\bapt(?:-get)?\s|\bdpkg\b|\bsnap\s+install\b|\bplaywright\s+install\b/;
const XVFB = /\bxvfb-run\b/;
/** A variável que troca o navegador do E2E (E-1): o caminho fixo da imagem, sem desvio. */
const BROWSER_OVERRIDE = /\bTRAMPO_E2E_BROWSER\b/;

function isRecord(value: unknown): value is Doc {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Toda string do documento, para a regra de segredo valer em `env`, `with` e `run`. */
function collectStrings(value: unknown, out: string[]): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, out);
  else if (isRecord(value)) for (const item of Object.values(value)) collectStrings(item, out);
  return out;
}

/** Toda chave de objeto do documento: `env: { SUPABASE_ACCESS_TOKEN: ... }` carrega a marca na chave. */
function collectKeys(value: unknown, out: string[]): string[] {
  if (Array.isArray(value)) for (const item of value) collectKeys(item, out);
  else if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      out.push(key);
      collectKeys(item, out);
    }
  }
  return out;
}

function eventNames(on: unknown): readonly string[] | null {
  if (typeof on === "string") return [on];
  if (Array.isArray(on) && on.every((item) => typeof item === "string")) return on;
  if (isRecord(on)) return Object.keys(on);
  return null;
}

function auditEvents(on: unknown, out: WorkflowViolation[]): void {
  const events = eventNames(on);
  if (events === null || events.length === 0) {
    out.push({ rule: "gatilho", where: "on" });
    return;
  }
  for (const event of events) {
    if (!WORKFLOW_POLICY.allowedEvents.includes(event)) out.push({ rule: "gatilho", where: `on.${event}` });
  }
}

/** Topo: exatamente `{ contents: read }`. */
function auditTopPermissions(permissions: unknown, out: WorkflowViolation[]): void {
  const exact = isRecord(permissions) && Object.keys(permissions).length === 1 && permissions["contents"] === "read";
  if (!exact) out.push({ rule: "permissoes", where: "permissions" });
}

/** Job: pode só restringir, nunca pedir escrita. O `deploy`: exatamente `{ contents: read, id-token: write }`. */
function auditJobPermissions(permissions: unknown, where: string, deploy: boolean, out: WorkflowViolation[]): void {
  if (deploy) {
    const exact =
      isRecord(permissions) &&
      Object.keys(permissions).length === 2 &&
      permissions["contents"] === "read" &&
      permissions["id-token"] === "write";
    if (!exact) out.push({ rule: "permissoes", where: `${where}.permissions` });
    return;
  }
  if (permissions === undefined) return;
  const readOnly =
    isRecord(permissions) && Object.values(permissions).every((level) => level === "read" || level === "none");
  if (!readOnly) out.push({ rule: "permissoes", where: `${where}.permissions` });
}

/** O portão do `deploy` (a regra `deploy_sem_portao`): o `if` exato, o Environment e os 6 checks em `needs`. */
function auditDeployGate(job: Doc, where: string, out: WorkflowViolation[]): void {
  if (job["if"] !== DEPLOY_POLICY.condition) out.push({ rule: "deploy_sem_portao", where: `${where}.if` });
  const environment = job["environment"];
  const namedOnly =
    isRecord(environment) && Object.keys(environment).length === 1 && environment["name"] === DEPLOY_POLICY.environment;
  if (environment !== DEPLOY_POLICY.environment && !namedOnly) {
    out.push({ rule: "deploy_sem_portao", where: `${where}.environment` });
  }
  const needs = job["needs"];
  const expected = [...DEPLOY_POLICY.needs].sort().join(",");
  const allChecks = Array.isArray(needs) && [...needs].sort().join(",") === expected;
  if (!allChecks) out.push({ rule: "deploy_sem_portao", where: `${where}.needs` });
  // Os valores do Google Cloud entram só pelo `env` de cada passo, conferido nome a nome.
  if (job["env"] !== undefined) out.push({ rule: "implantacao", where: `${where}.env` });
}

/** As linhas de um `run`, com as continuações juntadas e sem a indentação. */
function scriptLines(run: string): string[] {
  return run
    .replace(LINE_CONTINUATION, " ")
    .split("\n")
    .map((line) => line.trim());
}

/**
 * O `env` de um passo do deploy: só os nomes do Google Cloud, cada um com o próprio `${{ vars.<nome> }}`, e o token do
 * `auth` só no passo que tem o login exato, com o valor exato (ADR-033 §11, condição 18).
 */
function auditDeployStepEnv(env: unknown, run: unknown, where: string, out: WorkflowViolation[]): void {
  if (env === undefined) return;
  const loginStep = typeof run === "string" && scriptLines(run).includes(DEPLOY_POLICY.registryLogin);
  const allowed =
    isRecord(env) &&
    Object.entries(env).every(
      ([name, value]) =>
        (DEPLOY_POLICY.stepEnv.includes(name) && value === `\${{ vars.${name} }}`) ||
        (loginStep && name === DEPLOY_POLICY.tokenEnv.name && value === DEPLOY_POLICY.tokenEnv.value),
    );
  if (!allowed) out.push({ rule: "implantacao", where: `${where}.env` });
}

/**
 * O passo do `google-github-actions/auth`: as entradas exatamente as do ADR-033 (o token de 10 minutos do §11) e o `id`
 * que o login lê; nunca a chave de conta de serviço.
 */
function auditAuthStep(step: Doc, inputs: Doc, where: string, out: WorkflowViolation[]): void {
  if ("credentials_json" in inputs) out.push({ rule: "segredo", where });
  const expected: Doc = DEPLOY_POLICY.authInputs;
  const exact =
    Object.keys(inputs).length === Object.keys(expected).length &&
    Object.entries(expected).every(([name, value]) => inputs[name] === value);
  if (!exact || step["id"] !== DEPLOY_POLICY.authStepId) out.push({ rule: "implantacao", where });
}

function auditUses(uses: string, step: Doc, where: string, deploy: boolean, out: WorkflowViolation[]): void {
  const match = USES_PATTERN.exec(uses);
  if (match === null) {
    out.push({ rule: "action_sem_sha", where });
    return;
  }
  const action = match[1] as string;
  const inputs = isRecord(step["with"]) ? step["with"] : {};
  if (deploy && action === DEPLOY_POLICY.authAction) {
    auditAuthStep(step, inputs, where, out);
    return;
  }
  if (!WORKFLOW_POLICY.allowedActions.includes(action)) out.push({ rule: "action_fora_da_lista", where });
  if (action === "actions/checkout" && inputs["persist-credentials"] !== false) {
    out.push({ rule: "checkout_com_credencial", where });
  }
  if (action === "actions/setup-node" && (inputs["package-manager-cache"] !== false || "cache" in inputs)) {
    out.push({ rule: "cache", where });
  }
  if (action === "pnpm/action-setup") {
    if (inputs["cache"] !== undefined && inputs["cache"] !== false) out.push({ rule: "cache", where });
    if ("run_install" in inputs) out.push({ rule: "instalacao_sem_lockfile", where });
  }
  if (action === "supabase/setup-cli") {
    const version = inputs["version"];
    if (typeof version !== "string" || !EXACT_VERSION.test(version)) out.push({ rule: "versao_nao_fixa", where });
    // O token só serve para resolver `latest` na API do GitHub; com a versão fixa, nenhum token entra na action.
    if ("github-token" in inputs) out.push({ rule: "segredo", where });
  }
}

const WORD_END = new Set([";", "&", "|", ")", "\n"]);

/**
 * As palavras de um comando do shell a partir de um ponto, até o fim dele (`;`, `&`, `|`, `)` ou a quebra de linha fora
 * de aspas). As aspas ficam na palavra, para o padrão conferir o texto exato; aspas sem fechar consomem o resto.
 */
function shellWords(text: string): string[] {
  const words: string[] = [];
  let current = "";
  let quote = "";
  for (const char of text) {
    if (quote !== "") {
      current += char;
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (WORD_END.has(char)) {
      break;
    } else if (char === " " || char === "\t") {
      if (current !== "") words.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (current !== "") words.push(current);
  return words;
}

function gcloudAllowed(words: readonly string[]): boolean {
  const command = DEPLOY_GCLOUD.find((candidate) => candidate.path.every((part, index) => words[index] === part));
  if (command === undefined) return false;
  const rest = words.slice(command.path.length);
  const targets = rest.filter((word) => !word.startsWith("--"));
  if (targets.length !== 1 || targets[0] !== command.target) return false;
  const seen = new Set<string>();
  for (const word of rest.filter((item) => item.startsWith("--"))) {
    const equals = word.indexOf("=");
    const name = equals === -1 ? word : word.slice(0, equals);
    const value = equals === -1 ? null : word.slice(equals + 1);
    const pattern = command.flags.get(name);
    if (pattern === undefined || seen.has(name)) return false;
    if (pattern === null ? value !== null : value === null || !pattern.test(value)) return false;
    seen.add(name);
  }
  return command.required.every((name) => seen.has(name));
}

/**
 * O `run` do deploy: cada `gcloud` pela lista positiva; o `docker login` só na linha exata (condição 17); cada `docker
 * push` só para o registro da região e só depois do login exato, no mesmo `run` (condição 20).
 */
function deployRunAllowed(run: string): boolean {
  const script = run.replace(LINE_CONTINUATION, " ");
  if (DEPLOY_FORBIDDEN.test(script)) return false;
  if (scriptLines(run).some((line) => DOCKER_LOGIN.test(line) && line !== DEPLOY_POLICY.registryLogin)) return false;
  const login = script.indexOf(DEPLOY_POLICY.registryLogin);
  for (const match of script.matchAll(DOCKER_PUSH)) {
    // Sem o login antes, o Docker empurraria sem credencial: o erro de IAM viraria "Unauthenticated request" (o §B6).
    if (login === -1 || match.index < login) return false;
    const targets = shellWords(script.slice(match.index + match[0].length));
    if (targets.length !== 1 || !PUSH_TARGET.test(targets[0] as string)) return false;
  }
  return [...script.matchAll(GCLOUD)].every((match) => gcloudAllowed(shellWords(script.slice(match.index + match[0].length))));
}

function auditRun(run: string, where: string, deploy: boolean, e2e: boolean, out: WorkflowViolation[]): void {
  if (run.includes("${{")) out.push({ rule: "interpolacao_em_run", where });
  const exactTest = e2e && run.trim() === E2E_CSP_POLICY.testCommand;
  if (SYSTEM_INSTALL.test(run) || (XVFB.test(run) && !exactTest)) out.push({ rule: "navegador", where });
  const lines = run.split("\n");
  const unfrozen = lines.some(
    (line) => OTHER_INSTALL.test(line) || (PNPM_INSTALL.test(line) && !line.includes("--frozen-lockfile")),
  );
  if (unfrozen) out.push({ rule: "instalacao_sem_lockfile", where });
  if (REMOTE_EXECUTION.test(run)) out.push({ rule: "execucao_remota", where });
  if (DOWNLOAD.test(run) && !HASH_CHECK.test(run)) out.push({ rule: "download_sem_hash", where });
  if (deploy ? !deployRunAllowed(run) : DEPLOYMENT.test(run)) out.push({ rule: "implantacao", where });
  const commands = [...run.matchAll(SUPABASE_COMMAND)].map((match) => match[1] as string);
  if (commands.some((command) => !WORKFLOW_POLICY.allowedSupabaseCommands.includes(command))) {
    out.push({ rule: "supabase_remoto", where });
  }
}

function auditStep(step: unknown, where: string, deploy: boolean, e2e: boolean, out: WorkflowViolation[]): void {
  if (!isRecord(step)) {
    out.push({ rule: "passo", where });
    return;
  }
  const uses = step["uses"];
  const run = step["run"];
  if (typeof uses === "string" && run === undefined) auditUses(uses, step, where, deploy, out);
  else if (typeof run === "string" && uses === undefined) auditRun(run, where, deploy, e2e, out);
  else out.push({ rule: "passo", where });
  if (deploy) auditDeployStepEnv(step["env"], run, where, out);
}

function auditJob(job: unknown, name: string, out: WorkflowViolation[]): void {
  const where = `jobs.${name}`;
  const deploy = name === DEPLOY_POLICY.job;
  if (!isRecord(job) || job["uses"] !== undefined) {
    out.push({ rule: "job", where });
    return;
  }
  const runner = job["runs-on"];
  if (typeof runner !== "string" || !WORKFLOW_POLICY.allowedRunners.includes(runner)) {
    out.push({ rule: "runner", where: `${where}.runs-on` });
  }
  const timeout = job["timeout-minutes"];
  const validTimeout =
    typeof timeout === "number" &&
    Number.isInteger(timeout) &&
    timeout >= 1 &&
    timeout <= WORKFLOW_POLICY.maxTimeoutMinutes;
  if (!validTimeout) out.push({ rule: "prazo", where: `${where}.timeout-minutes` });
  auditJobPermissions(job["permissions"], where, deploy, out);
  if (deploy) auditDeployGate(job, where, out);
  const steps = job["steps"];
  if (!Array.isArray(steps) || steps.length === 0) {
    out.push({ rule: "job", where: `${where}.steps` });
    return;
  }
  const e2e = name === E2E_CSP_POLICY.job;
  steps.forEach((step, index) => auditStep(step, `${where}.steps[${index}]`, deploy, e2e, out));
  if (e2e) auditE2eOrder(steps, where, out);
}

/** No `e2e-csp`, o passo da versão do navegador existe e vem antes do passo do teste (E-2). */
function auditE2eOrder(steps: readonly unknown[], where: string, out: WorkflowViolation[]): void {
  const runs = steps.map((step) => (isRecord(step) && typeof step["run"] === "string" ? step["run"].trim() : ""));
  const version = runs.indexOf(E2E_CSP_POLICY.versionCheck);
  const test = runs.indexOf(E2E_CSP_POLICY.testCommand);
  // O teste ausente dá -1, menor que qualquer índice da versão: a mesma comparação recusa a falta e a ordem trocada.
  if (version === -1 || test < version) out.push({ rule: "navegador", where });
}

export function auditWorkflow(document: unknown): readonly WorkflowViolation[] {
  if (!isRecord(document)) return [{ rule: "documento", where: "" }];
  const out: WorkflowViolation[] = [];
  auditEvents(document["on"], out);
  auditTopPermissions(document["permissions"], out);
  const jobs = document["jobs"];
  if (!isRecord(jobs) || Object.keys(jobs).length === 0) out.push({ rule: "job", where: "jobs" });
  else for (const [name, job] of Object.entries(jobs)) auditJob(job, name, out);
  const strings = collectStrings(document, []);
  if (strings.some((text) => SECRET_EXPRESSION.test(text))) {
    out.push({ rule: "segredo", where: "" });
  }
  const keys = collectKeys(document, []);
  if ([...strings, ...keys].some((text) => SUPABASE_REMOTE.test(text))) {
    out.push({ rule: "supabase_remoto", where: "" });
  }
  if ([...strings, ...keys].some((text) => EVAL_GATE_UPDATE.test(text))) {
    out.push({ rule: "gate_de_evals_regenerado", where: "" });
  }
  if ([...strings, ...keys].some((text) => BROWSER_OVERRIDE.test(text))) {
    out.push({ rule: "navegador", where: "" });
  }
  return out;
}
