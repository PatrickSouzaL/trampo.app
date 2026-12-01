// Fronteiras escritas como regra no ADR-027 (condição 10) e no ADR-028 (D11 e condição 12), agora com prova: nenhum
// "use client" em `src/` (o portal não tem JS de cliente nesta fase) e nenhum `console.` em `src/server` (SR-12).
// Cada "0" tem controle positivo: o mesmo detector acha a diretiva e a chamada plantadas.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "..", "src");

function sources(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.(ts|tsx|mts|cts|js|jsx|mjs)$/.test(name))
    .map((name) => join(dir, name));
}

/** A diretiva "use client" (aspas simples ou duplas) numa linha própria, como o Next a lê. */
const USE_CLIENT_LINE = /^["']use client["'];?$/;
const USE_CLIENT = { test: (text: string): boolean => text.split("\n").some((line) => USE_CLIENT_LINE.test(line.trim())) };
/** Qualquer acesso ao console: `console.log`, `console["log"]`, `globalThis.console`. */
const CONSOLE = /\bconsole\s*(\.|\[)|globalThis\s*\.\s*console\b/;

describe("varredura do código do portal (ADR-028 D11)", () => {
  it("nenhum 'use client' em src/", () => {
    const files = sources(SRC);
    expect(files.length).toBeGreaterThan(10);
    const found = files.filter((file) => USE_CLIENT.test(readFileSync(file, "utf8"))).map((file) => relative(SRC, file));
    expect(found).toEqual([]);
  });

  it("nenhum console em src/server", () => {
    const files = sources(join(SRC, "server"));
    expect(files.length).toBeGreaterThan(5);
    const found = files.filter((file) => CONSOLE.test(readFileSync(file, "utf8"))).map((file) => relative(SRC, file));
    expect(found).toEqual([]);
  });

  it("controle positivo: o detector acha o que foi plantado", () => {
    for (const planted of ['"use client";\nexport {}', "'use client'\n", '  "use client"  \n']) expect(USE_CLIENT.test(planted), planted).toBe(true);
    expect(USE_CLIENT.test('const x = "use client inline";')).toBe(false);
    for (const planted of ["console.log(x)", 'console["error"](x)', "globalThis.console.info(x)", "console .warn(x)"]) expect(CONSOLE.test(planted), planted).toBe(true);
    expect(CONSOLE.test("const consoleless = 1;")).toBe(false);
  });
});

// O aviso do Turborepo no build do Vercel ("variáveis do projeto fora do turbo.json", HITL-052) é esperado: com o
// `envMode` estrito, o build do portal não recebe nenhuma variável do servidor (as chaves do selo inclusive), e o portal
// as lê só em tempo de execução (ADR-027 D9; ADR-030, emenda do HITL-052). Declarar uma delas no turbo.json a levaria ao
// build e ao hash da tarefa.
const ROOT = join(import.meta.dirname, "..", "..", "..", "..");
const SERVER_VARS = readFileSync(join(import.meta.dirname, "..", "..", ".env.example"), "utf8")
  .split(/\r?\n/)
  .flatMap((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.slice(1) ?? []);
const declared = (text: string): string[] => SERVER_VARS.filter((name) => new RegExp(`\\b${name}\\b`).test(text));

describe("o build do portal não recebe as variáveis do servidor (ADR-030, emenda do HITL-052)", () => {
  it("o turbo.json da raiz e o do portal: envMode estrito e nenhuma das variáveis do .env.example", () => {
    expect(SERVER_VARS).toEqual(["PORTAL_ORIGIN", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "API_ORIGIN", "PORTAL_SEAL_KEYS", "PORTAL_SEAL_ACTIVE_KEY"]);
    const root = readFileSync(join(ROOT, "turbo.json"), "utf8");
    expect((JSON.parse(root) as { envMode?: string }).envMode).toBe("strict");
    for (const file of [join(ROOT, "turbo.json"), join(import.meta.dirname, "..", "..", "turbo.json")]) expect(declared(readFileSync(file, "utf8")), file).toEqual([]);
  });

  it("controle positivo: o detector acha a variável plantada, e não o prefixo de outra", () => {
    expect(declared('{ "tasks": { "build": { "env": ["PORTAL_SEAL_KEYS"] } } }')).toEqual(["PORTAL_SEAL_KEYS"]);
    expect(declared('{ "globalPassThroughEnv": ["SUPABASE_URL"] }')).toEqual(["SUPABASE_URL"]);
    expect(declared('{ "env": ["PORTAL_SEAL_KEYS_OLD", "MY_SUPABASE_URL"] }')).toEqual([]);
  });
});
