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
  LISTING_KEYS,
  LISTING_TEXT_MAX,
  STORE_OPTIONAL_HOSTS,
  STORE_ICONS,
  STORE_PERMISSIONS,
  apiOriginOf,
  auditStoreListing,
  auditStoreManifest,
  checkStoreIcons,
  deterministicZip,
  readStoreListing,
  runStorePackage,
  scanStoreArtifact,
  storeManifest,
  type PackageFile,
} from "../store/store-package";
import { RADAR_ORIGINS } from "../src/radar/platforms";
import { readZip } from "./support/read-zip";

const API = "https://api.trampo.test";
const MANIFEST = {
  manifest_version: 3,
  name: "Trampo",
  minimum_chrome_version: "116",
  permissions: ["activeTab", "identity", "scripting", "sidePanel", "storage"],
  optional_host_permissions: ["https://www.linkedin.com/*", "https://*.gupy.io/*", "https://*.solides.com.br/*"],
  key: "MIIB-chave-publica-de-dev",
  externally_connectable: { ids: [], matches: [] },
  content_security_policy: { extension_pages: `script-src 'self'; object-src 'self'; default-src 'self'; connect-src ${API}` },
  icons: { "16": "icon/16.png", "32": "icon/32.png", "48": "icon/48.png", "128": "icon/128.png" },
};
const file = (path: string, text: string): PackageFile => ({ path, bytes: Buffer.from(text, "utf8") });
/** Só a assinatura do PNG e um byte: o bastante para a conferência do pacote (os pixels são do store-icons.test.ts). */
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
const ICON_FILES: PackageFile[] = ["16", "32", "48", "128"].map((size) => ({ path: `icon/${size}.png`, bytes: PNG }));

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
    ["sem os ícones", { icons: undefined }, "icons"],
    ["um tamanho a menos", { icons: { "16": "icon/16.png", "48": "icon/48.png", "128": "icon/128.png" } }, "icons"],
    ["um ícone noutro caminho", { icons: { ...MANIFEST.icons, "128": "https://cdn.trampo.test/128.png" } }, "icons"],
  ])("recusa %s", (_label, over, rule) => {
    expect(auditStoreManifest({ ...storeManifest(MANIFEST), ...over })).toEqual([rule]);
  });

  // A lista literal, não a do código: tirar uma chave da lista proibida tem de derrubar um caso (o M-03 do mut_loja01).
  const FORBIDDEN = [
    "host_permissions",
    "optional_permissions",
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

  test("os ícones são exatamente os quatro tamanhos, nos PNGs de public/icon (a lista literal)", () => {
    expect(STORE_ICONS).toEqual({ "16": "icon/16.png", "32": "icon/32.png", "48": "icon/48.png", "128": "icon/128.png" });
    expect(Object.isFrozen(STORE_ICONS)).toBe(true);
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

describe("checkStoreIcons: cada ícone existe no pacote e é PNG", () => {
  test("os quatro presentes passam", () => {
    expect(checkStoreIcons(ICON_FILES)).toEqual([]);
  });

  test("ausente e não-PNG, cada um pelo caminho", () => {
    const files = ICON_FILES.filter((f) => f.path !== "icon/48.png").map((f) => (f.path === "icon/16.png" ? file(f.path, "não sou png") : f));
    expect(checkStoreIcons(files)).toEqual(["icone_invalido:icon/16.png", "icone_ausente:icon/48.png"]);
  });
});

// ADR-031 §7.12 D1 e P-1 (SR-29): a listagem da loja é conferida contra o manifesto de loja; o texto é o que vai aos
// dois painéis e à página de privacidade do portal.
describe("auditStoreListing: a listagem da loja contra o manifesto", () => {
  const LISTING = readStoreListing() as Record<string, unknown>;
  const listing = (): Record<string, unknown> => JSON.parse(JSON.stringify(readStoreListing())) as Record<string, unknown>;
  const justifications = (value: Record<string, unknown>): Record<string, unknown> => value["permissoes"] as Record<string, unknown>;

  test("a listagem versionada do repositório é conforme e cobre as 5 permissões, na ordem da página", () => {
    const real = listing();
    expect(auditStoreListing(real, MANIFEST)).toEqual([]);
    expect(real["versao"]).toBe("l3");
    // ADR-037 §4, condição 9: a empresa e a página da vaga só com o aceite, o prazo e o que apaga.
    expect(real["dadosDaVaga"]).toMatch(/^Só se o usuário ligar, no portal, o histórico e também/);
    expect(real["dadosDaVaga"]).toMatch(/sem parâmetros de rastreamento.*90 dias.*apagados na hora/);
    expect(Object.keys(justifications(real))).toEqual(["activeTab", "scripting", "sidePanel", "storage", "identity"]);
    expect(Object.keys(real)).toEqual([...LISTING_KEYS]);
    expect(LISTING_TEXT_MAX).toBe(1_000);
  });

  test("uma permissão do manifesto sem justificativa e uma justificativa sem permissão derrubam a listagem", () => {
    const missing = listing();
    delete justifications(missing)["identity"];
    expect(auditStoreListing(missing, MANIFEST)).toEqual(["listagem_justificativa_ausente:identity"]);
    const extra = listing();
    justifications(extra)["tabs"] = "ler as abas.";
    expect(auditStoreListing(extra, MANIFEST)).toEqual(["listagem_justificativa_sobrando:tabs"]);
    expect(auditStoreListing(listing(), { ...MANIFEST, permissions: [...MANIFEST.permissions, "tabs"] })).toEqual([
      "listagem_justificativa_ausente:tabs",
    ]);
    // O manifesto sem lista de permissões: toda justificativa sobra.
    expect(auditStoreListing(listing(), { ...MANIFEST, permissions: "activeTab" })).toHaveLength(5);
  });

  test.each([
    ["não é objeto", []],
    ["nulo", null],
    ["chave a mais", { ...LISTING, extra: "x" }],
    ["chave a menos", Object.fromEntries(Object.entries(LISTING).filter(([key]) => key !== "codigoRemoto"))],
    ["versão fora da forma", { ...LISTING, versao: "v1" }],
    ["permissões que não são objeto", { ...LISTING, permissoes: ["activeTab"] }],
  ])("a listagem fora da forma (%s) é inválida", (_label, value) => {
    expect(auditStoreListing(value, MANIFEST)).toEqual(["listagem_invalida"]);
  });

  test.each([
    ["URL", "veja em https://exemplo.test"],
    ["www", "veja www.exemplo"],
    ["HTML", "<b>forte</b>"],
    ["arroba", ["fale com alguem", "exemplo.test"].join("@")],
    ["link de markdown", "[aqui](x)"],
    ["espaço no início", " texto"],
    ["espaço no fim", "texto "],
    ["vazio", ""],
    ["número", 42],
    ["acima do teto", "a".repeat(1_001)],
  ])("um texto com %s derruba o campo", (_label, text) => {
    const bad = listing();
    bad["usoLimitado"] = text;
    bad["dadosDaVaga"] = text;
    justifications(bad)["storage"] = text;
    expect(auditStoreListing(bad, MANIFEST)).toEqual(["listagem_texto:dadosDaVaga", "listagem_texto:usoLimitado", "listagem_texto:permissoes.storage"]);
  });

  test("no teto exato o texto passa", () => {
    const edge = listing();
    edge["propositoUnico"] = "a".repeat(1_000);
    expect(auditStoreListing(edge, MANIFEST)).toEqual([]);
  });
});

describe("runStorePackage e o executável", () => {
  function build(name: string, manifest: unknown, extra: Record<string, string> = {}): string {
    const dir = join(work, name);
    mkdirSync(join(dir, "chunks"), { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    writeFileSync(join(dir, "background.js"), `fetch("${API}/v1/analyze")`);
    writeFileSync(join(dir, "chunks", "painel.js"), "export {}");
    mkdirSync(join(dir, "icon"), { recursive: true });
    for (const icon of ICON_FILES) writeFileSync(join(dir, icon.path), icon.bytes);
    for (const [path, text] of Object.entries(extra)) writeFileSync(join(dir, path), text);
    return dir;
  }
  const run = (args: string[], listing?: unknown) => {
    const lines: string[] = [];
    return { code: runStorePackage(args, (line) => lines.push(line), listing), lines };
  };

  test("grava o zip sem a key e imprime o sha256", () => {
    const zipPath = join(work, "ok.zip");
    const result = run([build("ok", MANIFEST), zipPath]);
    expect(result.code).toBe(0);
    expect(result.lines).toEqual([expect.stringMatching(/^pacote da loja: 7 arquivos, sha256 [0-9a-f]{64}, listagem l3$/)]);
    const manifest = JSON.parse(readZip(readFileSync(zipPath)).get("manifest.json")?.bytes.toString("utf8") ?? "") as Record<string, unknown>;
    expect(manifest).toEqual(storeManifest(MANIFEST));
  });

  test("com violação, nada é gravado; sem manifesto e sem argumentos, também não", () => {
    const zipPath = join(work, "ruim.zip");
    expect(run([build("ruim", { ...MANIFEST, permissions: ["tabs"] }, { "x.js.map": "{}" }), zipPath])).toEqual({
      code: 1,
      lines: [
        "VIOLAÇÃO permissoes",
        "VIOLAÇÃO arquivo_proibido:x.js.map",
        ...["activeTab", "scripting", "sidePanel", "storage", "identity"].map((name) => `VIOLAÇÃO listagem_justificativa_sobrando:${name}`),
        "VIOLAÇÃO listagem_justificativa_ausente:tabs",
      ],
    });
    expect(() => readFileSync(zipPath)).toThrow();
    const empty = join(work, "vazio");
    mkdirSync(empty);
    expect(run([empty, zipPath])).toEqual({ code: 1, lines: ["VIOLAÇÃO manifesto_ausente manifest.json"] });
    expect(run([build("lista", [])])).toMatchObject({ code: 2 });
    expect(run([build("lista2", []), zipPath])).toEqual({ code: 1, lines: ["VIOLAÇÃO manifesto_invalido"] });
  });

  test("a listagem que não cobre o manifesto derruba o pacote, e nada é gravado (P-1)", () => {
    const zipPath = join(work, "listagem.zip");
    const listing = JSON.parse(JSON.stringify(readStoreListing())) as { permissoes: Record<string, string> };
    delete listing.permissoes["scripting"];
    expect(run([build("listagem", MANIFEST), zipPath], listing)).toEqual({ code: 1, lines: ["VIOLAÇÃO listagem_justificativa_ausente:scripting"] });
    expect(() => readFileSync(zipPath)).toThrow();
  });

  test("um ícone do manifesto faltando no build: violação pelo caminho, e nada é gravado (I-02)", () => {
    const zipPath = join(work, "sem-icone.zip");
    const dir = build("sem-icone", MANIFEST);
    rmSync(join(dir, "icon", "128.png"));
    expect(run([dir, zipPath])).toEqual({ code: 1, lines: ["VIOLAÇÃO icone_ausente:icon/128.png"] });
    expect(() => readFileSync(zipPath)).toThrow();
  });

  test("o executável roda direto no Node, como na publicação", () => {
    const script = fileURLToPath(new URL("../store/build-loja.ts", import.meta.url));
    const zipPath = join(work, "cli.zip");
    const output = execFileSync(process.execPath, [script, build("cli", MANIFEST), zipPath], { encoding: "utf8" });
    expect(output).toMatch(/^pacote da loja: 7 arquivos, sha256 [0-9a-f]{64}, listagem l3\n$/);
    expect(readZip(readFileSync(zipPath)).size).toBe(7);
  });
});

// ADR-039 D1 e [APPSEC], condições 1 e 2: os sites opcionais do radar, exatos no manifesto e justificados na listagem.
describe("os sites opcionais do radar", () => {
  test("a lista da loja é a do código", () => {
    expect(STORE_OPTIONAL_HOSTS).toEqual(Object.values(RADAR_ORIGINS));
  });

  test.each([
    ["ausente", undefined],
    ["vazia", []],
    ["com um a menos", STORE_OPTIONAL_HOSTS.slice(1)],
    ["com um a mais", [...STORE_OPTIONAL_HOSTS, "https://outro.test/*"]],
    ["com o curinga amplo", ["<all_urls>"]],
    ["com o domínio inteiro do LinkedIn", ["https://*.linkedin.com/*", ...STORE_OPTIONAL_HOSTS.slice(1)]],
  ])("lista %s derruba o pacote", (_nome, hosts) => {
    expect(auditStoreManifest({ ...storeManifest(MANIFEST), optional_host_permissions: hosts })).toEqual(["sites_opcionais"]);
  });

  test("site sem justificativa, justificativa sobrando e texto fora da forma derrubam a listagem", () => {
    const [first = ""] = STORE_OPTIONAL_HOSTS;
    const sites = (l: Record<string, unknown>) => l["sitesOpcionais"] as Record<string, string>;
    const missing = structuredClone(readStoreListing()) as Record<string, unknown>;
    delete sites(missing)[first];
    expect(auditStoreListing(missing, MANIFEST)).toEqual([`listagem_justificativa_ausente:${first}`]);
    const extra = structuredClone(readStoreListing()) as Record<string, unknown>;
    sites(extra)["https://outro.test/*"] = "sobra.";
    expect(auditStoreListing(extra, MANIFEST)).toEqual(["listagem_justificativa_sobrando:https://outro.test/*"]);
    const bad = structuredClone(readStoreListing()) as Record<string, unknown>;
    sites(bad)[first] = "veja www.exemplo.test";
    expect(auditStoreListing(bad, MANIFEST)).toEqual([`listagem_texto:sitesOpcionais.${first}`]);
    const shape = { ...(readStoreListing() as Record<string, unknown>), sitesOpcionais: [] };
    expect(auditStoreListing(shape, MANIFEST)).toEqual(["listagem_invalida"]);
    // O texto promete o que o radar faz: opcional, desligado, só o endereço, sem envio.
    for (const text of Object.values(sites(readStoreListing() as Record<string, unknown>))) expect(text).toMatch(/^opcional e desligado na instalação.*apenas o endereço.*não lê nem altera a página e não envia nada\.$/);
  });
});
