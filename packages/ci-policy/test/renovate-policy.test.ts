// Política do renovate.json (F1-OPS-01 parte 3; emenda da sessão 49 do ADR-019, condições R-1 a R-7; T26). O teste do
// repositório confere o arquivo real contra o minimumReleaseAge do pnpm-workspace.yaml: um afrouxamento cai no pnpm test.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { parseWorkflow } from "../src/parse-workflow.js";
import { ALLOWED_MANAGERS, CRITICAL_PACKAGES, auditRenovateConfig, releaseAgeMinutes } from "../src/renovate-policy.js";

const ROOT_DIR = fileURLToPath(new URL("../../../", import.meta.url));
const PNPM_MINUTES = 4320;

/** Uma configuração conforme; cada teste muda só o que prova. */
function conforming(): Record<string, unknown> {
  return {
    $schema: "https://docs.renovatebot.com/renovate-schema.json",
    description: "exemplo",
    enabledManagers: ["npm", "github-actions", "dockerfile"],
    minimumReleaseAge: "3 days",
    internalChecksFilter: "strict",
    automerge: false,
    rangeStrategy: "pin",
    pinDigests: true,
    lockFileMaintenance: { enabled: false },
    vulnerabilityAlerts: { enabled: true, automerge: false, minimumReleaseAge: "3 days", labels: ["seguranca"] },
    prConcurrentLimit: 5,
    prHourlyLimit: 2,
    labels: ["dependencias"],
    packageRules: [
      { description: "major crítico", matchPackageNames: ["zod", "jose", "fastify", "next", "wxt"], matchUpdateTypes: ["major"], dependencyDashboardApproval: true },
      {
        description: "grupo",
        matchManagers: ["npm"],
        matchPackageNames: ["/.+/", "!zod", "!jose", "!fastify", "!next", "!wxt"],
        matchUpdateTypes: ["patch", "minor"],
        groupName: "patch e minor",
      },
    ],
  };
}

function rules(config: Record<string, unknown>): Record<string, unknown>[] {
  return config["packageRules"] as Record<string, unknown>[];
}

describe("releaseAgeMinutes", () => {
  it.each([
    ["3 days", 4320],
    ["1 day", 1440],
    ["72 hours", 4320],
    ["1 hour", 60],
    ["4320 minutes", 4320],
    ["1 minute", 1],
  ])("%s = %i minutos", (value, minutes) => {
    expect(releaseAgeMinutes(value)).toBe(minutes);
  });

  it.each([[undefined], [null], [3], ["3"], ["3 weeks"], ["três days"], [" 3 days"], ["3 days "], ["3  days"], ["-3 days"], ["3 Days"]])(
    "%s fora da forma: null",
    (value) => {
      expect(releaseAgeMinutes(value)).toBeNull();
    },
  );
});

describe("auditRenovateConfig", () => {
  it("a configuração conforme não tem achado, e as listas fechadas são as do ADR", () => {
    expect(auditRenovateConfig(conforming(), PNPM_MINUTES)).toEqual([]);
    expect(CRITICAL_PACKAGES).toEqual(["zod", "jose", "fastify", "next", "wxt"]);
    expect(ALLOWED_MANAGERS).toEqual(["npm", "github-actions", "dockerfile"]);
  });

  it.each([[null], [[]], ["{}"], [3]])("%s não é objeto: config_nao_objeto", (value) => {
    expect(auditRenovateConfig(value, PNPM_MINUTES)).toEqual(["config_nao_objeto"]);
  });

  it("R-1: chave fora da lista, no topo (o extends), nas regras, nos alertas e no lockFileMaintenance", () => {
    const config = conforming();
    config["extends"] = ["github>exemplo/preset"];
    rules(config)[1]!["automerge"] = false;
    (config["vulnerabilityAlerts"] as Record<string, unknown>)["prCreation"] = "immediate";
    (config["lockFileMaintenance"] as Record<string, unknown>)["schedule"] = ["at any time"];
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual([
      "chave_fora_da_lista: extends",
      "chave_fora_da_lista: vulnerabilityAlerts.prCreation",
      "chave_fora_da_lista: lockFileMaintenance.schedule",
      "chave_fora_da_lista: packageRules[1].automerge",
    ]);
  });

  it.each([[true], [undefined], ["false"]])("R-2: automerge %s no topo: automerge_ligado", (value) => {
    const config = conforming();
    if (value === undefined) delete config["automerge"];
    else config["automerge"] = value;
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["automerge_ligado: topo"]);
  });

  it.each([[true], [undefined]])("R-2: automerge %s nos alertas: automerge_ligado", (value) => {
    const config = conforming();
    const alerts = config["vulnerabilityAlerts"] as Record<string, unknown>;
    if (value === undefined) delete alerts["automerge"];
    else alerts["automerge"] = value;
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["automerge_ligado: vulnerabilityAlerts"]);
  });

  it("R-2 e o resto: sem os alertas, cada exigência deles acusa", () => {
    const config = conforming();
    delete config["vulnerabilityAlerts"];
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["automerge_ligado: vulnerabilityAlerts", "atraso_menor_que_o_pnpm: vulnerabilityAlerts"]);
  });

  it.each([["2 days"], ["4319 minutes"], [undefined], ["3 semanas"]])("R-3: o atraso do topo %s: atraso_menor_que_o_pnpm", (value) => {
    const config = conforming();
    if (value === undefined) delete config["minimumReleaseAge"];
    else config["minimumReleaseAge"] = value;
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["atraso_menor_que_o_pnpm: topo"]);
  });

  it("R-3: o atraso igual ou maior que o do pnpm passa; o dos alertas abaixo acusa", () => {
    const config = conforming();
    config["minimumReleaseAge"] = "4320 minutes";
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual([]);
    config["minimumReleaseAge"] = "7 days";
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual([]);
    (config["vulnerabilityAlerts"] as Record<string, unknown>)["minimumReleaseAge"] = "71 hours";
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["atraso_menor_que_o_pnpm: vulnerabilityAlerts"]);
  });

  it("R-4: o filtro, a faixa, o digest e o lockFileMaintenance", () => {
    const config = conforming();
    config["internalChecksFilter"] = "flexible";
    config["rangeStrategy"] = "auto";
    config["pinDigests"] = false;
    config["lockFileMaintenance"] = { enabled: true };
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["filtro_nao_estrito", "faixa_nao_fixa", "digest_nao_fixo", "manutencao_do_lockfile"]);
    delete config["lockFileMaintenance"];
    delete config["internalChecksFilter"];
    delete config["rangeStrategy"];
    delete config["pinDigests"];
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["filtro_nao_estrito", "faixa_nao_fixa", "digest_nao_fixo", "manutencao_do_lockfile"]);
  });

  it("R-5: gerenciador fora da lista, lista vazia ou ausente", () => {
    const config = conforming();
    config["enabledManagers"] = ["npm", "custom.regex", "nvm"];
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["gerenciador_fora_da_lista: custom.regex", "gerenciador_fora_da_lista: nvm"]);
    config["enabledManagers"] = [];
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["gerenciadores_ausentes"]);
    config["enabledManagers"] = "npm";
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["gerenciadores_ausentes"]);
    delete config["enabledManagers"];
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["gerenciadores_ausentes"]);
  });

  it("R-6: sem a regra de aprovação, cada crítico acusa", () => {
    const config = conforming();
    config["packageRules"] = [rules(config)[1]];
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(CRITICAL_PACKAGES.map((p) => `major_critico_sem_aprovacao: ${p}`));
    delete config["packageRules"];
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(CRITICAL_PACKAGES.map((p) => `major_critico_sem_aprovacao: ${p}`));
  });

  it("R-6: a regra de aprovação estreitada, sem o major, sem a aprovação ou sem o pacote não vale", () => {
    const narrowed = [
      { matchManagers: ["npm"] },
      { matchDepTypes: ["dependencies"] },
      { matchUpdateTypes: ["minor"] },
      { matchUpdateTypes: "major" },
      { dependencyDashboardApproval: "true" },
      { matchPackageNames: ["zod", "jose", "fastify", "next"] },
      { matchPackageNames: "wxt" },
    ];
    for (const change of narrowed) {
      const config = conforming();
      Object.assign(rules(config)[0]!, change);
      const findings = auditRenovateConfig(config, PNPM_MINUTES);
      expect(findings.length, JSON.stringify(change)).toBeGreaterThan(0);
      expect(findings.every((f) => f.startsWith("major_critico_sem_aprovacao: ")), JSON.stringify(change)).toBe(true);
    }
    const one = conforming();
    rules(one)[0]!["matchPackageNames"] = ["zod", "jose", "fastify", "next"];
    expect(auditRenovateConfig(one, PNPM_MINUTES)).toEqual(["major_critico_sem_aprovacao: wxt"]);
  });

  it("R-6: o major crítico aprovado em regras separadas também vale", () => {
    const config = conforming();
    config["packageRules"] = [
      ...CRITICAL_PACKAGES.map((p) => ({ matchPackageNames: [p], matchUpdateTypes: ["major", "minor"], dependencyDashboardApproval: true })),
      rules(config)[1],
    ];
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual([]);
  });

  it("R-6: uma regra que desliga a aprovação acusa", () => {
    const config = conforming();
    rules(config).push({ matchPackageNames: ["zod"], dependencyDashboardApproval: false });
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["aprovacao_desligada: packageRules[2]"]);
  });

  it("R-7: o grupo com major, sem os tipos ou com um crítico de fora acusa", () => {
    const withMajor = conforming();
    rules(withMajor)[1]!["matchUpdateTypes"] = ["patch", "minor", "major"];
    expect(auditRenovateConfig(withMajor, PNPM_MINUTES)).toEqual(["grupo_com_major: packageRules[1]"]);
    const noTypes = conforming();
    delete rules(noTypes)[1]!["matchUpdateTypes"];
    expect(auditRenovateConfig(noTypes, PNPM_MINUTES)).toEqual(["grupo_com_major: packageRules[1]"]);
    const emptyTypes = conforming();
    rules(emptyTypes)[1]!["matchUpdateTypes"] = [];
    expect(auditRenovateConfig(emptyTypes, PNPM_MINUTES)).toEqual(["grupo_com_major: packageRules[1]"]);
    const pinDigest = conforming();
    rules(pinDigest)[1]!["matchUpdateTypes"] = ["patch", "pinDigest"];
    expect(auditRenovateConfig(pinDigest, PNPM_MINUTES)).toEqual(["grupo_com_major: packageRules[1]"]);
    const withCritical = conforming();
    rules(withCritical)[1]!["matchPackageNames"] = ["/.+/", "!zod", "!jose", "!fastify", "!next"];
    expect(auditRenovateConfig(withCritical, PNPM_MINUTES)).toEqual(["grupo_com_critico: packageRules[1]"]);
    const noNames = conforming();
    delete rules(noNames)[1]!["matchPackageNames"];
    expect(auditRenovateConfig(noNames, PNPM_MINUTES)).toEqual(["grupo_com_critico: packageRules[1]"]);
  });

  it("regra que não é objeto: regra_invalida", () => {
    const config = conforming();
    rules(config).push("zod" as unknown as Record<string, unknown>, null as unknown as Record<string, unknown>);
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(["regra_invalida: packageRules[2]", "regra_invalida: packageRules[3]"]);
  });

  it("packageRules que não é lista conta como sem regras", () => {
    const config = conforming();
    config["packageRules"] = { 0: rules(config)[0] };
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual(CRITICAL_PACKAGES.map((p) => `major_critico_sem_aprovacao: ${p}`));
  });

  it("os alertas ou o lockFileMaintenance que não são objeto acusam as exigências", () => {
    const config = conforming();
    config["vulnerabilityAlerts"] = true;
    config["lockFileMaintenance"] = false;
    expect(auditRenovateConfig(config, PNPM_MINUTES)).toEqual([
      "automerge_ligado: vulnerabilityAlerts",
      "atraso_menor_que_o_pnpm: vulnerabilityAlerts",
      "manutencao_do_lockfile",
    ]);
  });
});

describe("o renovate.json do repositório", () => {
  const pnpmMinutes = (parseWorkflow(readFileSync(`${ROOT_DIR}pnpm-workspace.yaml`, "utf8"), "pnpm-workspace.yaml") as { minimumReleaseAge: unknown }).minimumReleaseAge;
  const config = JSON.parse(readFileSync(`${ROOT_DIR}renovate.json`, "utf8")) as Record<string, unknown>;

  it("o pnpm segura 3 dias, e o renovate.json espelha os 3 dias no topo e nos alertas", () => {
    expect(pnpmMinutes).toBe(PNPM_MINUTES);
    expect(config["minimumReleaseAge"]).toBe("3 days");
    expect((config["vulnerabilityAlerts"] as Record<string, unknown>)["minimumReleaseAge"]).toBe("3 days");
  });

  it("o renovate.json real não viola a política", () => {
    expect(auditRenovateConfig(config, pnpmMinutes as number)).toEqual([]);
  });
});
