// Os workflows reais do repositório (ADR-019 §3, critério 2). Roda no pnpm test, então o próprio CI
// derruba um workflow que afrouxe a política.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { parseWorkflow } from "../src/parse-workflow.js";
import { auditWorkflow, DEPLOY_POLICY, E2E_CSP_POLICY } from "../src/workflow-policy.js";

const WORKFLOWS_DIR = fileURLToPath(new URL("../../../.github/workflows/", import.meta.url));
const ROOT_DIR = fileURLToPath(new URL("../../../", import.meta.url));

const files = readdirSync(WORKFLOWS_DIR).filter((name) => /\.ya?ml$/.test(name));

function load(name: string): Record<string, unknown> {
  return parseWorkflow(readFileSync(WORKFLOWS_DIR + name, "utf8"), name) as Record<string, unknown>;
}

function runs(job: unknown): string {
  const steps = (job as { steps: Array<{ run?: string }> }).steps;
  return steps.map((step) => step.run ?? "").join("\n");
}

describe("workflows do repositório", () => {
  it("existe pelo menos o ci.yml, e todo arquivo da pasta é YAML", () => {
    expect(files).toContain("ci.yml");
    expect(readdirSync(WORKFLOWS_DIR).every((name) => /\.ya?ml$/.test(name))).toBe(true);
  });

  it.each(files)("%s não viola a política", (name) => {
    expect(auditWorkflow(load(name))).toEqual([]);
  });
});

describe("ci.yml: o que o ADR-019 D5 exige", () => {
  const ci = load("ci.yml");
  const jobs = ci["jobs"] as Record<string, unknown>;
  const env = ci["env"] as Record<string, string>;

  it("tem exatamente os jobs secrets, quality, test, db, image, deploy e e2e-csp", () => {
    expect(Object.keys(jobs).sort()).toEqual(["db", "deploy", "e2e-csp", "image", "quality", "secrets", "test"]);
  });

  it("e2e-csp (ADR-019, emendas das sessões 50, 56 e 59): a versão do Edge antes, o build das dependências, os tipos do WXT e só os seis arquivos declarados; no portão do deploy (sessão 53)", () => {
    const e2e = jobs[E2E_CSP_POLICY.job] as { steps: Array<{ run?: string }>; needs?: unknown; permissions?: unknown; env?: unknown };
    const scripts = e2e.steps.map((step) => step.run?.trim() ?? "").filter((run) => run !== "");
    // O `wxt prepare` gera o .wxt/tsconfig.json que o tsconfig da extensão estende: sem ele, o Vite do runner não
    // transforma o global-setup.ts do E2E (o 1º run do PR do 28º ciclo). Fica entre o build e o teste.
    expect(scripts).toEqual([
      "pnpm install --frozen-lockfile",
      E2E_CSP_POLICY.versionCheck,
      "pnpm exec turbo run build --filter=@trampo/extension^...",
      "pnpm --filter @trampo/extension exec wxt prepare",
      E2E_CSP_POLICY.testCommand,
    ]);
    expect(E2E_CSP_POLICY.testCommand.endsWith(" test/e2e/csp.e2e.test.ts test/e2e/idle.e2e.test.ts test/e2e/popup.e2e.test.ts test/e2e/capture.e2e.test.ts test/e2e/panel.e2e.test.ts test/e2e/radar.e2e.test.ts")).toBe(true);
    expect([e2e.needs, e2e.permissions, e2e.env]).toEqual([undefined, undefined, undefined]);
    expect((jobs["deploy"] as { needs: string[] }).needs).toContain(E2E_CSP_POLICY.job);
  });

  it("deploy (ADR-033 D5 e §11): máscaras antes de tudo, a imagem conferida como no image antes do auth, o login explícito com o token efêmero, a publicação e o deploy por digest depois, e a revisão servida conferida", () => {
    type Step = { id?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown> };
    const steps = (jobs["deploy"] as { steps: Step[] }).steps;
    // O 1º passo mascara os nomes do Google Cloud no log (o repositório é público) e falha sem eles.
    const mask = steps[0]?.run ?? "";
    for (const name of ["GCP_PROJECT", "GCP_WIF_PROVIDER", "GCP_DEPLOY_SA"]) expect(mask).toContain(`"$${name}"`);
    expect(mask).toContain('echo "::add-mask::$value"');
    expect(mask).toContain("exit 1");
    // A action por SHA (a release v3.0.0, conferida na fonte na sessão 46) com as entradas exatas da política.
    const auth = steps.findIndex((step) => step.uses?.startsWith("google-github-actions/auth@") === true);
    expect(steps[auth]?.uses).toBe("google-github-actions/auth@7c6bc770dae815cd3e89ee6cdf493a5fab2cc093");
    expect(steps[auth]?.with).toEqual(DEPLOY_POLICY.authInputs);
    expect(steps[auth]?.id).toBe(DEPLOY_POLICY.authStepId);
    // Antes do auth: exatamente a construção e a conferência do job image (gitleaks dir e check-image.ts), sem credencial.
    const beforeAuth = steps.slice(0, auth).map((step) => step.run ?? "").join("\n");
    expect(beforeAuth.endsWith(runs(jobs["image"]))).toBe(true);
    // Depois do auth: só `run`, nesta ordem.
    const after = steps.slice(auth + 1);
    expect(after.every((step) => step.uses === undefined)).toBe(true);
    const script = after.map((step) => step.run ?? "").join("\n");
    // ADR-033 §11 (condição 21): o logout no trap antes do login, o login exato antes do push, e nenhum credential helper.
    const order = [
      "trap 'docker logout \"${GCP_REGION}-docker.pkg.dev\" || true' EXIT",
      DEPLOY_POLICY.registryLogin,
      'docker push "${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT}/trampo/api:${GITHUB_SHA}"',
      '[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]',
      'echo "::add-mask::$url"',
      'gcloud run deploy trampo-api --image="${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT}/trampo/api@${digest}" --region="${GCP_REGION}" --quiet',
      '[ "$served" = "${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT}/trampo/api@${digest}" ]',
      'node packages/ci-policy/src/check-health.ts "$url"',
    ].map((text) => script.indexOf(text));
    expect(order.every((position) => position > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(script).not.toContain("configure-docker");
    // O token efêmero num único passo, o da publicação, com o login e o push (o do deploy roda código do repositório).
    const withToken = after.filter((step) => step.env?.[DEPLOY_POLICY.tokenEnv.name] !== undefined);
    expect(withToken).toHaveLength(1);
    expect(withToken[0]?.env?.[DEPLOY_POLICY.tokenEnv.name]).toBe(DEPLOY_POLICY.tokenEnv.value);
    expect(withToken[0]?.run).toContain(DEPLOY_POLICY.registryLogin);
    expect(withToken[0]?.run).toContain("docker push ");
  });

  it("image: a imagem da API construída pelo Dockerfile, o /app varrido pelo gitleaks conferido e pela política (S-5b)", () => {
    const script = runs(jobs["image"]);
    // O gitleaks é conferido antes de extrair, como no job secrets.
    expect(script.indexOf("sha256sum --check --strict")).toBeGreaterThan(-1);
    expect(script.indexOf("sha256sum")).toBeLessThan(script.indexOf("tar -xzf"));
    const build = script.indexOf("docker build --pull -f apps/api/Dockerfile -t trampo-api:ci .");
    const copy = script.indexOf('docker cp "$cid:/app" "$RUNNER_TEMP/app"');
    const scan = script.indexOf('"$RUNNER_TEMP/gitleaks" dir "$RUNNER_TEMP/app" --config .gitleaks.toml --redact --no-banner --exit-code 1');
    const check = script.indexOf('node packages/ci-policy/src/check-image.ts "$RUNNER_TEMP/app" "$RUNNER_TEMP/inspect.json"');
    expect(build).toBeGreaterThan(-1);
    expect(copy).toBeGreaterThan(build);
    expect(scan).toBeGreaterThan(copy);
    expect(check).toBeGreaterThan(copy);
    expect(script).toContain('docker image inspect trampo-api:ci > "$RUNNER_TEMP/inspect.json"');
  });

  it("o Dockerfile da API usa o Node do CI, preso por digest, e termina sem root (S-5b)", () => {
    const dockerfile = readFileSync(`${ROOT_DIR}apps/api/Dockerfile`, "utf8").replaceAll("\r\n", "\n");
    const froms = dockerfile.split("\n").filter((line) => line.startsWith("FROM "));
    expect(froms.length).toBeGreaterThanOrEqual(2);
    for (const from of froms) expect(from).toMatch(/^FROM node:24\.22\.1-bookworm-slim@sha256:[0-9a-f]{64}(?: AS build)?$/);
    const runtime = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "));
    expect(runtime).toContain("\nUSER node\n");
    expect(runtime).toContain("ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080");
    expect(runtime).not.toMatch(/\nCOPY (?!--from=build)/);
    expect(dockerfile).toContain("pnpm install --frozen-lockfile");
  });

  it("o .dockerignore é lista positiva e barra .env, teste, node_modules e dist em qualquer lugar (S-5b)", () => {
    const lines = readFileSync(`${ROOT_DIR}.dockerignore`, "utf8")
      .replaceAll("\r\n", "\n")
      .split("\n")
      .filter((text) => text !== "" && !text.startsWith("#"));
    expect(lines[0]).toBe("*");
    expect(lines.slice(-4)).toEqual(["**/.env*", "**/*.test.ts", "**/node_modules", "**/dist"]);
    for (const line of lines.slice(1, -4)) expect(line.startsWith("!")).toBe(true);
  });

  it("db: CLI fixa e conferida por sha256 antes de qualquer comando, só a pilha local e o test:db (ADR-019 D8)", () => {
    const steps = (jobs["db"] as { steps: Array<{ uses?: string; with?: Record<string, unknown>; run?: string }> }).steps;
    const setup = steps.findIndex((step) => step.uses?.startsWith("supabase/setup-cli@"));
    expect(steps[setup]?.with).toEqual({ version: "2.120.0" });
    expect(env["SUPABASE_CLI_SHA256"]).toMatch(/^[0-9a-f]{64}$/);
    expect(env["SUPABASE_GO_SHA256"]).toMatch(/^[0-9a-f]{64}$/);
    // O primeiro passo depois da action confere os dois binários e só então roda a CLI.
    const check = steps.at(setup + 1)?.run ?? "";
    expect(check.indexOf("sha256sum --check --strict")).toBeGreaterThan(-1);
    expect(check.lastIndexOf("sha256sum")).toBeLessThan(check.indexOf("supabase telemetry disable"));
    const script = runs(jobs["db"]);
    expect(script).toContain("supabase start -x ");
    expect(script).toContain("pnpm --filter @trampo/api test:db");
    // Só as três variáveis do teste saem do status: a secret e a service_role locais ficam de fora.
    expect(script).toContain("grep -E '^(API_URL|DB_URL|PUBLISHABLE_KEY)='");
  });

  it("db: as dependências da API são compiladas antes do test:db, que roda fora do turbo", () => {
    const script = runs(jobs["db"]);
    const build = script.indexOf("pnpm exec turbo run build --filter=@trampo/api^...");
    expect(build).toBeGreaterThan(script.indexOf("pnpm install --frozen-lockfile"));
    expect(build).toBeLessThan(script.indexOf("pnpm --filter @trampo/api test:db"));
  });

  it("db: a chave ES256 do GoTrue local nasce no job, antes do start (ADR-004 §4.3, emenda do 07h)", () => {
    const script = runs(jobs["db"]);
    const keygen = script.indexOf("node apps/api/test/db/support/write-signing-key.ts supabase/signing_keys.json");
    expect(keygen).toBeGreaterThan(-1);
    expect(keygen).toBeLessThan(script.indexOf("supabase start -x "));
    // Nenhum outro passo toca o arquivo da chave (nem cat, nem upload, nem cópia).
    expect(script.split("signing_keys.json").length).toBe(2);
  });

  it("db: o start deixa de fora tudo que o test:db não usa", () => {
    const start = /supabase start -x (\S+)/.exec(runs(jobs["db"]))?.[1]?.split(",") ?? [];
    expect(start.sort()).toEqual(["edge-runtime", "imgproxy", "logflare", "postgres-meta", "realtime", "storage-api", "studio", "supavisor", "vector"]);
    // F1-AUTH-01 (ADR-004 D7, emenda da sessão 38; A4): o código real do PKCE vem do fluxo de e-mail, lido no Mailpit.
    expect(start).not.toContain("mailpit");
    expect(start).not.toContain("gotrue");
    expect(start).not.toContain("postgrest");
    expect(start).not.toContain("kong");
  });

  it("secrets: histórico completo, gitleaks fixo e conferido, configuração do repositório", () => {
    const checkout = (jobs["secrets"] as { steps: Array<{ with?: Record<string, unknown> }> }).steps[0];
    expect(checkout?.with?.["fetch-depth"]).toBe(0);
    expect(env["GITLEAKS_VERSION"]).toBe("8.30.1");
    expect(env["GITLEAKS_SHA256"]).toMatch(/^[0-9a-f]{64}$/);
    const script = runs(jobs["secrets"]);
    expect(script).toContain("sha256sum --check --strict");
    expect(script).toContain("--config .gitleaks.toml --redact");
    expect(script).toContain("--exit-code 1");
    expect(script.indexOf("sha256sum")).toBeLessThan(script.indexOf("tar -xzf"));
  });

  it("quality: build, lint, typecheck e depcruise", () => {
    const script = runs(jobs["quality"]);
    expect(script).toContain("pnpm exec turbo run build lint typecheck");
    expect(script).toContain("pnpm lint:deps");
  });

  it("test: em série, num job próprio (QA-01)", () => {
    const script = runs(jobs["test"]);
    expect(script).toContain("pnpm exec turbo run test --concurrency=1");
    expect(runs(jobs["quality"])).not.toContain("turbo run test");
  });

  it("Node 24.22.1, o piso do engines (hotfix de CVE)", () => {
    for (const name of ["quality", "test", "db", "image", "deploy", "e2e-csp"]) {
      const steps = (jobs[name] as { steps: Array<{ uses?: string; with?: Record<string, unknown> }> }).steps;
      const node = steps.find((step) => step.uses?.startsWith("actions/setup-node@"));
      expect(node?.with?.["node-version"]).toBe("24.22.1");
    }
  });

  it("a configuração do gitleaks estende o padrão e não libera caminho", () => {
    const config = readFileSync(`${ROOT_DIR}.gitleaks.toml`, "utf8").replaceAll("\r\n", "\n");
    expect(config).toContain("[extend]\nuseDefault = true\n");
    const lines = config.split("\n").map((text) => text.trim());
    expect(lines.filter((text) => text.startsWith("paths"))).toEqual([]);
    for (const line of lines.filter((text) => text.startsWith("'''"))) {
      expect(line).toMatch(/^'''\^.+\$''',$/);
    }
  });
});

describe("pilha local do Supabase: espelho da produção e chave fora do git (ADR-004 §4.3 e §4.8)", () => {
  const config = readFileSync(`${ROOT_DIR}supabase/config.toml`, "utf8").replaceAll("\r\n", "\n");
  const setting = (name: string): string[] =>
    config
      .split("\n")
      .filter((line) => line.startsWith(`${name} = `))
      .map((line) => line.slice(name.length + 3));

  it("o JWT local dura 900 s, como o projeto real e o maxTokenAge do verificador (HITL-004)", () => {
    expect(setting("jwt_expiry")).toEqual(["900"]);
  });

  it("o GoTrue local assina com a chave gerada no job", () => {
    expect(setting("signing_keys_path")).toEqual(['"./signing_keys.json"']);
  });

  it("rotação do refresh com reuso de 10 s (P10) e os limites por IP do P19 (150 e 30)", () => {
    expect(setting("enable_refresh_token_rotation")).toEqual(["true"]);
    expect(setting("refresh_token_reuse_interval")).toEqual(["10"]);
    expect(setting("token_refresh")).toEqual(["150"]);
    expect(setting("sign_in_sign_ups")).toEqual(["30"]);
  });

  /** As linhas ativas (sem comentário nem branco) de cada seção do TOML, na ordem do arquivo. */
  const sections = (): Map<string, string[]> => {
    const found = new Map<string, string[]>();
    let current: string[] = [];
    for (const line of config.split("\n").map((text) => text.trim())) {
      if (line === "" || line.startsWith("#")) continue;
      const header = /^\[([\w.]+)\]$/.exec(line);
      if (header?.[1] === undefined) {
        current.push(line);
        continue;
      }
      current = [];
      found.set(header[1], current);
    }
    return found;
  };

  it("o Custom Access Token Hook está ligado na função da migration, e é o único hook de auth (F1-DB-02, ADR-026 D7)", () => {
    const all = sections();
    expect([...all.keys()].filter((name) => name.startsWith("auth.hook"))).toEqual(["auth.hook.custom_access_token"]);
    expect(all.get("auth.hook.custom_access_token")).toEqual([
      "enabled = true",
      'uri = "pg-functions://postgres/trampo_hooks/custom_access_token"',
    ]);
    // A função da URI é a que a migration cria, e o schema dela não é servido pelo PostgREST.
    const migration = readFileSync(`${ROOT_DIR}supabase/migrations/20261112210000_custom_access_token_hook.sql`, "utf8");
    expect(migration).toContain("create or replace function trampo_hooks.custom_access_token(event jsonb)");
    expect(all.get("api")).toContain('schemas = ["public", "graphql_public"]');
    // O limite nativo do GoTrue (timebox, do plano Pro) fica desligado: ligado, ele recusaria antes do hook, e o
    // job db deixaria de provar a função.
    expect(all.has("auth.sessions")).toBe(false);
  });

  it("o .gitignore barra a chave do GoTrue local e qualquer .pem", () => {
    const ignored = readFileSync(`${ROOT_DIR}.gitignore`, "utf8").replaceAll("\r\n", "\n").split("\n");
    expect(ignored).toContain("supabase/signing_keys.json");
    expect(ignored).toContain("*.pem");
  });
});

describe("parseWorkflow", () => {
  it("usa o YAML 1.2: `on` continua string", () => {
    expect(parseWorkflow("on: push\n", "x.yml")).toEqual({ on: "push" });
    expect(parseWorkflow("d: 2026-10-22\ny: yes\n", "x.yml")).toEqual({ d: "2026-10-22", y: "yes" });
  });

  it("recusa chave duplicada e tag customizada", () => {
    expect(() => parseWorkflow("a: 1\na: 2\n", "x.yml")).toThrow(/x\.yml/);
    expect(() => parseWorkflow("a: !!js/function 'function(){}'\n", "x.yml")).toThrow();
  });
});
