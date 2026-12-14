// Política do `renovate.json` (F1-OPS-01 parte 3; emenda da sessão 49 do ADR-019, condições R-1 a R-7; T26). O Renovate
// propõe as subidas; a política garante que nenhuma delas chegue sem o atraso do pnpm, sem a revisão humana ou com um
// preset de fora. Lista fechada de chaves: o que o Renovate aceitaria e esta política não conhece é recusado.

/** Major destes só com a aprovação do humano no Dependency Dashboard, e nunca no grupo de patch e minor. */
export const CRITICAL_PACKAGES = ["zod", "jose", "fastify", "next", "wxt"] as const;
/** O `npm` lê o `package.json` e o catálogo do `pnpm-workspace.yaml`; os outros dois, as actions e o `Dockerfile`. */
export const ALLOWED_MANAGERS = ["npm", "github-actions", "dockerfile"] as const;

const TOP_KEYS = new Set([
  "$schema",
  "description",
  "enabledManagers",
  "minimumReleaseAge",
  "internalChecksFilter",
  "automerge",
  "rangeStrategy",
  "pinDigests",
  "lockFileMaintenance",
  "vulnerabilityAlerts",
  "prConcurrentLimit",
  "prHourlyLimit",
  "labels",
  "packageRules",
]);
const RULE_KEYS = new Set(["description", "matchManagers", "matchPackageNames", "matchUpdateTypes", "matchDepTypes", "groupName", "dependencyDashboardApproval", "labels"]);
const ALERT_KEYS = new Set(["enabled", "automerge", "minimumReleaseAge", "labels"]);
const LOCKFILE_KEYS = new Set(["enabled"]);
const GROUPABLE = new Set(["patch", "minor"]);
const UNIT_MINUTES: Record<string, number> = { minute: 1, hour: 60, day: 1440 };

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** O atraso do Renovate em minutos, só nas formas `N minutes`, `N hours` e `N days`; fora delas, `null`. */
export function releaseAgeMinutes(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d+) (minute|hour|day)s?$/.exec(value);
  return match === null ? null : Number(match[1]) * (UNIT_MINUTES[match[2] as string] as number);
}

function unknownKeys(object: Json, allowed: ReadonlySet<string>, prefix: string): string[] {
  return Object.keys(object)
    .filter((key) => !allowed.has(key))
    .map((key) => `chave_fora_da_lista: ${prefix}${key}`);
}

function tooShort(value: unknown, pnpmMinutes: number): boolean {
  const minutes = releaseAgeMinutes(value);
  return minutes === null || minutes < pnpmMinutes;
}

/** Uma regra que exige a aprovação do major deste pacote, sem estreitar por gerenciador nem por tipo de dependência. */
function approvesMajor(rule: Json, pkg: string): boolean {
  return (
    rule["dependencyDashboardApproval"] === true &&
    list(rule["matchUpdateTypes"]).includes("major") &&
    list(rule["matchPackageNames"]).includes(pkg) &&
    !("matchManagers" in rule) &&
    !("matchDepTypes" in rule)
  );
}

function auditRule(rule: unknown, index: number): string[] {
  const where = `packageRules[${index}]`;
  if (!isObject(rule)) return [`regra_invalida: ${where}`];
  const findings = unknownKeys(rule, RULE_KEYS, `${where}.`);
  if (rule["dependencyDashboardApproval"] === false) findings.push(`aprovacao_desligada: ${where}`);
  if ("groupName" in rule) {
    const types = list(rule["matchUpdateTypes"]);
    if (types.length === 0 || types.some((t) => typeof t !== "string" || !GROUPABLE.has(t))) findings.push(`grupo_com_major: ${where}`);
    const names = list(rule["matchPackageNames"]);
    if (CRITICAL_PACKAGES.some((pkg) => !names.includes(`!${pkg}`))) findings.push(`grupo_com_critico: ${where}`);
  }
  return findings;
}

/** Os achados (código e lugar), sem valor do arquivo. Vazio = conforme. `pnpmMinutes` é o `minimumReleaseAge` do pnpm. */
export function auditRenovateConfig(config: unknown, pnpmMinutes: number): string[] {
  if (!isObject(config)) return ["config_nao_objeto"];
  const findings = unknownKeys(config, TOP_KEYS, "");
  if (config["automerge"] !== false) findings.push("automerge_ligado: topo");
  if (tooShort(config["minimumReleaseAge"], pnpmMinutes)) findings.push("atraso_menor_que_o_pnpm: topo");
  if (config["internalChecksFilter"] !== "strict") findings.push("filtro_nao_estrito");
  if (config["rangeStrategy"] !== "pin") findings.push("faixa_nao_fixa");
  if (config["pinDigests"] !== true) findings.push("digest_nao_fixo");

  const alerts = isObject(config["vulnerabilityAlerts"]) ? config["vulnerabilityAlerts"] : {};
  findings.push(...unknownKeys(alerts, ALERT_KEYS, "vulnerabilityAlerts."));
  if (alerts["automerge"] !== false) findings.push("automerge_ligado: vulnerabilityAlerts");
  if (tooShort(alerts["minimumReleaseAge"], pnpmMinutes)) findings.push("atraso_menor_que_o_pnpm: vulnerabilityAlerts");

  const lockfile = isObject(config["lockFileMaintenance"]) ? config["lockFileMaintenance"] : {};
  findings.push(...unknownKeys(lockfile, LOCKFILE_KEYS, "lockFileMaintenance."));
  if (lockfile["enabled"] !== false) findings.push("manutencao_do_lockfile");

  const managers = list(config["enabledManagers"]);
  if (managers.length === 0) findings.push("gerenciadores_ausentes");
  for (const manager of managers) {
    if (!(ALLOWED_MANAGERS as readonly unknown[]).includes(manager)) findings.push(`gerenciador_fora_da_lista: ${String(manager)}`);
  }

  const rules = list(config["packageRules"]);
  rules.forEach((rule, index) => findings.push(...auditRule(rule, index)));
  for (const pkg of CRITICAL_PACKAGES) {
    if (!rules.some((rule) => isObject(rule) && approvesMajor(rule, pkg))) findings.push(`major_critico_sem_aprovacao: ${pkg}`);
  }
  return findings;
}
