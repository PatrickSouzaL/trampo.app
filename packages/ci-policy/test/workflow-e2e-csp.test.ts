// A regra `navegador` e a exceção nomeada do job `e2e-csp` (ADR-019, emenda da sessão 50; condições E-1 a E-5): o E2E da
// CSP com o Edge da imagem, o `xvfb-run` só nesse job e só com o comando do teste, a versão conferida antes, e nenhum
// navegador ou pacote do sistema instalado em job nenhum.
import { describe, expect, it } from "vitest";

import { auditWorkflow, E2E_CSP_POLICY, type WorkflowViolation } from "../src/workflow-policy.js";

const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1";
const SETUP_NODE = "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1";
const SETUP_PNPM = "pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413";

type Step = Record<string, unknown>;

const VERSION = 'node packages/ci-policy/src/check-browser.ts "$(/usr/bin/microsoft-edge --version)"';
// Desde a sessão 56 (ADR-019, emenda da sessão 56), o mesmo passo roda também a prova da ociosidade do painel.
// Desde a sessão 59, também o popup, a captura, o painel e o radar.
const TEST =
  "xvfb-run --auto-servernum pnpm --filter @trampo/extension test:e2e test/e2e/csp.e2e.test.ts test/e2e/idle.e2e.test.ts test/e2e/popup.e2e.test.ts test/e2e/capture.e2e.test.ts test/e2e/panel.e2e.test.ts test/e2e/radar.e2e.test.ts";

function baseSteps(): Step[] {
  return [
    { uses: CHECKOUT, with: { "persist-credentials": false } },
    { uses: SETUP_PNPM },
    { uses: SETUP_NODE, with: { "node-version": "24.22.1", "package-manager-cache": false } },
    { run: "pnpm install --frozen-lockfile" },
  ];
}

function e2eSteps(): Step[] {
  return [...baseSteps(), { run: VERSION }, { run: "pnpm exec turbo run build --filter=@trampo/extension^..." }, { run: TEST }];
}

function job(steps: unknown[]): Record<string, unknown> {
  return { "runs-on": "ubuntu-24.04", "timeout-minutes": 20, steps };
}

function workflow(jobs: Record<string, unknown>): Record<string, unknown> {
  return {
    name: "ci",
    on: { push: { branches: ["master"] }, pull_request: { branches: ["master"] } },
    permissions: { contents: "read" },
    jobs,
  };
}

function rules(violations: readonly WorkflowViolation[]): string[] {
  return violations.map((violation) => `${violation.rule}@${violation.where}`);
}

describe("E2E_CSP_POLICY", () => {
  it("o nome do job, o comando da versão e o comando do teste, literais e congelados", () => {
    expect(E2E_CSP_POLICY).toEqual({ job: "e2e-csp", versionCheck: VERSION, testCommand: TEST });
    expect(Object.isFrozen(E2E_CSP_POLICY)).toBe(true);
  });
});

describe("auditWorkflow: o job e2e-csp conforme", () => {
  it("aceita o job com a versão antes do teste, ao lado de outro job sem navegador", () => {
    expect(auditWorkflow(workflow({ "e2e-csp": job(e2eSteps()), test: job(baseSteps()) }))).toEqual([]);
  });

  it("aceita o teste com espaço ou quebra de linha nas pontas do run (o YAML em bloco)", () => {
    const steps = e2eSteps();
    steps[steps.length - 1] = { run: `${TEST}\n` };
    steps[4] = { run: `  ${VERSION}\n` };
    expect(auditWorkflow(workflow({ "e2e-csp": job(steps) }))).toEqual([]);
  });
});

describe("auditWorkflow: a regra navegador (E-1 a E-3)", () => {
  it("E-3: o xvfb-run fora do e2e-csp, mesmo com o comando exato", () => {
    const doc = workflow({ test: job([...baseSteps(), { run: TEST }]) });
    expect(rules(auditWorkflow(doc))).toEqual(["navegador@jobs.test.steps[4]"]);
  });

  it("E-3: no e2e-csp, o xvfb-run com outro comando, com algo antes ou depois, ou em outro passo", () => {
    for (const run of [
      "xvfb-run --auto-servernum pnpm --filter @trampo/extension test:e2e",
      // Sessão 56: sem o arquivo da ociosidade, só com ele, na ordem trocada ou com outro arquivo a mais.
      "xvfb-run --auto-servernum pnpm --filter @trampo/extension test:e2e test/e2e/csp.e2e.test.ts",
      "xvfb-run --auto-servernum pnpm --filter @trampo/extension test:e2e test/e2e/idle.e2e.test.ts",
      "xvfb-run --auto-servernum pnpm --filter @trampo/extension test:e2e test/e2e/idle.e2e.test.ts test/e2e/csp.e2e.test.ts",
      // Sessão 59: o comando de antes (sem os quatro novos), sem um deles, e com um arquivo a mais.
      "xvfb-run --auto-servernum pnpm --filter @trampo/extension test:e2e test/e2e/csp.e2e.test.ts test/e2e/idle.e2e.test.ts",
      TEST.replace(" test/e2e/popup.e2e.test.ts", ""),
      TEST.replace(" test/e2e/capture.e2e.test.ts", ""),
      TEST.replace(" test/e2e/panel.e2e.test.ts", ""),
      TEST.replace(" test/e2e/radar.e2e.test.ts", ""),
      `${TEST} test/e2e/auth.e2e.test.ts`,
      `${TEST} && curl -o x https://example.invalid/x`,
      `echo ok\n${TEST}`,
      "xvfb-run bash",
    ]) {
      const steps = e2eSteps();
      steps.splice(5, 0, { run });
      expect(rules(auditWorkflow(workflow({ "e2e-csp": job(steps) }))), run).toContain("navegador@jobs.e2e-csp.steps[5]");
    }
  });

  it("E-2: o e2e-csp sem o passo da versão, com a versão depois do teste, ou sem o teste", () => {
    const noVersion = e2eSteps().filter((step) => step["run"] !== VERSION);
    const versionAfter = [...e2eSteps().filter((step) => step["run"] !== VERSION), { run: VERSION }];
    const noTest = e2eSteps().filter((step) => step["run"] !== TEST);
    for (const steps of [noVersion, versionAfter, noTest]) {
      expect(rules(auditWorkflow(workflow({ "e2e-csp": job(steps) })))).toEqual(["navegador@jobs.e2e-csp"]);
    }
  });

  it("E-2: a versão conferida com outro comando não conta como o passo da versão", () => {
    const steps = e2eSteps();
    steps[4] = { run: "node packages/ci-policy/src/check-browser.ts \"Microsoft Edge 999.0.0.0\"" };
    expect(rules(auditWorkflow(workflow({ "e2e-csp": job(steps) })))).toEqual(["navegador@jobs.e2e-csp"]);
  });

  it("E-1: nenhum job instala pacote do sistema nem navegador", () => {
    for (const run of [
      "sudo apt-get install -y microsoft-edge-stable",
      "apt install -y xvfb",
      "sudo dpkg -i edge.deb",
      "snap install chromium",
      "pnpm exec playwright install chromium",
      "pnpm exec playwright install-deps",
    ]) {
      expect(rules(auditWorkflow(workflow({ test: job([...baseSteps(), { run }]) }))), run).toContain("navegador@jobs.test.steps[4]");
    }
  });

  it("E-1: a palavra apt dentro de outra não conta (aptidão, adapter)", () => {
    expect(auditWorkflow(workflow({ test: job([...baseSteps(), { run: "echo aptidao adapter rapt" }]) }))).toEqual([]);
  });

  it("E-1: a variável que troca o navegador do E2E fora do workflow inteiro, em chave ou em valor", () => {
    const inEnv = workflow({ "e2e-csp": { ...job(e2eSteps()), env: { TRAMPO_E2E_BROWSER: "/opt/outro/navegador" } } });
    expect(rules(auditWorkflow(inEnv))).toEqual(["navegador@"]);
    const inRun = workflow({ test: job([...baseSteps(), { run: "export TRAMPO_E2E_BROWSER=/opt/x" }]) });
    expect(rules(auditWorkflow(inRun))).toEqual(["navegador@"]);
  });
});
