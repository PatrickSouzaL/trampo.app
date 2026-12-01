// PRE-LOJA-01 (ADR-004, emenda da sessão 41): o pacote da loja em unidade. A auditoria do manifesto (cada regra com a
// violação plantada), a varredura do artefato (cada regra com o controle positivo), o zip reprodutível (ida e volta,
// ordem, data fixa) e o executável rodado pelo Node, como na publicação. O build real está no manifest.test.ts.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, test } from "vitest";

import {
  FORBIDDEN_MANIFEST_KEYS,
  STORE_PERMISSIONS,
  apiOriginOf,
  auditStoreManifest,
  deterministicZip,
  runStorePackage,
  scanStoreArtifact,
  storeManifest,
  type PackageFile,
} from "../store/store-package";
import { readZip } from "./support/read-zip";

const API = "https://api.trampo.test";
const MANIFEST = {
  manifest_version: 3,
  name: "Trampo",
  minimum_chrome_version: "116",
  permissions: ["activeTab", "identity", "scripting", "sidePanel", "storage"],
  key: "MIIB-chave-publica-de-dev",
  externally_connectable: { ids: [], matches: [] },
  content_security_policy: { extension_pages: `script-src 'self'; object-src 'self'; default-src 'self'; connect-src ${API}` },
};
const file = (path: string, text: string): PackageFile => ({ path, bytes: Buffer.from(text, "utf8") });

const work = mkdtempSync(join(tmpdir(), "trampo-loja-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("auditStoreManifest: a lista fechada do manifesto de loja", () => {
  test("o manifesto de produção sem a key passa; com a key, a key é a única violação", () => {
    expect(auditStoreManifest(storeManifest(MANIFEST))).toEqual([]);
    expect(auditStoreManifest(MANIFEST)).toEqual(["chave_proibida:key"]);
    expect(STORE_PERMISSIONS).toEqual(["activeTab", "identity", "scripting", "sidePanel", "storage"]);
  });

  test.each([
    ["uma permissão a mais", { permissions: [...MANIFEST.permissions, "tabs"] }, "permissoes"],
    ["uma permissão a menos", { permissions: ["activeTab"] }, "permissoes"],
    ["as permissões fora de lista", { permissions: "activeTab" }, "permissoes"],
    ["MV2", { manifest_version: 2 }, "manifest_version"],
    ["o externally_connectable aberto", { externally_connectable: { ids: ["*"], matches: [] } }, "externally_connectable"],
    ["a CSP sem a origem da API", { content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'; default-src 'self'; connect-src 'none'" } }, "csp"],
    ["a CSP com origem http", { content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'; default-src 'self'; connect-src http://api.trampo.test" } }, "csp"],
    ["a CSP com duas origens", { content_security_policy: { extension_pages: `script-src 'self'; object-src 'self'; default-src 'self'; connect-src ${API} https://x.test` } }, "csp"],
    ["a CSP ausente", { content_security_policy: undefined }, "csp"],
    ["o Chrome mínimo trocado", { minimum_chrome_version: "100" }, "minimum_chrome_version"],
  ])("recusa %s", (_label, over, rule) => {
    expect(auditStoreManifest({ ...storeManifest(MANIFEST), ...over })).toEqual([rule]);
  });

  // A lista literal, não a do código: tirar uma chave da lista proibida tem de derrubar um caso (o M-03 do mut_loja01).
  const FORBIDDEN = [
    "host_permissions",
    "optional_permissions",
    "optional_host_permissions",
    "content_scripts",
    "web_accessible_resources",
    "key",
    "update_url",
    "oauth2",
    "devtools_page",
    "chrome_url_overrides",
    "declarative_net_request",
  ];

  test("a lista proibida é exatamente a do desenho", () => {
    expect(FORBIDDEN_MANIFEST_KEYS).toEqual(FORBIDDEN);
  });

  test.each(FORBIDDEN)("recusa a chave %s", (key) => {
    expect(auditStoreManifest({ ...storeManifest(MANIFEST), [key]: [] })).toEqual([`chave_proibida:${key}`]);
  });

  test("um documento que não é objeto", () => {
    expect(auditStoreManifest([])).toEqual(["manifesto_invalido"]);
    expect(apiOriginOf(null)).toBeNull();
    expect(apiOriginOf({ content_security_policy: "x" })).toBeNull();
  });
});

describe("scanStoreArtifact: o que nunca vai para a loja (D10 B5), cada regra com o controle plantado", () => {
  const clean = [file("manifest.json", "{}"), file("background.js", `fetch("${API}/v1/x"); "https://projeto.supabase.co/auth/v1"`), file("icon/16.png", "\u0000localhost")];

  test("o artefato limpo não acusa (o PNG não é lido como texto)", () => {
    expect(scanStoreArtifact(clean, API)).toEqual([]);
  });

  test.each([
    ["o mapa de fonte", file("a.js", "//# sourceMappingURL=a.js.map"), "mapa_de_fonte:a.js"],
    ["o loopback", file("a.js", "http://localhost:3000"), "loopback:a.js"],
    ["o 127.0.0.1", file("a.html", "127.0.0.1"), "loopback:a.html"],
    ["o websocket do HMR", file("a.js", "new WebSocket('ws://x')"), "websocket:a.js"],
    ["a chave privada", file("a.txt", "-----BEGIN RSA PRIVATE KEY-----"), "chave_privada:a.txt"],
    ["a marca do E2E", file("a.js", "TRAMPO_E2E"), "marca_de_e2e:a.js"],
    ["um host chromiumapp literal", file("a.js", "https://abcdefghijklmnop.chromiumapp.org/auth"), "origem_fora:a.js"],
    ["outra API no run.app", file("a.js", "https://outra-123.us-east4.run.app"), "origem_fora:a.js"],
  ])("acusa %s", (_label, planted, finding) => {
    expect(scanStoreArtifact([...clean, planted], API)).toEqual([finding]);
  });

  test.each(["a.js.map", ".env", ".env.local", "chave.pem", "dev.key", "x.crx", "pacote.zip", "sub/.env"])("acusa o arquivo %s", (path) => {
    expect(scanStoreArtifact([...clean, file(path, "")], API)).toContain(`arquivo_proibido:${path}`);
  });

  test("a própria API no run.app não acusa; outra no mesmo domínio acusa", () => {
    const run = "https://trampo-api-1.us-east4.run.app";
    expect(scanStoreArtifact([...clean, file("c.js", `fetch("${run}/v1")`)], run)).toEqual([]);
    expect(scanStoreArtifact([...clean, file("c.js", `fetch("${run}/v1")`)], API)).toEqual(["origem_fora:c.js"]);
  });

  test("dois projetos do Supabase no mesmo artefato", () => {
    expect(scanStoreArtifact([...clean, file("b.js", "https://outro.supabase.co")], API)).toEqual(["origem_fora:mais_de_um_supabase"]);
  });
});

describe("deterministicZip: o zip reprodutível", () => {
  const files = [file("b/c.js", "c"), file("a.json", "{}"), file("vazio.txt", "")];

  test("ida e volta, em ordem de caminho, com a data fixa de 1980 e os nomes em UTF-8", () => {
    const zip = deterministicZip(files);
    const entries = readZip(zip);
    expect([...entries.keys()]).toEqual(["a.json", "b/c.js", "vazio.txt"]);
    for (const original of files) expect(entries.get(original.path)?.bytes.equals(original.bytes)).toBe(true);
    expect([...entries.values()].every((e) => e.dosDate === 0x21 && e.dosTime === 0 && e.flags === 0x0800)).toBe(true);
  });

  test("a mesma lista, em outra ordem, dá os mesmos bytes", () => {
    expect(deterministicZip([...files].reverse()).equals(deterministicZip(files))).toBe(true);
  });

  test.each(["../fora.js", "/abs.js", "a\\b.js", "a//b.js", "a/../b.js", "com espaço.js"])("recusa o caminho %s", (path) => {
    expect(() => deterministicZip([file(path, "x")])).toThrow("caminho fora da forma");
  });

  test("recusa o caminho repetido", () => {
    expect(() => deterministicZip([file("a.js", "1"), file("a.js", "2")])).toThrow("caminho repetido");
  });
});

describe("runStorePackage e o executável", () => {
  function build(name: string, manifest: unknown, extra: Record<string, string> = {}): string {
    const dir = join(work, name);
    mkdirSync(join(dir, "chunks"), { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    writeFileSync(join(dir, "background.js"), `fetch("${API}/v1/analyze")`);
    writeFileSync(join(dir, "chunks", "painel.js"), "export {}");
    for (const [path, text] of Object.entries(extra)) writeFileSync(join(dir, path), text);
    return dir;
  }
  const run = (args: string[]) => {
    const lines: string[] = [];
    return { code: runStorePackage(args, (line) => lines.push(line)), lines };
  };

  test("grava o zip sem a key e imprime o sha256", () => {
    const zipPath = join(work, "ok.zip");
    const result = run([build("ok", MANIFEST), zipPath]);
    expect(result.code).toBe(0);
    expect(result.lines).toEqual([expect.stringMatching(/^pacote da loja: 3 arquivos, sha256 [0-9a-f]{64}$/)]);
    const manifest = JSON.parse(readZip(readFileSync(zipPath)).get("manifest.json")?.bytes.toString("utf8") ?? "") as Record<string, unknown>;
    expect(manifest).toEqual(storeManifest(MANIFEST));
  });

  test("com violação, nada é gravado; sem manifesto e sem argumentos, também não", () => {
    const zipPath = join(work, "ruim.zip");
    expect(run([build("ruim", { ...MANIFEST, permissions: ["tabs"] }, { "x.js.map": "{}" }), zipPath])).toEqual({
      code: 1,
      lines: ["VIOLAÇÃO permissoes", "VIOLAÇÃO arquivo_proibido:x.js.map"],
    });
    expect(() => readFileSync(zipPath)).toThrow();
    const empty = join(work, "vazio");
    mkdirSync(empty);
    expect(run([empty, zipPath])).toEqual({ code: 1, lines: ["VIOLAÇÃO manifesto_ausente manifest.json"] });
    expect(run([build("lista", [])])).toMatchObject({ code: 2 });
    expect(run([build("lista2", []), zipPath])).toEqual({ code: 1, lines: ["VIOLAÇÃO manifesto_invalido"] });
  });

  test("o executável roda direto no Node, como na publicação", () => {
    const script = fileURLToPath(new URL("../store/build-loja.ts", import.meta.url));
    const zipPath = join(work, "cli.zip");
    const output = execFileSync(process.execPath, [script, build("cli", MANIFEST), zipPath], { encoding: "utf8" });
    expect(output).toMatch(/^pacote da loja: 3 arquivos, sha256 [0-9a-f]{64}\n$/);
    expect(readZip(readFileSync(zipPath)).size).toBe(3);
  });
});
