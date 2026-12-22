// PRE-LOJA-01 (ADR-004, emenda da sessão 41): o pacote da loja a partir do build de produção, sem nada que dependa da
// chave do item. O manifesto sai sem a `key` (o ID do item é o da loja), auditado por lista fechada; o artefato é
// varrido (D10 B5 e o que nunca pode ir para a loja); o zip é reprodutível (mesma entrada, mesmos bytes, mesmo sha256).
// Só módulos `node:` e tipos apagáveis: o build-loja.ts roda este arquivo direto pelo Node, sem build.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

/** As permissões do manifesto de loja, exatas (AGENTS §1.3; ADR-004 D13): nenhuma a mais, nenhuma a menos. */
export const STORE_PERMISSIONS: readonly string[] = ["activeTab", "identity", "scripting", "sidePanel", "storage"];

/** Os sites opcionais do radar (ADR-039 D1), exatos: os mesmos de src/radar/platforms.ts, repetidos aqui porque este arquivo roda sem build. */
export const STORE_OPTIONAL_HOSTS: readonly string[] = ["https://www.linkedin.com/*", "https://*.gupy.io/*", "https://*.solides.com.br/*"];

/** Os ícones do manifesto de loja, exatos (sessão 43): os quatro tamanhos, nos PNGs versionados em public/icon. */
export const STORE_ICONS: Readonly<Record<string, string>> = Object.freeze({ "16": "icon/16.png", "32": "icon/32.png", "48": "icon/48.png", "128": "icon/128.png" });

/** Chaves que nunca vão para a loja: privilégio amplo, conteúdo injetado, ID fixo ou atualização fora da loja. */
export const FORBIDDEN_MANIFEST_KEYS: readonly string[] = [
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

/**
 * A listagem da loja (ADR-031 §7.12 D1 e P-1; SR-29): o texto versionado em `store/listing.json` que vai aos painéis da
 * Chrome Web Store e do Edge Add-ons (o propósito único, uma justificativa por permissão e por site opcional, o que se guarda da vaga com o
 * aceite do ADR-037, o código remoto e a declaração de Uso Limitado) e à página de privacidade do portal. Lista fechada de chaves, nesta ordem.
 */
export const LISTING_KEYS: readonly string[] = Object.freeze(["versao", "propositoUnico", "permissoes", "sitesOpcionais", "dadosDaVaga", "codigoRemoto", "usoLimitado"]);
/** O teto de cada texto da listagem (a caixa de justificativa dos painéis). */
export const LISTING_TEXT_MAX = 1_000;
const LISTING_VERSION = /^l\d+$/;
/** Só texto simples: nenhuma URL, HTML, arroba nem link de markdown (a listagem e a página são públicas). */
const LISTING_FORBIDDEN = /https?:|www\.|[<>@]|\]\(/;

const STORE_CSP =/^script-src 'self'; object-src 'self'; default-src 'self'; connect-src (https:\/\/[a-z0-9.-]+(?::\d{1,5})?)$/;

export interface PackageFile {
  /** Caminho relativo com `/`, sem `..`, sem barra no início. */
  readonly path: string;
  readonly bytes: Uint8Array;
}

type Doc = Record<string, unknown>;
const isRecord = (value: unknown): value is Doc => typeof value === "object" && value !== null && !Array.isArray(value);

/** A listagem versionada, lida do arquivo ao lado deste. */
export function readStoreListing(): unknown {
  return JSON.parse(readFileSync(new URL("./listing.json", import.meta.url), "utf8")) as unknown;
}

const listingTextOk = (text: unknown): boolean =>
  typeof text === "string" &&
  text.length > 0 &&
  text.length <= LISTING_TEXT_MAX &&
  text.trim() === text &&
  !LISTING_FORBIDDEN.test(text);

/**
 * A conferência da listagem contra o manifesto de loja: cada permissão do manifesto com a sua justificativa, nenhuma
 * justificativa a mais e cada texto na forma. Devolve só o nome da regra e o campo, nunca o texto.
 */
export function auditStoreListing(listing: unknown, manifest: unknown): string[] {
  if (!isRecord(listing) || JSON.stringify(Object.keys(listing)) !== JSON.stringify(LISTING_KEYS)) return ["listagem_invalida"];
  if (typeof listing["versao"] !== "string" || !LISTING_VERSION.test(listing["versao"]) || !isRecord(listing["permissoes"]) || !isRecord(listing["sitesOpcionais"])) {
    return ["listagem_invalida"];
  }
  const out: string[] = [];
  for (const field of ["propositoUnico", "dadosDaVaga", "codigoRemoto", "usoLimitado"]) {
    if (!listingTextOk(listing[field])) out.push(`listagem_texto:${field}`);
  }
  for (const [field, key] of [["permissoes", "permissions"], ["sitesOpcionais", "optional_host_permissions"]] as const) {
    const justifications = listing[field] as Doc;
    const declared = isRecord(manifest) && Array.isArray(manifest[key]) ? manifest[key].map(String) : [];
    for (const [permission, text] of Object.entries(justifications)) {
      if (!declared.includes(permission)) out.push(`listagem_justificativa_sobrando:${permission}`);
      else if (!listingTextOk(text)) out.push(`listagem_texto:${field}.${permission}`);
    }
    for (const permission of declared) {
      if (!Object.hasOwn(justifications, permission)) out.push(`listagem_justificativa_ausente:${permission}`);
    }
  }
  return out;
}

/** A origem do `connect-src` da CSP de produção (a API), ou `null` quando a CSP não é a de loja. */
export function apiOriginOf(manifest: unknown): string | null {
  const csp = isRecord(manifest) && isRecord(manifest["content_security_policy"]) ? manifest["content_security_policy"]["extension_pages"] : undefined;
  return typeof csp === "string" ? (STORE_CSP.exec(csp)?.[1] ?? null) : null;
}

/** O manifesto como vai para a loja: o mesmo, sem a `key` (o ID do item é o que a loja atribui). */
export function storeManifest(manifest: Doc): Doc {
  return Object.fromEntries(Object.entries(manifest).filter(([key]) => key !== "key"));
}

/** A auditoria do manifesto de loja: devolve só o nome da regra violada, nunca valor. */
export function auditStoreManifest(manifest: unknown): string[] {
  if (!isRecord(manifest)) return ["manifesto_invalido"];
  const out: string[] = [];
  if (manifest["manifest_version"] !== 3) out.push("manifest_version");
  const permissions = manifest["permissions"];
  const sorted = Array.isArray(permissions) ? permissions.map(String).sort() : [];
  if (JSON.stringify(sorted) !== JSON.stringify([...STORE_PERMISSIONS].sort())) out.push("permissoes");
  if (JSON.stringify(manifest["optional_host_permissions"]) !== JSON.stringify(STORE_OPTIONAL_HOSTS)) out.push("sites_opcionais");
  for (const key of FORBIDDEN_MANIFEST_KEYS) if (key in manifest) out.push(`chave_proibida:${key}`);
  if (JSON.stringify(manifest["externally_connectable"]) !== JSON.stringify({ ids: [], matches: [] })) out.push("externally_connectable");
  if (apiOriginOf(manifest) === null) out.push("csp");
  if (manifest["minimum_chrome_version"] !== "116") out.push("minimum_chrome_version");
  if (JSON.stringify(manifest["icons"]) !== JSON.stringify(STORE_ICONS)) out.push("icons");
  return out;
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Cada ícone do manifesto de loja existe no pacote e é um PNG (a loja recusa o pacote sem ele). */
export function checkStoreIcons(files: readonly PackageFile[]): string[] {
  return Object.values(STORE_ICONS).flatMap((path) => {
    const icon = files.find((f) => f.path === path);
    if (icon === undefined) return [`icone_ausente:${path}`];
    return Buffer.from(icon.bytes.subarray(0, 8)).equals(PNG_SIGNATURE) ? [] : [`icone_invalido:${path}`];
  });
}

const TEXT_FILE = /\.(?:js|mjs|html|json|css|txt|svg)$/;
const FORBIDDEN_FILE = /(?:^|\/)(?:\.env[^/]*|[^/]+\.(?:map|pem|key|crx|zip))$/;
/** O que nunca está num artefato de loja (D10 B5): o mapa de fonte, o loopback, o websocket do HMR, chave privada e as marcas do E2E. */
const CONTENT_RULES: readonly [string, RegExp][] = [
  ["mapa_de_fonte", /sourceMappingURL=/],
  ["loopback", /\blocalhost\b|\b127\.0\.0\.1\b|\[::1\]/],
  ["websocket", /\bwss?:\/\//],
  ["chave_privada", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["marca_de_e2e", /TRAMPO_E2E/],
];
/** As origens de hospedagem que o artefato pode citar: só a da API (a do CSP) e a de um projeto do Supabase. */
const HOSTED_ORIGIN = /https:\/\/[a-z0-9.-]+\.(?:supabase\.co|supabase\.in|run\.app|vercel\.app|chromiumapp\.org)\b/g;

/** A varredura do artefato (D10 B5 e a PRE-LOJA-01): devolve a regra e o caminho do arquivo do próprio build. */
export function scanStoreArtifact(files: readonly PackageFile[], apiOrigin: string): string[] {
  const out: string[] = [];
  const supabase = new Set<string>();
  for (const file of files) {
    if (FORBIDDEN_FILE.test(file.path)) out.push(`arquivo_proibido:${file.path}`);
    if (!TEXT_FILE.test(file.path)) continue;
    const text = Buffer.from(file.bytes).toString("utf8");
    for (const [rule, pattern] of CONTENT_RULES) if (pattern.test(text)) out.push(`${rule}:${file.path}`);
    for (const origin of text.match(HOSTED_ORIGIN) ?? []) {
      if (origin === apiOrigin) continue;
      if (/\.supabase\.(?:co|in)$/.test(origin)) supabase.add(origin);
      else out.push(`origem_fora:${file.path}`);
    }
  }
  if (supabase.size > 1) out.push("origem_fora:mais_de_um_supabase");
  return out;
}

/** 1980-01-01 00:00 no formato do DOS: a data mínima do zip, a mesma em todo pacote. */
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const UTF8_NAMES = 0x0800;

/**
 * O zip reprodutível: as entradas em ordem de caminho, a data fixa, o deflate de nível 9, sem diretórios, sem campos
 * extras e sem comentário. A mesma lista de arquivos dá sempre os mesmos bytes.
 */
export function deterministicZip(files: readonly PackageFile[]): Buffer {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  let previous: string | null = null;
  for (const file of sorted) {
    if (file.path === previous) throw new Error(`caminho repetido no pacote: ${file.path}`);
    if (!/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(file.path) || file.path.split("/").includes("..")) {
      throw new Error(`caminho fora da forma no pacote: ${file.path}`);
    }
    previous = file.path;
    const name = Buffer.from(file.path, "utf8");
    const data = deflateRawSync(file.bytes, { level: 9 });
    const crc = crc32(file.bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_NAMES, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(file.bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_NAMES, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(file.bytes.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(sorted.length, 8);
  end.writeUInt16LE(sorted.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** Os arquivos de uma pasta, com caminhos relativos e `/`. */
export function listPackageFiles(dir: string, prefix = ""): PackageFile[] {
  return readdirSync(join(dir, prefix)).flatMap((name) => {
    const path = prefix === "" ? name : `${prefix}/${name}`;
    return statSync(join(dir, path)).isDirectory() ? listPackageFiles(dir, path) : [{ path, bytes: readFileSync(join(dir, path)) }];
  });
}

/**
 * `node store/build-loja.ts <pasta do build> <zip>`: lê o build de produção, tira a `key` do manifesto, audita, varre e
 * grava o zip. Com qualquer violação, nada é gravado e o código de saída é 1. Imprime o sha256 do zip.
 */
export function runStorePackage(args: readonly string[], write: (line: string) => void, listing: unknown = readStoreListing()): number {
  const [dir, zipPath] = args;
  if (dir === undefined || zipPath === undefined) {
    write("uso: node store/build-loja.ts <pasta do build de produção> <zip de saída>");
    return 2;
  }
  const built = listPackageFiles(dir);
  const manifestFile = built.find((f) => f.path === "manifest.json");
  if (manifestFile === undefined) {
    write("VIOLAÇÃO manifesto_ausente manifest.json");
    return 1;
  }
  const parsed = JSON.parse(Buffer.from(manifestFile.bytes).toString("utf8")) as unknown;
  const manifest = isRecord(parsed) ? storeManifest(parsed) : parsed;
  const files = built.map((f) => (f === manifestFile ? { path: f.path, bytes: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8") } : f));
  const apiOrigin = apiOriginOf(manifest) ?? "";
  const violations = [
    ...auditStoreManifest(manifest),
    ...checkStoreIcons(files),
    ...scanStoreArtifact(files, apiOrigin),
    // O manifesto fora da forma já é a violação; a listagem só se confere contra um manifesto.
    ...(isRecord(manifest) ? auditStoreListing(listing, manifest) : []),
  ];
  for (const violation of violations) write(`VIOLAÇÃO ${violation}`);
  if (violations.length > 0) return 1;
  const zip = deterministicZip(files);
  writeFileSync(zipPath, zip);
  const version = (listing as { versao: string }).versao;
  write(`pacote da loja: ${files.length} arquivos, sha256 ${createHash("sha256").update(zip).digest("hex")}, listagem ${version}`);
  return 0;
}
