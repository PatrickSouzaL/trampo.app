// Política da imagem da API (S-5b; ADR-030 D7 e condição 8; emenda da sessão 36). O job `image` do ci.yml constrói a
// imagem, exporta o /app e o `docker image inspect` e chama o check-image.ts, que usa este arquivo. O gitleaks conferido
// varre o mesmo diretório atrás de segredo; aqui ficam as regras de forma:
// - o usuário não é root (nem o padrão vazio, que é root);
// - no topo do /app, só o dist, o node_modules e o package.json, e os três existem (com o dist/main.js);
// - nenhum .env em lugar nenhum, nenhum material de chave;
// - nenhum arquivo de teste do projeto (o dist e os pacotes @trampo; o teste que um pacote de terceiros publica não é
//   código do projeto);
// - nenhum pacote de desenvolvimento (o minimatch, o ESLint, o TypeScript, o Vitest e os tipos), pela lista de pacotes.
// Roda direto no Node, sem build: só módulos `node:` e tipos apagáveis. A saída diz só a regra e o caminho.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type ImageRule =
  | "usuario_root"
  | "fora_da_lista"
  | "incompleta"
  | "arquivo_env"
  | "arquivo_de_teste"
  | "material_de_chave"
  | "pacote_proibido";

export interface ImageViolation {
  readonly rule: ImageRule;
  /** O caminho relativo ao /app, o nome do pacote ou o campo do inspect. Nunca um conteúdo. */
  readonly where: string;
}

export interface ImageFacts {
  /** O `Config.User` do `docker image inspect`. */
  readonly user: string;
  /** Caminhos relativos ao /app, com `/`: arquivos, diretórios e links. */
  readonly entries: readonly string[];
}

export const IMAGE_POLICY = Object.freeze({
  topLevel: Object.freeze(["dist", "node_modules", "package.json"]),
  required: Object.freeze(["dist", "dist/main.js", "node_modules", "package.json"]),
  forbiddenPackages: Object.freeze([
    "minimatch",
    "eslint",
    "typescript",
    "typescript-eslint",
    "vitest",
    "vite",
    "fast-check",
    "turbo",
    "dependency-cruiser",
    "playwright-core",
    "js-yaml",
    "@trampo/config",
    "@trampo/ci-policy",
  ]),
  forbiddenPrefixes: Object.freeze(["@types/", "@vitest/", "@typescript-eslint/", "@eslint/", "eslint-plugin-", "eslint-config-"]),
});

const ROOT_USER = /^(?:root|0)?(?::.*)?$/;
const TEST_SEGMENTS: ReadonlySet<string> = new Set(["test", "tests", "__tests__"]);
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const KEY_FILE = /\.(?:pem|key|p12|pfx)$|^(?:signing_keys\.json|id_rsa|id_ecdsa|id_ed25519)$/;

/** Os pacotes que o caminho atravessa, na ordem (`node_modules/<nome>` ou `node_modules/@escopo/<nome>`). */
function packagesOf(segments: readonly string[]): string[] {
  const names: string[] = [];
  segments.forEach((segment, index) => {
    if (segment !== "node_modules") return;
    const [first, second] = segments.slice(index + 1, index + 3);
    if (first === undefined || first.startsWith(".")) return;
    if (!first.startsWith("@")) names.push(first);
    else if (second !== undefined) names.push(`${first}/${second}`);
  });
  return names;
}

function isForbidden(name: string): boolean {
  return IMAGE_POLICY.forbiddenPackages.includes(name) || IMAGE_POLICY.forbiddenPrefixes.some((prefix) => name.startsWith(prefix));
}

export function auditImage(facts: ImageFacts): readonly ImageViolation[] {
  const out: ImageViolation[] = [];
  if (ROOT_USER.test(facts.user)) out.push({ rule: "usuario_root", where: "Config.User" });
  const present = new Set(facts.entries);
  for (const required of IMAGE_POLICY.required) {
    if (!present.has(required)) out.push({ rule: "incompleta", where: required });
  }
  const outside = new Set<string>();
  const forbidden = new Set<string>();
  for (const entry of facts.entries) {
    const segments = entry.split("/");
    const slash = entry.indexOf("/");
    const top = slash === -1 ? entry : entry.slice(0, slash);
    if (!IMAGE_POLICY.topLevel.includes(top)) outside.add(top);
    const name = entry.slice(entry.lastIndexOf("/") + 1);
    if (segments.some((segment) => segment.startsWith(".env"))) out.push({ rule: "arquivo_env", where: entry });
    if (KEY_FILE.test(name)) out.push({ rule: "material_de_chave", where: entry });
    const packages = packagesOf(segments);
    const owner = packages.at(-1);
    const ours = owner === undefined || owner.startsWith("@trampo/");
    if (ours && (TEST_FILE.test(name) || segments.some((segment) => TEST_SEGMENTS.has(segment)))) {
      out.push({ rule: "arquivo_de_teste", where: entry });
    }
    for (const pkg of packages) if (isForbidden(pkg)) forbidden.add(pkg);
  }
  for (const top of outside) out.push({ rule: "fora_da_lista", where: top });
  for (const pkg of forbidden) out.push({ rule: "pacote_proibido", where: pkg });
  return out;
}

/** Todas as entradas do diretório, com `/`. Um link simbólico é uma entrada, e não é seguido. */
export function listImageEntries(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    out.push(rel);
    if (entry.isDirectory() && !entry.isSymbolicLink()) out.push(...listImageEntries(join(dir, entry.name), rel));
  }
  return out;
}

function inspectUser(raw: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 1) return null;
  const first: unknown = parsed[0];
  const config: unknown = typeof first === "object" && first !== null ? (first as { Config?: unknown }).Config : undefined;
  const user: unknown = typeof config === "object" && config !== null ? (config as { User?: unknown }).User : undefined;
  return typeof user === "string" ? user : null;
}

/** O executável: 0 conforme, 1 com violação, 2 com uso ou entrada errados. */
export function runImageCheck(args: readonly string[], write: (line: string) => void): number {
  const [dir, inspectPath] = args;
  if (args.length !== 2 || dir === undefined || inspectPath === undefined) {
    write("uso: check-image.ts <diretório /app exportado> <docker image inspect.json>");
    return 2;
  }
  const user = inspectUser(readFileSync(inspectPath, "utf8"));
  if (user === null) {
    write("inspect fora da forma");
    return 2;
  }
  let entries: string[];
  try {
    entries = listImageEntries(dir);
  } catch {
    write("diretório da imagem ilegível");
    return 2;
  }
  const violations = auditImage({ user, entries });
  for (const violation of violations) write(`VIOLAÇÃO ${violation.rule} ${violation.where}`);
  if (violations.length > 0) return 1;
  write(`imagem conforme: ${String(entries.length)} entradas, usuário não-root`);
  return 0;
}
