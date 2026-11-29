// A política da imagem da API (S-5b; ADR-030 D7 e condição 8): o que o job `image` confere no sistema de arquivos
// exportado do /app e no `docker image inspect`. Cada regra tem o caso negativo, e o executável roda de verdade no
// Node, como no CI (tipo apagável, sem build).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { IMAGE_POLICY, auditImage, listImageEntries, runImageCheck, type ImageViolation } from "../src/image-policy.js";

const CLEAN = [
  "package.json",
  "dist",
  "dist/main.js",
  "dist/main.js.map",
  "node_modules",
  "node_modules/fastify",
  "node_modules/@trampo",
  "node_modules/@trampo/contracts",
  "node_modules/.pnpm/@trampo+contracts@file+packages+contracts/node_modules/@trampo/contracts/dist/index.js",
  "node_modules/.pnpm/fastify@5.12.7/node_modules/fastify/fastify.js",
  // Teste publicado por um pacote de terceiros: não é código do projeto.
  "node_modules/.pnpm/sonic-boom@4.2.1/node_modules/sonic-boom/test/sync.test.js",
];

const rules = (violations: readonly ImageViolation[]) => violations.map((v) => `${v.rule} ${v.where}`);

describe("auditImage", () => {
  it("a imagem limpa, com o usuário node, não viola nada", () => {
    expect(auditImage({ user: "node", entries: CLEAN })).toEqual([]);
    expect(auditImage({ user: "1000:1000", entries: CLEAN })).toEqual([]);
  });

  it.each(["", "root", "0", "0:0", "root:root", "0:1000", "root:node"])("o usuário %j é root (ou o padrão, que é root)", (user) => {
    expect(rules(auditImage({ user, entries: CLEAN }))).toEqual(["usuario_root Config.User"]);
  });

  it.each(["src", "src/main.ts", "test", "tsconfig.json", ".npmrc", "Dockerfile"])("%j fora da lista do topo (dist, node_modules, package.json)", (entry) => {
    expect(rules(auditImage({ user: "node", entries: [...CLEAN, entry] }))).toContain(`fora_da_lista ${entry.split("/")[0] ?? ""}`);
  });

  it.each([".env", "dist/.env.production", "node_modules/.pnpm/x@1/node_modules/x/.env.example", ".envrc"])("%j é um .env, em qualquer lugar", (entry) => {
    expect(rules(auditImage({ user: "node", entries: [...CLEAN, entry] }))).toContain(`arquivo_env ${entry}`);
  });

  it.each([
    "dist/client-ip.test.js",
    "dist/a.spec.js",
    "dist/test/support.js",
    "dist/__tests__/x.js",
    "node_modules/@trampo/contracts/test/x.js",
    "node_modules/.pnpm/@trampo+contracts@file+packages+contracts/node_modules/@trampo/contracts/dist/limits.test.js",
  ])("%j é arquivo de teste do projeto", (entry) => {
    expect(rules(auditImage({ user: "node", entries: [...CLEAN, entry] }))).toContain(`arquivo_de_teste ${entry}`);
  });

  it.each(["dist/x.pem", "dist/signing_keys.json", "node_modules/.pnpm/a@1/node_modules/a/key.pem", "dist/id_ed25519"])("%j é material de chave", (entry) => {
    expect(rules(auditImage({ user: "node", entries: [...CLEAN, entry] }))).toContain(`material_de_chave ${entry}`);
  });

  it.each([
    ["node_modules/.pnpm/minimatch@10.2.6/node_modules/minimatch", "minimatch"],
    ["node_modules/eslint", "eslint"],
    ["node_modules/.pnpm/typescript@5.9.3/node_modules/typescript", "typescript"],
    ["node_modules/.pnpm/vitest@5.0.5/node_modules/vitest", "vitest"],
    ["node_modules/@vitest/coverage-v8", "@vitest/coverage-v8"],
    ["node_modules/@types/node", "@types/node"],
    ["node_modules/@typescript-eslint/parser", "@typescript-eslint/parser"],
    ["node_modules/eslint-plugin-regexp", "eslint-plugin-regexp"],
    ["node_modules/.pnpm/x@1/node_modules/fast-check", "fast-check"],
    ["node_modules/@trampo/config", "@trampo/config"],
    // Aninhado sob um pacote permitido: vale todo pacote do caminho, não só o primeiro.
    ["node_modules/fastify/node_modules/minimatch", "minimatch"],
  ])("%j é pacote proibido (%s)", (entry, name) => {
    expect(rules(auditImage({ user: "node", entries: [...CLEAN, entry] }))).toContain(`pacote_proibido ${name}`);
  });

  it("o mesmo pacote proibido em vários lugares aparece uma vez", () => {
    const entries = [...CLEAN, "node_modules/eslint", "node_modules/.pnpm/eslint@9/node_modules/eslint"];
    expect(rules(auditImage({ user: "node", entries })).filter((r) => r.startsWith("pacote_proibido"))).toEqual(["pacote_proibido eslint"]);
  });

  it("sem o dist, o node_modules ou o package.json, falta peça", () => {
    expect(rules(auditImage({ user: "node", entries: ["dist", "dist/main.js"] }))).toEqual(["incompleta node_modules", "incompleta package.json"]);
    expect(rules(auditImage({ user: "node", entries: ["node_modules", "package.json"] }))).toEqual(["incompleta dist", "incompleta dist/main.js"]);
  });

  it("a lista proibida prende o minimatch, o ESLint e o TypeScript (o pedido da S-5b)", () => {
    for (const name of ["minimatch", "eslint", "typescript"]) expect(IMAGE_POLICY.forbiddenPackages).toContain(name);
  });
});

describe("listImageEntries e runImageCheck (o executável do job image)", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  function fixture(files: readonly string[], user = "node") {
    root = mkdtempSync(join(tmpdir(), "imagem-"));
    const app = join(root, "app");
    for (const file of files) {
      mkdirSync(dirname(join(app, file)), { recursive: true });
      writeFileSync(join(app, file), "x");
    }
    const inspect = join(root, "inspect.json");
    writeFileSync(inspect, JSON.stringify([{ Config: { User: user, Env: ["PATH=/usr/bin"] } }]));
    return { app, inspect };
  }

  const GOOD = ["package.json", "dist/main.js", "node_modules/fastify/fastify.js"];

  it("lista arquivos e diretórios com /, e um link simbólico como entrada, sem segui-lo", () => {
    const { app } = fixture(GOOD);
    symlinkSync(join(app, "dist"), join(app, "node_modules", "atalho"), "junction");
    const entries = listImageEntries(app);
    expect(entries).toEqual(expect.arrayContaining(["package.json", "dist", "dist/main.js", "node_modules/fastify/fastify.js", "node_modules/atalho"]));
    expect(entries).not.toContain("node_modules/atalho/main.js");
  });

  it("imagem limpa: código 0 e nenhuma linha de violação", () => {
    const { app, inspect } = fixture(GOOD);
    const out: string[] = [];
    expect(runImageCheck([app, inspect], (line) => out.push(line))).toBe(0);
    expect(out).toEqual([`imagem conforme: ${String(listImageEntries(app).length)} entradas, usuário não-root`]);
  });

  it("com violação: código 1, uma linha por violação, só a regra e o caminho (nunca o conteúdo)", () => {
    const { app, inspect } = fixture([...GOOD, "dist/.env"], "root");
    const out: string[] = [];
    expect(runImageCheck([app, inspect], (line) => out.push(line))).toBe(1);
    expect(out).toEqual(["VIOLAÇÃO usuario_root Config.User", "VIOLAÇÃO arquivo_env dist/.env"]);
  });

  it.each<[string, string[]]>([
    ["sem argumentos", []],
    ["um só", ["x"]],
    ["três", ["x", "y", "z"]],
  ])("uso errado (%s): código 2", (_name, args) => {
    const out: string[] = [];
    expect(runImageCheck(args, (line) => out.push(line))).toBe(2);
    expect(out).toEqual(["uso: check-image.ts <diretório /app exportado> <docker image inspect.json>"]);
  });

  it.each<[string, string]>([
    ["não é JSON", "{"],
    ["não é a lista do inspect", '{"Config":{"User":"node"}}'],
    ["sem Config", "[{}]"],
    ["a imagem nula", "[null]"],
    ["Config nula", '[{"Config":null}]'],
    ["User que não é texto", '[{"Config":{"User":0}}]'],
    ["duas imagens", '[{"Config":{"User":"node"}},{"Config":{"User":"node"}}]'],
  ])("inspect fora da forma (%s): código 2", (_name, raw) => {
    const { app, inspect } = fixture(GOOD);
    writeFileSync(inspect, raw);
    const out: string[] = [];
    expect(runImageCheck([app, inspect], (line) => out.push(line))).toBe(2);
    expect(out).toEqual(["inspect fora da forma"]);
  });

  it("diretório inexistente: código 2", () => {
    const { inspect } = fixture(GOOD);
    const out: string[] = [];
    expect(runImageCheck([join(root ?? "", "nada"), inspect], (line) => out.push(line))).toBe(2);
    expect(out).toEqual(["diretório da imagem ilegível"]);
  });

  it("o executável roda no Node sem build, como no CI, e devolve o código da política", () => {
    const script = fileURLToPath(new URL("../src/check-image.ts", import.meta.url));
    const good = fixture(GOOD);
    const ok = spawnSync(process.execPath, [script, good.app, good.inspect], { encoding: "utf8" });
    expect([ok.status, ok.stdout.trim()]).toEqual([0, "imagem conforme: 6 entradas, usuário não-root"]);
    rmSync(root ?? "", { recursive: true, force: true });
    const bad = fixture([...GOOD, "src/main.ts"]);
    const failed = spawnSync(process.execPath, [script, bad.app, bad.inspect], { encoding: "utf8" });
    expect([failed.status, failed.stdout.trim()]).toEqual([1, "VIOLAÇÃO fora_da_lista src"]);
  });
});
