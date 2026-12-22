// Integração contra o `next start` de verdade (ADR-027 §4.2): o portal construído (`turbo test` depende do `build`),
// em 127.0.0.1, falando com o GoTrue simulado em socket real. Prova os cabeçalhos em toda resposta (SR-26), o fluxo
// pelas rotas e pelo proxy (SR-25) e que nada sensível sai na saída do processo (SR-12).
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { join } from "node:path";

import { AccountExportSchema } from "@trampo/contracts/account";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { COOKIE_NAMES } from "../../src/server/cookies";
import { criteriaToForm, formPairs, type FormValues } from "../../src/server/criteria-form";
import { SECURITY_HEADERS } from "../../src/server/headers";
import { PRIVACY_PAGE, privacySections } from "../../src/server/privacy";
import { SALARY_CANARY, SALARY_CANARY_TEXT, fullCriteria } from "../support/criteria-fixtures";
import { startFakeApi, type FakeApi } from "../support/fake-api";
import { GOTRUE_CANARIES, startFakeGotrue, type FakeGotrue } from "../support/fake-gotrue";

const APP = join(import.meta.dirname, "..", "..");
const NEXT_BIN = join(APP, "node_modules", "next", "dist", "bin", "next");
const PUBLISHABLE = ["sb", "publishable", "p".repeat(24)].join("_");
// O controlador e o contato da política (ADR-031 §7.12 D4): o e-mail montado em tempo de execução (cuidado 48).
const PRIVACY_CONTACT = { name: "Maria da Silva", email: ["privacidade", "exemplo.test"].join("@") };

let fake: FakeGotrue;
let api: FakeApi;
let server: ChildProcess;
let portal = "";
let output = "";
/** Tudo que não pode aparecer na saída do processo nem no HTML. */
const secrets = new Set<string>(Object.values(GOTRUE_CANARIES).filter((value) => value !== GOTRUE_CANARIES.userId));

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as { port: number };
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

beforeAll(async () => {
  if (!existsSync(join(APP, ".next", "BUILD_ID"))) throw new Error("rode o build do portal antes (o turbo test depende dele)");
  const port = await freePort();
  portal = `http://127.0.0.1:${port}`;
  fake = await startFakeGotrue({ publishableKey: PUBLISHABLE, allowedRedirects: [`${portal}/auth/retorno`] });
  // A API simulada (ADR-028 §4.2) aceita os access que o GoTrue simulado emitiu.
  api = await startFakeApi({ owner: (token) => (fake.issued.some((pair) => pair.accessToken === token) ? GOTRUE_CANARIES.userId : null) });
  server = spawn(process.execPath, [NEXT_BIN, "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: APP,
    env: {
      PATH: process.env["PATH"],
      SYSTEMROOT: process.env["SYSTEMROOT"],
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      PORTAL_ORIGIN: portal,
      SUPABASE_URL: fake.url.origin,
      SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
      API_ORIGIN: api.url.origin,
      PORTAL_SEAL_KEYS: `a1:${randomBytes(32).toString("base64url")}`,
      PORTAL_SEAL_ACTIVE_KEY: "a1",
      PRIVACY_CONTROLLER_NAME: PRIVACY_CONTACT.name,
      PRIVACY_CONTACT_EMAIL: PRIVACY_CONTACT.email,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
  server.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await fetch(`${portal}/favicon.ico`);
      break;
    } catch {
      if (Date.now() > deadline) throw new Error(`o next start não subiu:\n${output}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}, 90_000);

afterAll(async () => {
  server?.kill();
  await fake?.close();
  await api?.close();
});

beforeEach(() => {
  fake.mode = { kind: "normal" };
  fake.hookRefuses = false;
  fake.expiresIn = 900;
  fake.claims = {};
  api.mode = { kind: "normal" };
  api.deleteResult = "excluida";
  api.rows.clear();
  api.analyses.length = 0;
  api.feedback.length = 0;
  api.deletions.length = 0;
  api.history.clear();
  api.identity.clear();
  api.foreign.clear();
  api.requests.length = 0;
});

type Init = { readonly method?: string; readonly headers?: Record<string, string> };
const get = (path: string, init: Init = {}) => fetch(`${portal}${path}`, { redirect: "manual", method: init.method ?? "GET", headers: init.headers ?? {} });
const cookieValue = (response: Response, name: string): string | undefined =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0] as string)
    .find((pair) => pair.startsWith(`${name}=`))
    ?.slice(name.length + 1);

/** Login completo pelo portal e pelo simulado; devolve o cookie da sessão. */
async function login(): Promise<string> {
  const start = await get("/auth/entrar?provedor=github", { headers: { "sec-fetch-site": "same-origin" } });
  expect(start.status).toBe(303);
  const flow = cookieValue(start, COOKIE_NAMES.fluxo) as string;
  const authorize = await fetch(start.headers.get("location") as string, { redirect: "manual" });
  const back = new URL(authorize.headers.get("location") as string);
  secrets.add(back.searchParams.get("code") as string);
  const done = await get(back.pathname + back.search, { headers: { cookie: `${COOKIE_NAMES.fluxo}=${flow}` } });
  expect(done.status).toBe(303);
  expect(done.headers.get("location")).toBe(`${portal}/conta`);
  return cookieValue(done, COOKIE_NAMES.sessao) as string;
}

function expectSecurityHeaders(response: Response, where: string): void {
  for (const { key, value } of SECURITY_HEADERS) expect(response.headers.get(key), `${where}: ${key}`).toBe(value);
  const csp = response.headers.get("content-security-policy") ?? "";
  expect(csp, where).toMatch(/^default-src 'self'; script-src 'self' 'nonce-[A-Za-z0-9+/]{22}==' 'strict-dynamic';/);
  expect(csp, where).toContain("frame-ancestors 'none'");
  // Uma CSP só: duas viriam juntas por vírgula.
  expect(csp.split("default-src").length, where).toBe(2);
  expect(response.headers.get("x-powered-by"), where).toBeNull();
}

describe("cabeçalhos em toda resposta (SR-26)", () => {
  it("página, rotas de auth, erro, 404, estático e favicon", async () => {
    const home = await get("/");
    const html = await home.text();
    const asset = /\/_next\/static\/[^"']+\.js/.exec(html)?.[0] as string;
    expect(asset).toBeDefined();
    const cases: Array<readonly [string, Promise<Response>, number]> = [
      ["/", Promise.resolve(home), 200],
      ["/conta sem sessão", get("/conta"), 307],
      ["/auth/entrar", get("/auth/entrar?provedor=github", { headers: { "sec-fetch-site": "same-origin" } }), 303],
      ["/auth/retorno", get("/auth/retorno?code=x"), 303],
      ["GET /auth/sair", get("/auth/sair"), 405],
      ["POST /auth/sair sem Origin", get("/auth/sair", { method: "POST" }), 403],
      ["404", get("/nao-existe"), 404],
      ["/privacidade", get("/privacidade"), 200],
      ["estático", get(asset), 200],
      ["favicon", get("/favicon.ico"), 200],
    ];
    for (const [where, pending, status] of cases) {
      const response = await pending;
      expect(response.status, where).toBe(status);
      expectSecurityHeaders(response, where);
    }
  });

  it("todo script da página, da política e do 404 leva o nonce da CSP da própria resposta", async () => {
    for (const path of ["/", "/privacidade", "/nao-existe"]) {
      const response = await get(path);
      const nonce = /'nonce-([^']+)'/.exec(response.headers.get("content-security-policy") ?? "")?.[1];
      const scripts = [...(await response.text()).matchAll(/<script\b[^>]*>/g)].map((match) => match[0]);
      expect(scripts.length, path).toBeGreaterThan(0);
      for (const tag of scripts) expect(tag, path).toContain(`nonce="${nonce}"`);
    }
  });

  it("a política de privacidade (PRE-LOJA-01): sem sessão, dinâmica, só o texto do catálogo, sem formulário; o link no rodapé de toda página", async () => {
    const page = await get("/privacidade");
    expect(page.status).toBe(200);
    // Dinâmica: dois pedidos, dois nonces (a página estática repetiria o mesmo HTML sem o nonce).
    const nonceOf = (response: Response) => /'nonce-([^']+)'/.exec(response.headers.get("content-security-policy") ?? "")?.[1];
    const again = await get("/privacidade");
    expect(nonceOf(again)).not.toBe(nonceOf(page));
    const html = await page.text();
    expect(html).toMatch(new RegExp(`<h1 class="[^"]*">${PRIVACY_PAGE.titulo}</h1>`));
    // O catálogo inteiro, com o controlador e o contato da configuração, só como texto (P-3).
    for (const section of privacySections(PRIVACY_CONTACT)) {
      expect(html, section.id).toContain(`data-privacidade="${section.id}"`);
      for (const item of section.itens) expect(html, section.id).toContain(item.replaceAll("&", "&amp;"));
    }
    expect(html).not.toMatch(/<form\b/);
    expect(html).toContain(`Contato para assuntos de privacidade: ${PRIVACY_CONTACT.email}.`);
    expect(html).not.toContain("mailto:");
    expect(output).not.toContain(PRIVACY_CONTACT.email);
    expect(page.headers.get("set-cookie")).toBeNull();
    for (const path of ["/", "/privacidade", "/nao-existe", "/conta/dados"]) {
      const response = await get(path, path === "/conta/dados" ? { headers: { cookie: `${COOKIE_NAMES.sessao}=${await login()}` } } : {});
      expect(await response.text(), path).toMatch(/<footer\b[^>]*><a href="\/privacidade" class="[^"]*">Política de privacidade<\/a><\/footer>/);
    }
  });

  it("o design system (sessão 53): nenhum estilo em linha nem script sem nonce em página nenhuma; a navegação da conta só com links e a página ativa marcada", async () => {
    const session = await login();
    const withCookie = { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } };
    const pages: Array<[string, string]> = [
      ["/", ""],
      ["/privacidade", ""],
      ["/nao-existe", ""],
      ["/conta", "/conta"],
      ["/conta/criterios", "/conta/criterios"],
      ["/conta/dados", "/conta/dados"],
      ["/conta/dados/excluir", "/conta/dados"],
      ["/conta/sair-de-tudo", "/conta"],
    ];
    for (const [path, active] of pages) {
      const html = await (await get(path, active === "" ? {} : withCookie)).text();
      // A CSP com nonce não aceita estilo em linha sem nonce: nenhum atributo `style=` e nenhum `<style>` sem nonce.
      expect(html, path).not.toMatch(/<[a-z][^>]*\sstyle=/i);
      for (const tag of html.match(/<style\b[^>]*>/g) ?? []) expect(tag, path).toMatch(/\bnonce="/);
      const nav = /<nav aria-label="Conta"[^>]*>(.*?)<\/nav>/s.exec(html)?.[1];
      if (active === "") {
        expect(nav, path).toBeUndefined();
        continue;
      }
      expect(nav, path).toBeDefined();
      expect(nav, path).not.toMatch(/<(form|input|button|script)\b/);
      expect([...(nav as string).matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]), path).toEqual(["/conta", "/conta/criterios", "/conta/analises", "/conta/dados"]);
      expect([...(nav as string).matchAll(/<a href="([^"]+)"[^>]*aria-current="page"/g)].map((match) => match[1]), path).toEqual([active]);
    }
    // Controle positivo: os detectores acham o que foi plantado.
    expect('<div style="color:red">').toMatch(/<[a-z][^>]*\sstyle=/i);
    expect('<p class="x" data-style="y">').not.toMatch(/<[a-z][^>]*\sstyle=/i);
  });

  it("rotas de auth e a conta não vão para cache", async () => {
    expect((await get("/auth/retorno?code=x")).headers.get("cache-control")).toBe("no-store");
    const conta = await get("/conta", { headers: { cookie: `${COOKIE_NAMES.sessao}=${await login()}` } });
    expect(conta.headers.get("cache-control")).toContain("no-store");
  });
});

describe("fluxo pelas rotas e pelo proxy (SR-25)", () => {
  it("login, conta com a sessão e nenhum token no HTML", async () => {
    const session = await login();
    const conta = await get("/conta", { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } });
    expect(conta.status).toBe(200);
    const html = await conta.text();
    expect(html).toContain("Você está conectado.");
    for (const secret of [...secrets, GOTRUE_CANARIES.userId, session]) expect(html).not.toContain(secret);
  });

  it("os Set-Cookie do login têm os atributos exatos", async () => {
    const start = await get("/auth/entrar?provedor=google", { headers: { "sec-fetch-site": "same-origin" } });
    expect(start.headers.getSetCookie()).toEqual([expect.stringMatching(/^__Host-trampo-fluxo=f1\.[^;]+; Path=\/; Max-Age=300; HttpOnly; Secure; SameSite=Lax$/)]);
  });

  it("início de outro site é recusado sem cookie", async () => {
    const start = await get("/auth/entrar?provedor=github", { headers: { "sec-fetch-site": "cross-site" } });
    expect(start.headers.get("location")).toBe(`${portal}/?aviso=entrada_recusada`);
    expect(start.headers.getSetCookie()).toEqual([]);
  });

  it("nenhum parâmetro muda o destino (sem open redirect)", async () => {
    for (const path of ["/auth/retorno?code=x&redirect_to=https://evil.invalid", "/auth/retorno?next=//evil.invalid", "/auth/entrar?provedor=github&redirect_to=https://evil.invalid"]) {
      const response = await get(path, { headers: { "sec-fetch-site": "same-origin", referer: "https://evil.invalid/" } });
      const location = response.headers.get("location") as string;
      expect(location.startsWith(`${portal}/`) || location.startsWith(`${fake.url.origin}/auth/v1/authorize?`), path).toBe(true);
      expect(location, path).not.toContain("evil.invalid");
    }
  });

  it("renovação pelo proxy e a recusa do hook virando 'entre de novo'", async () => {
    fake.expiresIn = 30;
    const session = await login();
    const renewed = await get("/conta", { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } });
    expect(renewed.status).toBe(200);
    const next = cookieValue(renewed, COOKIE_NAMES.sessao) as string;
    expect(next).not.toBe(session);
    fake.hookRefuses = true;
    const refused = await get("/conta", { headers: { cookie: `${COOKIE_NAMES.sessao}=${next}` } });
    expect(refused.status).toBe(307);
    expect(refused.headers.get("location")).toBe("/?aviso=sessao_expirada");
    expect(refused.headers.getSetCookie()).toEqual([`${COOKIE_NAMES.sessao}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`]);
    const home = await (await get("/?aviso=sessao_expirada")).text();
    expect(home).toContain("Sua sessão expirou. Entre de novo.");
  });

  it("o 503 do GoTrue na renovação mantém o cookie (T30)", async () => {
    fake.expiresIn = 30;
    const session = await login();
    fake.mode = { kind: "responde", status: 503, body: "" };
    const response = await get("/", { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } });
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(await response.text()).toContain("O serviço de login está indisponível agora.");
  });

  it("logout: Origin exato encerra a sessão no GoTrue; sem Origin, 403", async () => {
    const session = await login();
    const before = fake.liveSessions.size;
    const refused = await get("/auth/sair", { method: "POST", headers: { cookie: `${COOKIE_NAMES.sessao}=${session}`, "sec-fetch-site": "same-origin" } });
    expect(refused.status).toBe(403);
    expect(fake.liveSessions.size).toBe(before);
    const out = await get("/auth/sair", { method: "POST", headers: { cookie: `${COOKIE_NAMES.sessao}=${session}`, origin: portal, "sec-fetch-site": "same-origin" } });
    expect(out.status).toBe(303);
    expect(out.headers.get("location")).toBe(`${portal}/?aviso=saiu`);
    expect(out.headers.getSetCookie()).toEqual([`${COOKIE_NAMES.sessao}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`]);
    expect(fake.liveSessions.size).toBe(before - 1);
  });
});

describe("critérios (ADR-028, SR-27)", () => {
  const FORM = "application/x-www-form-urlencoded";
  const SAVE = "/conta/criterios/salvar";
  const formBody = (values: FormValues): string => new URLSearchParams(formPairs(values)).toString();
  const save = (session: string, values: FormValues, headers: Record<string, string> = {}, path = SAVE) =>
    fetch(`${portal}${path}`, {
      method: "POST",
      redirect: "manual",
      headers: { cookie: `${COOKIE_NAMES.sessao}=${session}`, origin: portal, "sec-fetch-site": "same-origin", "content-type": FORM, ...headers },
      body: formBody(values),
    });
  const puts = () => api.requests.filter((request) => request.method === "PUT");

  it("a página e a rota: cabeçalhos uma vez cada, no-store e nonce em todo script", async () => {
    const session = await login();
    const page = await get("/conta/criterios", { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } });
    expect(page.status).toBe(200);
    expectSecurityHeaders(page, "/conta/criterios");
    expect(page.headers.get("cache-control")).toContain("no-store");
    const nonce = /'nonce-([^']+)'/.exec(page.headers.get("content-security-policy") ?? "")?.[1];
    const html = await page.text();
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((match) => match[0]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag).toContain(`nonce="${nonce}"`);
    // O formulário é POST para a rota fixa (sem JS próprio): a pretensão nunca vai a URL.
    const forms = [...html.matchAll(/<form\b[^>]*>/g)].map((match) => match[0]);
    expect(forms.map((form) => /action="([^"]+)"/.exec(form)?.[1])).toEqual(["/conta/criterios/salvar", "/conta/criterios/carregar"]);
    for (const form of forms) expect(form).toContain('method="post"');
    const cases: Array<readonly [string, Promise<Response>, number]> = [
      ["POST sem Origin", get(SAVE, { method: "POST", headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } }), 403],
      ["GET da rota", get(SAVE), 405],
      ["/conta/criterios sem sessão", get("/conta/criterios"), 307],
    ];
    for (const [where, pending, status] of cases) {
      const response = await pending;
      expect(response.status, where).toBe(status);
      expectSecurityHeaders(response, where);
    }
    expect((await get("/conta/criterios")).headers.get("location")).toBe("/");
  });

  it("a /conta leva à página de critérios", async () => {
    const html = await (await get("/conta", { headers: { cookie: `${COOKIE_NAMES.sessao}=${await login()}` } })).text();
    expect(html).toMatch(/<a[^>]*href="\/conta\/criterios"[^>]*>Seus critérios<\/a>/);
  });

  it("quem nunca salvou vê os padrões; salvar e reabrir traz o valor salvo, só na página do dono", async () => {
    const session = await login();
    expect(await (await get("/conta/criterios", { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } })).text()).toContain('data-origem="padroes"');
    const saved = await save(session, criteriaToForm(fullCriteria()));
    expect(saved.status).toBe(303);
    expect(saved.headers.get("location")).toBe(`${portal}/conta/criterios?aviso=criterios_salvos`);
    expect(saved.headers.get("cache-control")).toBe("no-store");
    expect(api.rows.get(GOTRUE_CANARIES.userId)).toEqual(fullCriteria());
    const html = await (await get("/conta/criterios?aviso=criterios_salvos", { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } })).text();
    expect(html).toContain("Critérios salvos.");
    expect(html).toContain('data-origem="salvos"');
    expect(html).toContain(`value="${String(fullCriteria().salary?.minimum)}"`);
  });

  it("a API recebe só a lista fechada de cabeçalhos, mesmo com o navegador mandando cookie, Referer e X-Forwarded-For", async () => {
    const session = await login();
    const browser = { cookie: `outro=1; ${COOKIE_NAMES.sessao}=${session}`, referer: `${portal}/conta/criterios`, "x-forwarded-for": "203.0.113.9", "user-agent": "CANARIO-UA" };
    expect((await save(session, criteriaToForm(fullCriteria()), browser)).status).toBe(303);
    await get("/conta/criterios", { headers: browser });
    expect(api.requests.map((request) => request.method)).toEqual(["PUT", "GET"]);
    for (const request of api.requests) {
      for (const name of ["cookie", "origin", "referer", "x-forwarded-for", "x-real-ip", "forwarded", "apikey"]) expect(request.headers[name], `${request.method} ${name}`).toBeUndefined();
      expect(request.headers["user-agent"]).not.toContain("CANARIO");
      expect(request.headers["authorization"]).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    }
  });

  it.each([
    ["sem Origin", { origin: "" }],
    ["outra origem", { origin: "https://evil.invalid" }],
    ["Origin null", { origin: "null" }],
    ["cross-site", { "sec-fetch-site": "cross-site" }],
    ["sem Sec-Fetch-Site", { "sec-fetch-site": "" }],
  ])("CSRF (%s): 403, nenhum cookie e nenhuma chamada à API", async (_caso, over) => {
    const session = await login();
    const headers = Object.fromEntries(Object.entries({ cookie: `${COOKIE_NAMES.sessao}=${session}`, origin: portal, "sec-fetch-site": "same-origin", "content-type": FORM, ...over }).filter(([, value]) => value !== ""));
    const response = await fetch(`${portal}${SAVE}`, { method: "POST", redirect: "manual", headers, body: formBody(criteriaToForm(fullCriteria())) });
    expect(response.status).toBe(403);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(api.requests).toHaveLength(0);
  });

  it("o 503 do PUT volta com o rascunho selado; a página o mostra uma vez e o apaga", async () => {
    const session = await login();
    api.mode = { kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" };
    const values = { ...criteriaToForm(fullCriteria()), notes: ["RASCUNHO-DE-TESTE"] };
    const failed = await save(session, values);
    expect(failed.headers.get("location")).toBe(`${portal}/conta/criterios?aviso=criterios_nao_confirmados`);
    const draft = failed.headers.getSetCookie().find((line) => line.startsWith(`${COOKIE_NAMES.rascunho}=`)) as string;
    expect(draft).toMatch(/^__Host-trampo-rascunho=r1\.[^;]+; Path=\/; Max-Age=120; HttpOnly; Secure; SameSite=Lax$/);
    expect(draft).not.toContain(SALARY_CANARY_TEXT);
    expect(puts()).toHaveLength(1);
    const page = await get("/conta/criterios?aviso=criterios_nao_confirmados", { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}; ${draft.split(";")[0] as string}` } });
    const html = await page.text();
    expect(html).toContain('data-origem="rascunho"');
    expect(html).toContain("RASCUNHO-DE-TESTE");
    expect(page.headers.getSetCookie()).toEqual([`${COOKIE_NAMES.rascunho}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`]);
  });

  it("erro de validação: os campos marcados com o texto do catálogo, sem o texto do Zod nem a rede", async () => {
    const session = await login();
    const failed = await save(session, { ...criteriaToForm(fullCriteria()), "stack.dealBreakers": ["TypeScript"] });
    expect(failed.headers.get("location")).toBe(`${portal}/conta/criterios?aviso=criterios_invalidos`);
    expect(api.requests).toHaveLength(0);
    const draft = (failed.headers.getSetCookie()[0] as string).split(";")[0] as string;
    const html = await (await get("/conta/criterios?aviso=criterios_invalidos", { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}; ${draft}` } })).text();
    expect(html).toContain('data-campo="stack"');
    expect(html).toContain("Tecnologias: até 15 obrigatórias");
    expect(html).not.toMatch(/tecnologia_em_mais_de_uma_lista|Invalid|expected/);
  });

  it("formulário fora do tipo: formulario_recusado, sem rede e sem rascunho", async () => {
    const session = await login();
    const response = await save(session, criteriaToForm(fullCriteria()), { "content-type": "text/plain" });
    expect(response.headers.get("location")).toBe(`${portal}/conta/criterios?aviso=formulario_recusado`);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(api.requests).toHaveLength(0);
  });

  it("nenhum parâmetro ou cabeçalho muda o destino da gravação (sem open redirect)", async () => {
    const session = await login();
    for (const path of [`${SAVE}?redirect_to=https://evil.invalid`, `${SAVE}?next=//evil.invalid`, `${SAVE}?aviso=../../evil`]) {
      const response = await save(session, criteriaToForm(fullCriteria()), { referer: "https://evil.invalid/" }, path);
      const location = response.headers.get("location") as string;
      expect(location.startsWith(`${portal}/conta/criterios?aviso=`), path).toBe(true);
      expect(location, path).not.toContain("evil");
    }
  });

  it("(ADR-028 §4.8) o arquivo: baixar como anexo, carregar como rascunho sem gravar, o hostil recusado e as barreiras", async () => {
    const session = await login();
    const cookie = `${COOKIE_NAMES.sessao}=${session}`;
    const post = (path: string, body: BodyInit | null, over: Record<string, string> = {}) =>
      fetch(`${portal}/conta/criterios/${path}`, { method: "POST", redirect: "manual", headers: { cookie, origin: portal, "sec-fetch-site": "same-origin", ...over }, body });
    const form = (content: string, name = "arquivo") => {
      const data = new FormData();
      data.append(name, new File([content], "c.json", { type: "application/json" }));
      return data;
    };
    api.rows.set(GOTRUE_CANARIES.userId, fullCriteria());
    const saved = await post("baixar", null);
    expect([saved.status, saved.headers.get("content-disposition"), saved.headers.get("content-type"), saved.headers.get("cache-control")]).toEqual([200, 'attachment; filename="trampo-criterios.json"', "application/json; charset=utf-8", "no-store"]);
    expectSecurityHeaders(saved, "baixar");
    const text = await saved.text();
    expect(JSON.parse(text)).toEqual(fullCriteria());
    api.rows.clear();
    api.requests.length = 0;
    const loaded = await post("carregar", form(text));
    expect([loaded.status, loaded.headers.get("location")]).toEqual([303, `${portal}/conta/criterios?aviso=arquivo_lido`]);
    const draft = (loaded.headers.getSetCookie()[0] as string).split(";")[0] as string;
    expect(draft).not.toContain(SALARY_CANARY_TEXT);
    const html = await (await get("/conta/criterios?aviso=arquivo_lido", { headers: { cookie: `${cookie}; ${draft}` } })).text();
    expect(html).toContain('data-origem="arquivo"');
    expect(html).toContain(SALARY_CANARY_TEXT);
    expect(api.requests).toHaveLength(0);
    for (const body of [form("{}"), form(text, "outro"), form("x".repeat(3_000_000))]) {
      const refused = await post("carregar", body);
      expect([refused.status, refused.headers.get("location"), refused.headers.getSetCookie()]).toEqual([303, `${portal}/conta/criterios?aviso=arquivo_recusado`, []]);
    }
    for (const path of ["baixar", "carregar"]) {
      expect((await get(`/conta/criterios/${path}`)).status, path).toBe(405);
      expect((await post(path, form(text), { origin: "https://evil.invalid" })).status, path).toBe(403);
      expect((await post(path, form(text), { cookie: "" })).headers.get("location"), path).toBe(`${portal}/`);
    }
    expect(api.requests).toHaveLength(0);
  });

  it("a API fora na leitura: a página diz indisponível e não mostra o formulário de padrões", async () => {
    const session = await login();
    api.mode = { kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" };
    const html = await (await get("/conta/criterios", { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } })).text();
    expect(html).toContain('data-criterios="indisponivel"');
    expect(html).not.toContain("<form");
  });
});

describe("sair de todos os dispositivos (ADR-027 §9.3)", () => {
  const PAGE = "/conta/sair-de-tudo";
  const ROUTE = "/auth/sair-de-tudo";
  const CLEARED = [`${COOKIE_NAMES.sessao}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`];
  const post = (path: string, session: string | null, over: Record<string, string> = {}, body?: string) => {
    const headers = Object.fromEntries(
      Object.entries({ ...(session === null ? {} : { cookie: `${COOKIE_NAMES.sessao}=${session}` }), origin: portal, "sec-fetch-site": "same-origin", ...over }).filter(([, value]) => value !== ""),
    );
    return fetch(`${portal}${path}`, { method: "POST", redirect: "manual", headers, ...(body === undefined ? {} : { body }) });
  };
  const logoutCalls = () => fake.requests.filter((request) => request.url.startsWith("/auth/v1/logout"));
  const withSession = (session: string) => ({ headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } });

  beforeEach(() => {
    fake.requests.length = 0;
    fake.logouts.length = 0;
  });

  it("(8) a página e a rota: cabeçalhos uma vez cada, no-store e nonce em todo script", async () => {
    const session = await login();
    const page = await get(PAGE, withSession(session));
    expect(page.status).toBe(200);
    expectSecurityHeaders(page, PAGE);
    expect(page.headers.get("cache-control")).toContain("no-store");
    const nonce = /'nonce-([^']+)'/.exec(page.headers.get("content-security-policy") ?? "")?.[1];
    const html = await page.text();
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((match) => match[0]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag).toContain(`nonce="${nonce}"`);
    const cases: Array<readonly [string, Promise<Response>, number]> = [
      ["POST com Origin", post(ROUTE, session), 303],
      ["POST sem Origin", post(ROUTE, session, { origin: "" }), 403],
      ["GET da rota", get(ROUTE), 405],
      ["a página sem sessão", get(PAGE), 307],
    ];
    for (const [where, pending, status] of cases) {
      const response = await pending;
      expect(response.status, where).toBe(status);
      expectSecurityHeaders(response, where);
      if (status !== 405 && status !== 307) expect(response.headers.get("cache-control"), where).toBe("no-store");
    }
  });

  it("(4) a página de confirmação tem o próprio formulário e o Voltar; abrir a página não encerra nada", async () => {
    const session = await login();
    const live = fake.liveSessions.size;
    fake.requests.length = 0;
    const html = await (await get(PAGE, withSession(session))).text();
    const forms = [...html.matchAll(/<form\b[^>]*>/g)].map((match) => match[0]);
    expect(forms).toHaveLength(1);
    expect(forms[0]).toContain('method="post"');
    expect(forms[0]).toContain('action="/auth/sair-de-tudo"');
    // Sem campo que escolha o escopo: o formulário só tem o botão.
    expect(html).not.toMatch(/<input\b/);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Sair de todos os dispositivos<\/button>/);
    expect(html).toMatch(/<a[^>]*href="\/conta"[^>]*>Voltar para a sua conta<\/a>/);
    expect(html).toContain("em até 15 minutos");
    // O GET (e o HEAD) da página nunca chama o logout, e a sessão segue viva.
    await fetch(`${portal}${PAGE}`, { method: "HEAD", redirect: "manual", headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } });
    expect(logoutCalls()).toHaveLength(0);
    expect(fake.liveSessions.size).toBe(live);
    expect((await get("/conta", withSession(session))).status).toBe(200);
  });

  it("(4) sem sessão, a página de confirmação vai para a página inicial, sem formulário", async () => {
    const response = await get(PAGE);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/");
    expect(await response.text()).not.toContain('action="/auth/sair-de-tudo"');
    const garbage = await get(PAGE, withSession("s1.a1.AAAA.BBBB.CCCC"));
    expect(garbage.status).toBe(307);
    expect(logoutCalls()).toHaveLength(0);
  });

  it("a /conta leva à página de confirmação por link, e o único formulário dela é o Sair comum", async () => {
    const html = await (await get("/conta", withSession(await login()))).text();
    expect(html).toMatch(/<a[^>]*href="\/conta\/sair-de-tudo"[^>]*>Sair de todos os dispositivos<\/a>/);
    const forms = [...html.matchAll(/<form\b[^>]*>/g)].map((match) => match[0]);
    expect(forms).toHaveLength(1);
    expect(forms[0]).toContain('action="/auth/sair"');
    expect(html).not.toContain("/auth/sair-de-tudo");
  });

  it("(1, 6) o sair de tudo pede o global: a 2ª sessão do usuário cai na renovação seguinte, em 'Sua sessão expirou'", async () => {
    fake.expiresIn = 30;
    const first = await login();
    const second = await login();
    expect((await get("/conta", withSession(second))).status).toBe(200);
    fake.requests.length = 0;
    const out = await post(ROUTE, first);
    expect(out.status).toBe(303);
    expect(out.headers.get("location")).toBe(`${portal}/?aviso=saiu_de_tudo`);
    expect(out.headers.getSetCookie()).toEqual(CLEARED);
    expect(logoutCalls().map((request) => `${request.method} ${request.url}`)).toEqual(["POST /auth/v1/logout?scope=global"]);
    expect(fake.logouts.map((logout) => logout.scope)).toEqual(["global"]);
    // A 2ª sessão faz o papel da extensão: o access dela está no fim, e a renovação é recusada.
    const dropped = await get("/conta", withSession(second));
    expect(dropped.status).toBe(307);
    expect(dropped.headers.get("location")).toBe("/?aviso=sessao_expirada");
    expect(dropped.headers.getSetCookie()).toEqual(CLEARED);
    const home = await (await get("/?aviso=saiu_de_tudo")).text();
    expect(home).toContain("Você saiu de todos os dispositivos. A extensão e os outros navegadores param de funcionar em até 15 minutos.");
  });

  it("(1, 6) o Sair comum pede o local: a 2ª sessão continua viva e renova", async () => {
    fake.expiresIn = 30;
    const first = await login();
    const second = await login();
    fake.requests.length = 0;
    const out = await post("/auth/sair", first);
    expect(out.headers.get("location")).toBe(`${portal}/?aviso=saiu`);
    expect(logoutCalls().map((request) => request.url)).toEqual(["/auth/v1/logout?scope=local"]);
    expect(fake.logouts.map((logout) => logout.scope)).toEqual(["local"]);
    const alive = await get("/conta", withSession(second));
    expect(alive.status).toBe(200);
    expect(cookieValue(alive, COOKIE_NAMES.sessao)).toMatch(/^s1\./);
  });

  it("(2) nada do pedido escolhe o escopo: query, corpo e cabeçalhos hostis não mudam o endereço chamado", async () => {
    const hostile = { "content-type": "application/x-www-form-urlencoded", "x-scope": "local", "x-http-method-override": "GET", referer: "https://evil.invalid/?scope=local" };
    const everywhere = await post(`${ROUTE}?scope=local&escopo=local`, await login(), hostile, "scope=local&escopo=local");
    expect(everywhere.headers.get("location")).toBe(`${portal}/?aviso=saiu_de_tudo`);
    expect(logoutCalls().map((request) => request.url)).toEqual(["/auth/v1/logout?scope=global"]);
    fake.requests.length = 0;
    const common = await post("/auth/sair?scope=global", await login(), { ...hostile, "x-scope": "global" }, "scope=global");
    expect(common.headers.get("location")).toBe(`${portal}/?aviso=saiu`);
    expect(logoutCalls().map((request) => request.url)).toEqual(["/auth/v1/logout?scope=local"]);
  });

  it.each([
    ["sem Origin", { origin: "" }],
    ["outra origem", { origin: "https://evil.invalid" }],
    ["Origin null", { origin: "null" }],
    ["cross-site", { "sec-fetch-site": "cross-site" }],
    ["same-site", { "sec-fetch-site": "same-site" }],
    ["sem Sec-Fetch-Site", { "sec-fetch-site": "" }],
  ])("(3) CSRF (%s): 403, cookie intacto e nenhuma chamada ao GoTrue", async (_caso, over) => {
    const session = await login();
    const live = fake.liveSessions.size;
    fake.requests.length = 0;
    const response = await post(ROUTE, session, over);
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("Proibido.");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(fake.requests).toHaveLength(0);
    expect(fake.liveSessions.size).toBe(live);
  });

  it("(3) o GET da rota dá 405 e não encerra nada, com ou sem o Origin", async () => {
    const session = await login();
    const live = fake.liveSessions.size;
    fake.requests.length = 0;
    for (const headers of [{}, { origin: portal, "sec-fetch-site": "same-origin" }]) {
      const response = await get(ROUTE, { headers: { cookie: `${COOKIE_NAMES.sessao}=${session}`, ...headers } });
      expect(response.status).toBe(405);
      expect(response.headers.getSetCookie()).toEqual([]);
    }
    expect(fake.requests).toHaveLength(0);
    expect(fake.liveSessions.size).toBe(live);
  });

  it.each([
    ["403 session_not_found", { kind: "responde", status: 403, body: JSON.stringify({ error_code: "session_not_found" }) }],
    ["401", { kind: "responde", status: 401, body: JSON.stringify({ error_code: "no_authorization" }) }],
    ["429", { kind: "responde", status: 429, body: "" }],
    ["503", { kind: "responde", status: 503, body: "" }],
    ["redirecionamento", { kind: "redireciona", location: "http://127.0.0.1:1/" }],
    ["resposta cortada", { kind: "corta" }],
  ] as const)("(5, 7) %s: o cookie some, o aviso não promete nada e há um POST só", async (_caso, mode) => {
    const session = await login();
    fake.requests.length = 0;
    fake.mode = mode;
    const out = await post(ROUTE, session);
    expect(out.status).toBe(303);
    expect(out.headers.get("location")).toBe(`${portal}/?aviso=saiu_sem_confirmar`);
    expect(out.headers.getSetCookie()).toEqual(CLEARED);
    expect(fake.requests.map((request) => `${request.method} ${request.url}`)).toEqual(["POST /auth/v1/logout?scope=global"]);
    fake.mode = { kind: "normal" };
    const home = await (await get("/?aviso=saiu_sem_confirmar")).text();
    expect(home).toContain("não conseguimos confirmar a saída dos outros dispositivos");
    expect(home).not.toContain("Você saiu de todos os dispositivos");
  });

  it("(5) sem sessão que abra: o cookie some, sem rede e sem prometer", async () => {
    for (const session of [null, "s1.a1.AAAA.BBBB.CCCC"]) {
      const out = await post(ROUTE, session);
      expect(out.headers.get("location")).toBe(`${portal}/?aviso=saiu_sem_confirmar`);
      expect(out.headers.getSetCookie()).toEqual(CLEARED);
    }
    expect(fake.requests).toHaveLength(0);
  });

  it("(8) nenhum parâmetro ou cabeçalho muda o destino (sem open redirect)", async () => {
    for (const path of [`${ROUTE}?redirect_to=https://evil.invalid`, `${ROUTE}?next=//evil.invalid`, `${ROUTE}?aviso=../../evil`]) {
      const response = await post(path, await login(), { referer: "https://evil.invalid/" });
      expect(response.headers.get("location"), path).toBe(`${portal}/?aviso=saiu_de_tudo`);
    }
    for (const path of [`${PAGE}?redirect_to=https://evil.invalid`, `${PAGE}?next=//evil.invalid`]) {
      const response = await get(path, { headers: { referer: "https://evil.invalid/" } });
      expect(response.headers.get("location"), path).toBe("/");
    }
  });
});

describe("exportar e excluir a conta (ADR-029 D9, SR-16 e SR-28)", () => {
  const DADOS = "/conta/dados";
  const EXPORTAR = "/conta/dados/exportar";
  const EXCLUIR = "/conta/dados/excluir";
  const CONFIRMAR = "/conta/dados/excluir/confirmar";
  const FORM = "application/x-www-form-urlencoded";
  const PHRASE = "excluir minha conta";
  const ANALYSIS = { id: "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b", createdAt: "2026-11-15T11:00:00.000Z", decisionPath: "extracao_llm", verdict: "neutro", score: 50, scoreDetail: null, jobCompany: null, jobTitle: null, jobUrl: null } as const;
  const CLEARED = [
    `${COOKIE_NAMES.sessao}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${COOKIE_NAMES.rascunho}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
  ];
  const withSession = (session: string) => ({ headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } });
  const post = (path: string, session: string | null, over: Record<string, string> = {}, body?: string) => {
    const headers = Object.fromEntries(
      Object.entries({ ...(session === null ? {} : { cookie: `${COOKIE_NAMES.sessao}=${session}` }), origin: portal, "sec-fetch-site": "same-origin", ...over }).filter(([, value]) => value !== ""),
    );
    return fetch(`${portal}${path}`, { method: "POST", redirect: "manual", headers, ...(body === undefined ? {} : { body }) });
  };
  const confirm = (session: string | null, typed: string = PHRASE, over: Record<string, string> = {}, path = CONFIRMAR, extra = "") =>
    post(path, session, { "content-type": FORM, ...over }, `${new URLSearchParams({ confirmacao: typed }).toString()}${extra}`);
  const deletes = () => api.requests.filter((request) => request.method === "POST");
  const forms = (html: string) => [...html.matchAll(/<form\b[^>]*>/g)].map((match) => match[0]);
  const inputs = (html: string) => [...html.matchAll(/<input\b[^>]*>/g)].map((match) => match[0]);

  it("(13) as páginas e as rotas: cabeçalhos uma vez cada, no-store, nonce em todo script e os status de cada caminho", async () => {
    const session = await login();
    for (const path of [DADOS, EXCLUIR]) {
      const page = await get(path, withSession(session));
      expect(page.status, path).toBe(200);
      expectSecurityHeaders(page, path);
      expect(page.headers.get("cache-control"), path).toContain("no-store");
      const nonce = /'nonce-([^']+)'/.exec(page.headers.get("content-security-policy") ?? "")?.[1];
      const scripts = [...(await page.text()).matchAll(/<script\b[^>]*>/g)].map((match) => match[0]);
      expect(scripts.length, path).toBeGreaterThan(0);
      for (const tag of scripts) expect(tag, path).toContain(`nonce="${nonce}"`);
    }
    const cases: Array<readonly [string, Promise<Response>, number]> = [
      ["/conta/dados sem sessão", get(DADOS), 307],
      ["/conta/dados/excluir sem sessão", get(EXCLUIR), 307],
      ["GET da exportação", get(EXPORTAR, withSession(session)), 405],
      ["GET da confirmação", get(CONFIRMAR, withSession(session)), 405],
      ["POST da exportação sem Origin", post(EXPORTAR, session, { origin: "" }), 403],
      ["POST da confirmação sem Origin", confirm(session, PHRASE, { origin: "" }), 403],
      ["POST da exportação", post(EXPORTAR, session), 200],
      ["POST da confirmação com a frase errada", confirm(session, "errada"), 303],
    ];
    for (const [where, pending, status] of cases) {
      const response = await pending;
      expect(response.status, where).toBe(status);
      expectSecurityHeaders(response, where);
    }
    for (const path of [DADOS, EXCLUIR]) expect((await get(path)).headers.get("location"), path).toBe("/");
    // Os GET nas rotas não exportaram nem excluíram nada.
    expect(api.deletions).toEqual([]);
  });

  it("(14) a /conta leva aos dados por link; a página de dados posta na exportação e na opção do histórico, e a exclusão é um link", async () => {
    const session = await login();
    const conta = await (await get("/conta", withSession(session))).text();
    expect(conta).toMatch(/<a[^>]*href="\/conta\/dados"[^>]*>Seus dados<\/a>/);
    const html = await (await get(DADOS, withSession(session))).text();
    expect(forms(html)).toHaveLength(2);
    expect(forms(html)[0]).toContain('method="post"');
    expect(forms(html)[0]).toContain('action="/conta/dados/exportar"');
    expect(forms(html)[1]).toContain('action="/conta/dados/historico"');
    expect(inputs(html)).toEqual(['<input type="hidden" name="historico" value="ligar"/>']);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Baixar meus dados<\/button>/);
    expect(html).toMatch(/<a[^>]*href="\/conta\/dados\/excluir"[^>]*>Excluir minha conta<\/a>/);
    expect(html).not.toContain("/conta/dados/excluir/confirmar");
    expect(html).toContain("não entram no arquivo");
    // A página de dados lê só a opção do histórico; a de confirmação não chama a API.
    await get(EXCLUIR, withSession(session));
    expect(api.requests.map((request) => `${request.method} ${request.url}`)).toEqual(["GET /v1/account/analyses/summary", "GET /v1/account/settings"]);
  });

  describe("a opção do histórico (ADR-031 §7.2 D6.5; condições 17 e 21)", () => {
    const HISTORICO = "/conta/dados/historico";
    const toggle = (session: string | null, word: string, over: Record<string, string> = {}) =>
      post(HISTORICO, session, { "content-type": FORM, ...over }, new URLSearchParams({ historico: word }).toString());
    const puts = () => api.requests.filter((request) => request.method === "PUT");

    it("desligada: o estado, o que é guardado e um botão de ligar; ligada: o aviso de que apaga ANTES do botão de desligar", async () => {
      const session = await login();
      const off = await (await get(DADOS, withSession(session))).text();
      expect(off).toContain('data-historico="desligado"');
      expect(off).toContain("Situação: desligado. Nenhuma análise é guardada.");
      expect(off).toContain("nunca o texto da vaga");
      expect(off).toMatch(/<button[^>]*type="submit"[^>]*>Guardar o meu histórico por 90 dias<\/button>/);
      expect(off).not.toContain("Desligar e apagar o histórico");
      api.history.set(GOTRUE_CANARIES.userId, true);
      const on = await (await get(DADOS, withSession(session))).text();
      expect(on).toContain('data-historico="ligado"');
      expect(inputs(on)).toEqual(['<input type="hidden" name="identificacao" value="ligar"/>', '<input type="hidden" name="historico" value="desligar"/>']);
      // Os três formulários: a exportação, o segundo aceite (ADR-037) e a opção; nenhum posta na rota que exclui a conta.
      expect(forms(on)).toHaveLength(3);
      for (const index of [1, 2]) expect(forms(on)[index]).toContain('action="/conta/dados/historico"');
      expect(on).not.toContain('action="/conta/dados/excluir/confirmar"');
      const warning = on.indexOf("é apagado na hora");
      const button = on.indexOf("Desligar e apagar o histórico</button>");
      expect(warning).toBeGreaterThan(0);
      expect(button).toBeGreaterThan(warning);
    });

    it("o segundo aceite (ADR-037, D-37-3 A): só com o histórico ligado, com o convite; aceito, o aviso de que apaga vem antes do botão", async () => {
      const session = await login();
      const send = (word: string) => post(HISTORICO, session, { "content-type": FORM }, new URLSearchParams({ identificacao: word }).toString());
      expect(await (await get(DADOS, withSession(session))).text()).not.toContain("data-identificacao");
      api.history.set(GOTRUE_CANARIES.userId, true);
      const invite = await (await get(DADOS, withSession(session))).text();
      expect(invite).toContain('data-identificacao="desligada"');
      expect(invite).toContain("Sem este aceite, nada disso é enviado nem guardado.");
      const on = await send("ligar");
      expect([on.status, on.headers.get("location")]).toEqual([303, `${portal}/conta/dados?aviso=identificacao_ligada`]);
      const html = await (await get(DADOS, withSession(session))).text();
      expect(html).toContain('data-identificacao="ligada"');
      expect(html.indexOf("somem na hora")).toBeGreaterThan(0);
      expect(html.indexOf("Desligar e apagar cargo, empresa e link</button>")).toBeGreaterThan(html.indexOf("somem na hora"));
      expect((await send("desligar")).headers.get("location")).toBe(`${portal}/conta/dados?aviso=identificacao_apagada`);
      expect(api.history.get(GOTRUE_CANARIES.userId)).toBe(true);
    });

    it("a opção que não deu para ler: o texto de não lida, sem formulário da opção (nunca aparece desligada)", async () => {
      const session = await login();
      api.mode = { kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" };
      const html = await (await get(DADOS, withSession(session))).text();
      expect(html).toContain('data-historico="nao_lido"');
      expect(html).toContain("Não deu para ler esta opção agora.");
      expect(forms(html)).toHaveLength(1);
      expect(html).not.toContain("Situação: desligado");
    });

    it("a rota: GET 405, sem Origin 403, Sec-Fetch-Site cross-site 403, e nada muda", async () => {
      const session = await login();
      const cases: Array<readonly [string, Promise<Response>, number]> = [
        ["GET", get(HISTORICO, withSession(session)), 405],
        ["sem Origin", toggle(session, "desligar", { origin: "" }), 403],
        ["outra origem", toggle(session, "desligar", { origin: "https://evil.invalid" }), 403],
        ["cross-site", toggle(session, "desligar", { "sec-fetch-site": "cross-site" }), 403],
      ];
      for (const [where, pending, status] of cases) {
        const response = await pending;
        expect(response.status, where).toBe(status);
        expectSecurityHeaders(response, where);
      }
      expect(puts()).toHaveLength(0);
    });

    it("ligar e desligar: 303 para a página com o aviso; só o 204 do desligar diz apagado, e as listas somem", async () => {
      const session = await login();
      const on = await toggle(session, "ligar");
      expect(on.status).toBe(303);
      expect(on.headers.get("location")).toBe(`${portal}/conta/dados?aviso=historico_ligado`);
      expect(api.history.get(GOTRUE_CANARIES.userId)).toBe(true);
      api.analyses.push(ANALYSIS);
      const off = await toggle(session, "desligar");
      expect(off.headers.get("location")).toBe(`${portal}/conta/dados?aviso=historico_apagado`);
      expect(api.history.get(GOTRUE_CANARIES.userId)).toBe(false);
      expect(api.analyses).toHaveLength(0);
      expect(puts().map((request) => request.body)).toEqual(['{"enabled":true}', '{"enabled":false}']);
      const html = await (await get(`${DADOS}?aviso=historico_apagado`, withSession(session))).text();
      expect(html).toContain("Histórico desligado e apagado.");
    });

    it.each([
      ["503", { kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" }, "historico_nao_confirmado", "Não conseguimos confirmar a mudança."],
      ["429", { kind: "responde", status: 429, code: "LIMITE_DE_TAXA", retryAfter: 9 }, "historico_indisponivel", "Nada mudou."],
    ] as const)("(21) %s no desligar: %s, um PUT só, e o texto não promete o que não confirmou", async (_caso, mode, notice, text) => {
      const session = await login();
      api.mode = mode;
      const response = await toggle(session, "desligar");
      expect(response.headers.get("location")).toBe(`${portal}/conta/dados?aviso=${notice}`);
      expect(puts()).toHaveLength(1);
      api.mode = { kind: "normal" };
      const html = await (await get(`${DADOS}?aviso=${notice}`, withSession(session))).text();
      expect(html).toContain(text);
      expect(html).not.toContain("Histórico desligado e apagado.");
    });

    it("formulário alterado: o aviso do formulário, sem PUT", async () => {
      const session = await login();
      const response = await toggle(session, "apagar");
      expect(response.headers.get("location")).toBe(`${portal}/conta/dados?aviso=historico_formulario_recusado`);
      expect(puts()).toHaveLength(0);
    });
  });

  it("(14) a página de confirmação: um formulário só, com um campo só, a frase a digitar e os avisos de que não há volta", async () => {
    const session = await login();
    const html = await (await get(EXCLUIR, withSession(session))).text();
    expect(forms(html)).toHaveLength(1);
    expect(forms(html)[0]).toContain('method="post"');
    expect(forms(html)[0]).toContain('action="/conta/dados/excluir/confirmar"');
    expect(inputs(html)).toHaveLength(1);
    expect(inputs(html)[0]).toContain('name="confirmacao"');
    expect(inputs(html)[0]).toContain('type="text"');
    expect(inputs(html)[0]).not.toContain("value=");
    expect(html).toContain("Para confirmar, digite a frase: excluir minha conta");
    expect(html).toContain("Não há como desfazer.");
    expect(html).toContain("em até 15 minutos");
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Excluir minha conta definitivamente<\/button>/);
    expect(html).toMatch(/<a[^>]*href="\/conta\/dados"[^>]*>Voltar para os seus dados<\/a>/);
    expect(html).not.toContain('data-excluir="login-antigo"');
  });

  it("(SR-28) a exportação: o JSON do contrato como anexo, com a pretensão, sem cache, e a API só recebe a lista fechada de cabeçalhos", async () => {
    const session = await login();
    api.rows.set(GOTRUE_CANARIES.userId, fullCriteria());
    api.analyses.push(ANALYSIS);
    const browser = { cookie: `outro=1; ${COOKIE_NAMES.sessao}=${session}`, referer: `${portal}/conta/dados`, "x-forwarded-for": "203.0.113.9", "user-agent": "CANARIO-UA" };
    const response = await post(EXPORTAR, session, browser);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="trampo-meus-dados.json"');
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("location")).toBeNull();
    const document = AccountExportSchema.parse(JSON.parse(await response.text()));
    // F1-PORTAL-05: a versão 2, com a identidade (o e-mail e os provedores) que a API leu do GoTrue.
    expect(document.schemaVersion).toBe(2);
    expect(document.identity.providers).toEqual(["github"]);
    expect(document.criteria).toEqual(fullCriteria());
    expect(document.criteria?.salary?.minimum).toBe(SALARY_CANARY);
    expect(document.analyses).toEqual([ANALYSIS]);
    expect(api.requests.map((request) => `${request.method} ${request.url}`)).toEqual(["GET /v1/account/export"]);
    const [request] = api.requests;
    for (const name of ["cookie", "origin", "referer", "x-forwarded-for", "x-real-ip", "forwarded", "apikey", "content-type"]) expect(request?.headers[name], name).toBeUndefined();
    expect(request?.headers["user-agent"]).not.toContain("CANARIO");
    expect(request?.headers["authorization"]).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  });

  it("a exportação que falha: 303 para o aviso do catálogo, sem arquivo e sem dado na URL", async () => {
    const session = await login();
    api.rows.set(GOTRUE_CANARIES.userId, fullCriteria());
    api.mode = { kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" };
    const response = await post(EXPORTAR, session);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${portal}/conta/dados?aviso=exportacao_indisponivel`);
    expect(response.headers.get("content-disposition")).toBeNull();
    expect(await response.text()).toBe("");
    api.mode = { kind: "normal" };
    const html = await (await get(`${DADOS}?aviso=exportacao_indisponivel`, withSession(session))).text();
    expect(html).toContain("Não deu para gerar o arquivo agora.");
    expect(html).not.toContain(SALARY_CANARY_TEXT);
    // Aviso de outro catálogo não vira texto nesta página.
    expect(await (await get(`${DADOS}?aviso=conta_excluida`, withSession(session))).text()).not.toContain('role="status"');
  });

  it.each([
    ["sem Origin", { origin: "" }],
    ["outra origem", { origin: "https://evil.invalid" }],
    ["Origin null", { origin: "null" }],
    ["cross-site", { "sec-fetch-site": "cross-site" }],
    ["same-site", { "sec-fetch-site": "same-site" }],
    ["sem Sec-Fetch-Site", { "sec-fetch-site": "" }],
  ])("(13) CSRF (%s): 403 nas duas rotas, nenhum cookie e nenhuma chamada à API", async (_caso, over) => {
    const session = await login();
    api.rows.set(GOTRUE_CANARIES.userId, fullCriteria());
    for (const response of [await post(EXPORTAR, session, over), await confirm(session, PHRASE, over)]) {
      expect(response.status).toBe(403);
      expect(await response.text()).toBe("Proibido.");
      expect(response.headers.getSetCookie()).toEqual([]);
    }
    expect(api.requests).toHaveLength(0);
    expect(api.rows.size).toBe(1);
  });

  it("(15) excluir com a frase certa: um POST na API, os cookies apagados, e a página inicial diz que a conta foi excluída", async () => {
    const session = await login();
    api.rows.set(GOTRUE_CANARIES.userId, fullCriteria());
    const response = await confirm(session);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${portal}/?aviso=conta_excluida`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.getSetCookie()).toEqual(CLEARED);
    expect(api.requests.map((request) => `${request.method} ${request.url}`)).toEqual(["POST /v1/account/delete"]);
    expect(JSON.parse(deletes()[0]?.body ?? "")).toEqual({ schemaVersion: 1, confirmation: PHRASE });
    for (const name of ["cookie", "origin", "referer", "x-forwarded-for"]) expect(deletes()[0]?.headers[name], name).toBeUndefined();
    expect(api.deletions).toEqual([GOTRUE_CANARIES.userId]);
    expect(api.rows.size).toBe(0);
    const home = await (await get("/?aviso=conta_excluida")).text();
    expect(home).toContain("Sua conta e os seus dados foram excluídos.");
  });

  it.each([["errada"], [""], ["excluir"], ["excluir minha conta agora"]])("(14) a frase %j não chega à API: volta para a confirmação com o aviso, sem cookie", async (typed) => {
    const session = await login();
    const response = await confirm(session, typed);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${portal}/conta/dados/excluir?aviso=exclusao_frase_errada`);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(api.requests).toHaveLength(0);
    const html = await (await get(`${EXCLUIR}?aviso=exclusao_frase_errada`, withSession(session))).text();
    expect(html).toContain("A frase de confirmação não confere.");
  });

  it("(14) campo a mais, campo repetido e corpo de outro tipo não chegam à API", async () => {
    const session = await login();
    const attempts = [
      await confirm(session, PHRASE, {}, CONFIRMAR, "&confirmacao=excluir+minha+conta"),
      await confirm(session, PHRASE, {}, CONFIRMAR, "&user_id=outro"),
      await confirm(session, PHRASE, { "content-type": "application/json" }),
      await post(CONFIRMAR, session, { "content-type": FORM }),
    ];
    for (const response of attempts) expect(response.headers.get("location")).toBe(`${portal}/conta/dados/excluir?aviso=exclusao_frase_errada`);
    expect(api.requests).toHaveLength(0);
  });

  it("(15) o banco diz login antigo: aviso próprio, a sessão fica e nada some", async () => {
    const session = await login();
    api.rows.set(GOTRUE_CANARIES.userId, fullCriteria());
    api.deleteResult = "login_antigo";
    const response = await confirm(session);
    expect(response.headers.get("location")).toBe(`${portal}/conta/dados?aviso=exclusao_pede_login`);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(api.rows.size).toBe(1);
    expect(deletes()).toHaveLength(1);
    const html = await (await get(`${DADOS}?aviso=exclusao_pede_login`, withSession(session))).text();
    expect(html).toContain("a exclusão só vale nos 10 minutos depois de entrar");
    expect(html).toContain("Nada foi excluído.");
  });

  it.each([
    ["503", { kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" }, "exclusao_nao_confirmada", "Não conseguimos confirmar a exclusão."],
    ["resposta cortada", { kind: "corta" }, "exclusao_nao_confirmada", "Não conseguimos confirmar a exclusão."],
    ["429", { kind: "responde", status: 429, code: "LIMITE_DE_TAXA", retryAfter: 9 }, "exclusao_indisponivel", "Nada foi excluído."],
    ["redirecionamento", { kind: "redireciona", location: "http://127.0.0.1:1/" }, "exclusao_indisponivel", "Nada foi excluído."],
  ] as const)("(15) %s na exclusão: %s, a sessão fica, um POST só, e o texto não promete o que não confirmou", async (_caso, mode, notice, text) => {
    const session = await login();
    api.mode = mode;
    const response = await confirm(session);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${portal}/conta/dados?aviso=${notice}`);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(deletes()).toHaveLength(1);
    api.mode = { kind: "normal" };
    const html = await (await get(`${DADOS}?aviso=${notice}`, withSession(session))).text();
    expect(html).toContain(text);
    expect(html).not.toContain("foram excluídos");
    if (notice === "exclusao_nao_confirmada") expect(html).not.toContain("Nada foi excluído.");
  });

  it("(15) o 401 da API: com o GoTrue recusando a renovação, a página inicial com 'Sua sessão expirou'; aceitando, indisponível com a sessão renovada", async () => {
    const refused = await login();
    api.mode = { kind: "responde", status: 401, code: "NAO_AUTENTICADO" };
    fake.hookRefuses = true;
    const gone = await confirm(refused);
    expect(gone.headers.get("location")).toBe(`${portal}/?aviso=sessao_expirada`);
    expect(gone.headers.getSetCookie()).toEqual([`${COOKIE_NAMES.sessao}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`]);
    fake.hookRefuses = false;
    api.requests.length = 0;
    const kept = await confirm(await login());
    expect(kept.headers.get("location")).toBe(`${portal}/conta/dados?aviso=exclusao_indisponivel`);
    expect(cookieValue(kept, COOKIE_NAMES.sessao)).toMatch(/^s1\./);
    expect(deletes()).toHaveLength(1);
  });

  it("sem sessão: as duas rotas vão para a página inicial, sem chamar a API", async () => {
    for (const response of [await post(EXPORTAR, null), await confirm(null)]) {
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(`${portal}/`);
    }
    expect(api.requests).toHaveLength(0);
  });

  it("nenhum parâmetro ou cabeçalho muda o destino nem o alvo (sem open redirect)", async () => {
    for (const query of ["?redirect_to=https://evil.invalid", "?next=//evil.invalid", "?aviso=../../evil", "?user_id=outro&uid=outro"]) {
      const removed = await confirm(await login(), PHRASE, { referer: "https://evil.invalid/", "x-user-id": "outro" }, `${CONFIRMAR}${query}`);
      expect(removed.headers.get("location"), query).toBe(`${portal}/?aviso=conta_excluida`);
      const failed = await confirm(await login(), "errada", { referer: "https://evil.invalid/" }, `${CONFIRMAR}${query}`);
      expect(failed.headers.get("location"), query).toBe(`${portal}/conta/dados/excluir?aviso=exclusao_frase_errada`);
    }
    expect(new Set(api.deletions)).toEqual(new Set([GOTRUE_CANARIES.userId]));
    for (const path of [`${DADOS}?redirect_to=https://evil.invalid`, `${EXCLUIR}?next=//evil.invalid`]) {
      expect((await get(path, { headers: { referer: "https://evil.invalid/" } })).headers.get("location"), path).toBe("/");
    }
  });
});

describe("o histórico das análises (ADR-031 §7.10, PH1 a PH12)", () => {
  const PAGINA = "/conta/analises";
  const AVALIAR = "/conta/analises/avaliar";
  const FORM = "application/x-www-form-urlencoded";
  const OWNER = GOTRUE_CANARIES.userId;
  const withSession = (session: string) => ({ headers: { cookie: `${COOKIE_NAMES.sessao}=${session}` } });
  const rate = (session: string | null, pairs: ReadonlyArray<readonly [string, string]>, over: Record<string, string> = {}) => {
    const headers = Object.fromEntries(
      Object.entries({
        ...(session === null ? {} : { cookie: `${COOKIE_NAMES.sessao}=${session}` }),
        origin: portal,
        "sec-fetch-site": "same-origin",
        "content-type": FORM,
        ...over,
      }).filter(([, value]) => value !== ""),
    );
    return fetch(`${portal}${AVALIAR}`, { method: "POST", redirect: "manual", headers, body: new URLSearchParams(pairs.map(([key, value]) => [key, value])).toString() });
  };
  const lists = () => api.requests.filter((request) => request.method === "GET" && request.url.startsWith("/v1/account/analyses") && !request.url.endsWith("/summary"));
  const feedbackPosts = () => api.requests.filter((request) => request.method === "POST" && request.url.endsWith("/feedback"));
  const rowIds = (html: string) => [...html.matchAll(/<tr[^>]*data-analise="([0-9a-f-]{36})"/g)].map((match) => match[1] as string);
  const nextHref = (html: string) => /<a href="(\/conta\/analises\?cursor=[A-Za-z0-9_-]+)"[^>]*data-paginacao="proxima"/.exec(html)?.[1];
  /** `count` análises com a data crua em microssegundos e empates de 4 em 4 (a fronteira da página cai num empate). */
  const plant = (count: number): string[] => {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      const second = String(Math.floor(index / 4)).padStart(2, "0");
      api.analyses.push({ id, createdAt: `2026-11-20T10:00:${second}.000Z`, decisionPath: "extracao_llm", verdict: "recomendado", score: 70, scoreDetail: null, jobCompany: null, jobTitle: null, jobUrl: null });
      api.rawKeys.set(id, `2026-11-20T10:00:${second}.654321+00:00`);
      ids.push(id);
    }
    return ids;
  };

  beforeEach(() => api.rawKeys.clear());

  it("(PH12) a página e a rota: cabeçalhos uma vez cada, no-store, nonce em todo script e os status de cada caminho", async () => {
    const session = await login();
    api.history.set(OWNER, true);
    plant(1);
    const page = await get(PAGINA, withSession(session));
    expect(page.status).toBe(200);
    expectSecurityHeaders(page, PAGINA);
    expect(page.headers.get("cache-control")).toContain("no-store");
    const nonce = /'nonce-([^']+)'/.exec(page.headers.get("content-security-policy") ?? "")?.[1];
    const scripts = [...(await page.text()).matchAll(/<script\b[^>]*>/g)].map((match) => match[0]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag).toContain(`nonce="${nonce}"`);
    const cases: Array<readonly [string, Promise<Response>, number]> = [
      ["a página sem sessão", get(PAGINA), 307],
      ["o GET da rota", get(AVALIAR, withSession(session)), 405],
      ["o POST sem Origin", rate(session, [["analise", "00000000-0000-4000-8000-000000000000"], ["acordo", "concordo"]], { origin: "" }), 403],
      ["o POST de outro site", rate(session, [["analise", "00000000-0000-4000-8000-000000000000"], ["acordo", "concordo"]], { "sec-fetch-site": "cross-site" }), 403],
      ["o POST", rate(session, [["analise", "00000000-0000-4000-8000-000000000000"], ["acordo", "concordo"]]), 303],
    ];
    for (const [where, pending, status] of cases) {
      const response = await pending;
      expect(response.status, where).toBe(status);
      expectSecurityHeaders(response, where);
      // O 405 e o 307 são do próprio Next (sem corpo nosso), como no logout.
      if (status !== 405 && status !== 307) expect(response.headers.get("cache-control"), where).toBe("no-store");
    }
    expect((await get(PAGINA)).headers.get("location")).toBe("/");
    // Só o POST com o Origin exato chegou à API.
    expect(feedbackPosts()).toHaveLength(1);
  });

  it("a /conta e a /conta/dados (com a opção ligada) levam ao histórico por link", async () => {
    const session = await login();
    expect(await (await get("/conta", withSession(session))).text()).toMatch(/<a[^>]*href="\/conta\/analises"[^>]*>Seu histórico de análises<\/a>/);
    // Com a opção desligada, só o link curto da navegação da conta (sessão 53); o link do histórico em Seus dados, não.
    const off = await (await get("/conta/dados", withSession(session))).text();
    expect(off).not.toContain(">Seu histórico de análises</a>");
    expect([...off.matchAll(/href="\/conta\/analises"/g)]).toHaveLength(1);
    api.history.set(OWNER, true);
    expect(await (await get("/conta/dados", withSession(session))).text()).toMatch(/<a[^>]*href="\/conta\/analises"[^>]*>Seu histórico de análises<\/a>/);
  });

  it("a opção desligada: só o convite, com o link para Seus dados, sem tabela nem formulário", async () => {
    const session = await login();
    const html = await (await get(PAGINA, withSession(session))).text();
    expect(html).toContain('data-historico="desligada"');
    expect(html).toContain("ligue a opção em Seus dados");
    expect(html).toMatch(/<a[^>]*href="\/conta\/dados"[^>]*>Ir para Seus dados<\/a>/);
    expect(html).not.toContain("<table");
    expect(html).not.toContain("<form");
    expect(lists().map((request) => request.url)).toEqual(["/v1/account/analyses"]);
  });

  it("a lista: 20 por página, a próxima pelo link, o começo sem cursor; sem repetição nem buraco nos empates; uma chamada por visita", async () => {
    const session = await login();
    api.history.set(OWNER, true);
    const ids = plant(23);
    const first = await (await get(PAGINA, withSession(session))).text();
    expect(rowIds(first)).toEqual([...ids].reverse().slice(0, 20));
    expect(first).not.toContain('data-paginacao="comeco"');
    // A data no fuso de Brasília, o rótulo do veredito e do caminho, e o código da análise.
    expect(first).toContain("20/11/2026 às 07:00");
    expect(first).toContain("Recomendada");
    // A cor do veredito sai do enum (sessão 53): o `data-faixa` ao lado do rótulo, e a nota num `<meter>` nativo.
    expect(first).toContain('<span class="verdict" data-faixa="recomendado">Recomendada</span>');
    expect(first).toMatch(/<meter class="score-meter block" min="0" max="100" low="40" high="70" optimum="100" value="\d+" aria-hidden="true"><\/meter>/);
    expect(first).toMatch(/<a href="\/conta\/analises" aria-current="page">Histórico<\/a>/);
    expect(first).toContain("Com fatos lidos pela IA");
    expect(first).toContain("Código da análise");
    const next = nextHref(first) as string;
    expect(next).toBeDefined();
    const second = await (await get(next, withSession(session))).text();
    expect(rowIds(second)).toEqual([...ids].reverse().slice(20));
    expect(nextHref(second)).toBeUndefined();
    expect(second).toMatch(/<a href="\/conta\/analises"[^>]*data-paginacao="comeco"/);
    // O cursor da página vai nos formulários, para a avaliação voltar à mesma página.
    const cursor = new URL(next, portal).searchParams.get("cursor") as string;
    expect(second).toContain(`<input type="hidden" name="cursor" value="${cursor}"/>`);
    expect(first).not.toContain('name="cursor"');
    expect(lists().map((request) => request.url)).toEqual(["/v1/account/analyses", `/v1/account/analyses?cursor=${cursor}`]);
    // A API recebe só a lista fechada de cabeçalhos.
    for (const request of lists()) {
      expect(Object.keys(request.headers).sort()).toEqual(expect.arrayContaining(["accept", "authorization"]));
      for (const name of ["cookie", "origin", "referer", "x-forwarded-for"]) expect(request.headers[name]).toBeUndefined();
    }
  });

  it("(ADR-037 §4, condição 7) a vaga na linha: o cargo como link seguro, a empresa como texto escapado, o detalhe por dimensão; sem nada, o aviso", async () => {
    const session = await login();
    api.history.set(OWNER, true);
    const [plain, full, noTitle] = plant(3) as [string, string, string];
    const row = (id: string) => api.analyses.find((entry) => entry.id === id) as (typeof api.analyses)[number];
    Object.assign(row(full), {
      jobTitle: "Dev & Cia",
      jobCompany: 'Acme "Ltda"',
      jobUrl: "https://acme.gupy.io/jobs/1",
      scoreDetail: [{ dimension: "modelo_trabalho", outcome: "nao_atende", importance: "eliminatorio" }],
    });
    Object.assign(row(noTitle), { jobUrl: "https://acme.gupy.io/jobs/2" });
    const html = await (await get(PAGINA, withSession(session))).text();
    const tr = (id: string) => new RegExp(`<tr[^>]*data-analise="${id}"[\\s\\S]*?</tr>`).exec(html)?.[0] ?? "";
    const link = /<a [^>]*data-vaga="link"[^>]*>[^<]*<\/a>/.exec(tr(full))?.[0] ?? "";
    expect(link).toContain('href="https://acme.gupy.io/jobs/1"');
    expect(link).toContain('rel="noopener noreferrer nofollow"');
    expect(link.toLowerCase()).toContain('referrerpolicy="no-referrer"');
    expect(link).not.toContain("target=");
    expect(link).toContain(">Dev &amp; Cia</a>");
    expect(tr(full)).toContain("Acme &quot;Ltda&quot;");
    expect(tr(full)).toMatch(/data-resultado="nao_atende"><span[^>]*>Modelo de trabalho<\/span>: Não atende \(eliminatório\)/);
    expect(tr(noTitle)).toContain(">Abrir a vaga</a>");
    expect(tr(plain)).toContain("Sem cargo nem empresa guardados");
    expect(tr(plain)).not.toMatch(/data-detalhe|data-vaga/);
  });

  it("(PH2, PH3) a query fora da forma e o cursor adulterado: link inválido, com o começo; só o cursor bem formado chega à API", async () => {
    const session = await login();
    api.history.set(OWNER, true);
    plant(2);
    for (const query of ["?cursor=a%2Fb", "?pagina=2", "?cursor=abc&cursor=def", `?cursor=${"x".repeat(161)}`, "?cursor=abc&destino=https%3A%2F%2Fevil.invalid"]) {
      const html = await (await get(`${PAGINA}${query}`, withSession(session))).text();
      expect(html, query).toContain('data-historico="link_invalido"');
      expect(html, query).toMatch(/<a href="\/conta\/analises"[^>]*data-paginacao="comeco"/);
      expect(html, query).not.toContain("<table");
    }
    expect(lists()).toHaveLength(0);
    // Bem formado por fora, adulterado por dentro: a API recusa (400), e a página diz o mesmo.
    const forged = Buffer.from(JSON.stringify(["2026-11-20 10:00:00", "x"])).toString("base64url");
    expect(await (await get(`${PAGINA}?cursor=${forged}`, withSession(session))).text()).toContain('data-historico="link_invalido"');
    expect(lists().map((request) => request.url)).toEqual([`/v1/account/analyses?cursor=${forged}`]);
  });

  it("(PH5) a API fora: indisponível, sem tabela e sem o texto do servidor", async () => {
    const session = await login();
    api.mode = { kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" };
    const html = await (await get(PAGINA, withSession(session))).text();
    expect(html).toContain('data-historico="indisponivel"');
    expect(html).toContain("Não deu para carregar o histórico agora.");
    expect(html).not.toContain("Serviço indisponível");
    expect(html).not.toContain("<table");
  });

  it("(PH8, PH10) avaliar: os dois formulários por linha, o 303 com o aviso, a linha relida com a avaliação; o 404 e o formulário adulterado", async () => {
    const session = await login();
    api.history.set(OWNER, true);
    const [id] = plant(1) as [string];
    const html = await (await get(PAGINA, withSession(session))).text();
    const forms = [...html.matchAll(/<form\b[^>]*data-avaliar[^>]*>/g)].map((match) => match[0]);
    expect(forms).toHaveLength(2);
    for (const form of forms) expect(form).toContain('action="/conta/analises/avaliar"');
    expect(html).toContain(`<input type="hidden" name="analise" value="${id}"/>`);
    expect(html).toContain('<option value="nenhum" selected="">Sem motivo</option>');
    // Sem avaliação, os botões ficam abertos na linha: nenhum "Alterar avaliação" (HITL-066; F1-UX-02).
    expect(html).not.toContain("<details");
    const done = await rate(session, [["analise", id], ["acordo", "discordo"], ["motivo", "nota_baixa_demais"]]);
    expect(done.status).toBe(303);
    expect(done.headers.get("location")).toBe(`${portal}${PAGINA}?aviso=avaliacao_registrada`);
    expect(feedbackPosts().map((request) => [request.url, request.body])).toEqual([[`/v1/analyses/${id}/feedback`, JSON.stringify({ agreement: "discordo", reason: "nota_baixa_demais" })]]);
    expect(feedbackPosts()[0]?.headers.origin).toBeUndefined();
    const after = await (await get(`${PAGINA}?aviso=avaliacao_registrada`, withSession(session))).text();
    expect(after).toContain("Avaliação registrada.");
    expect(after).toContain("Você discordou da nota: A nota está baixa demais");
    // Com a avaliação registrada, a linha mostra o status e um "Alterar avaliação" fechado, com os dois formulários dentro.
    const details = after.slice(after.indexOf("<details"), after.indexOf("</details>"));
    expect(details).toMatch(/^<details data-alterar=""[^>]*><summary[^>]*>Alterar avaliação<\/summary>/);
    expect([...details.matchAll(/<form\b[^>]*>/g)]).toHaveLength(2);
    expect(after.indexOf("Você discordou da nota")).toBeLessThan(after.indexOf("<details"));
    // A análise que não está guardada: aviso próprio.
    const missing = await rate(session, [["analise", "11111111-2222-4333-8444-555555555555"], ["acordo", "concordo"]]);
    expect(missing.headers.get("location")).toBe(`${portal}${PAGINA}?aviso=avaliacao_nao_encontrada`);
    // O formulário adulterado não chega à API.
    const before = feedbackPosts().length;
    for (const pairs of [
      [["analise", id], ["acordo", "concordo"], ["usuario", OWNER]],
      [["analise", id], ["acordo", "concordo"], ["motivo", "outro"]],
      [["analise", `${id}/../x`], ["acordo", "concordo"]],
    ] as const) {
      expect((await rate(session, pairs)).headers.get("location"), JSON.stringify(pairs)).toBe(`${portal}${PAGINA}?aviso=avaliacao_recusada`);
    }
    expect(feedbackPosts()).toHaveLength(before);
  });

  it("(ADR-040) os filtros: o formulário GET, a paginação e a avaliação guardam o filtro; a busca é texto escapado", async () => {
    const session = await login();
    api.history.set(OWNER, true);
    const ids = plant(23);
    for (const entry of api.analyses) Object.assign(entry, { jobTitle: 'Dev "R&D"' });
    Object.assign(api.analyses[0] as object, { verdict: "foge" });
    const html = await (await get(`${PAGINA}?veredito=recomendado&busca=dev+%22r%26d%22`, withSession(session))).text();
    expect(rowIds(html)).toEqual([...ids].reverse().slice(0, 20));
    const form = /<form\b[^>]*data-filtros[^>]*>/.exec(html)?.[0];
    expect(form).toContain('method="get"');
    expect(form).toContain('action="/conta/analises"');
    expect(html).toContain('<option value="recomendado" selected="">Recomendada</option>');
    expect(html).toContain('value="dev &quot;r&amp;d&quot;"');
    const next = /<a href="([^"]+)"[^>]*data-paginacao="proxima"/.exec(html)?.[1]?.replaceAll("&amp;", "&") as string;
    expect(next).toMatch(/^\/conta\/analises\?cursor=[\w-]+&veredito=recomendado&busca=dev\+%22r%26d%22$/);
    const second = await (await get(next, withSession(session))).text();
    expect(rowIds(second)).toEqual([...ids].reverse().slice(20, 22));
    expect(second).toContain('<input type="hidden" name="veredito" value="recomendado"/>');
    const none = await (await get(`${PAGINA}?busca=nada`, withSession(session))).text();
    expect(none).toContain('data-historico-estado="vazia_com_filtro"');
    expect(none).toContain("Limpar filtros");
    const before = lists().length;
    const short = await (await get(`${PAGINA}?busca=a`, withSession(session))).text();
    expect(short).toContain('data-historico="busca_invalida"');
    expect(short).toContain('aria-invalid="true"');
    expect(lists()).toHaveLength(before);
  });

  it("(ADR-040) a planilha: anexo CSV em UTF-8 com BOM, no-store, sem GET e sem outra origem; e o arquivo acima de 4,5 MB sai inteiro", async () => {
    const session = await login();
    const headers = { cookie: `${COOKIE_NAMES.sessao}=${session}`, origin: portal, "sec-fetch-site": "same-origin" };
    const post = (over: Record<string, string> = {}) => fetch(`${portal}${PAGINA}/planilha`, { method: "POST", redirect: "manual", headers: { ...headers, ...over } });
    api.history.set(OWNER, true);
    plant(1);
    Object.assign(api.analyses[0] as object, { jobTitle: "=1+1" });
    expect((await get(`${PAGINA}/planilha`, withSession(session))).status).toBe(405);
    expect((await post({ origin: "https://evil.invalid" })).status).toBe(403);
    expect(api.requests).toHaveLength(0);
    const response = await post();
    expect([response.status, response.headers.get("content-type"), response.headers.get("cache-control"), response.headers.get("content-disposition")]).toEqual([200, "text/csv; charset=utf-8", "no-store", 'attachment; filename="trampo-analises.csv"']);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toContain(`"'=1+1"`);
    // QA-05: o pior tamanho que a Vercel recusaria sem streaming. O JSON é o arquivo maior.
    api.analyses.length = 0;
    plant(9_000);
    const detail = ["stack", "modelo_trabalho", "senioridade", "contrato", "salario", "localizacao", "idiomas", "beneficios", "red_flags"].map((dimension) => ({ dimension, outcome: "atende_parcialmente", importance: "eliminatorio" }));
    for (const entry of api.analyses) Object.assign(entry, { createdAt: "2026-11-20T10:00:00.000Z", scoreDetail: detail });
    const big = await fetch(`${portal}/conta/dados/exportar`, { method: "POST", redirect: "manual", headers });
    expect(big.headers.get("content-length")).toBeNull();
    const text = await big.text();
    expect(text.length).toBeGreaterThan(4_500_000);
    expect((JSON.parse(text) as { analyses: unknown[] }).analyses).toHaveLength(9_000);
  });

  it("(ADR-040) o painel da /conta: os números, os critérios e os links dos vereditos; a falha dele não derruba a página", async () => {
    const session = await login();
    expect(await (await get("/conta", withSession(session))).text()).toContain('data-painel="desligado"');
    api.history.set(OWNER, true);
    expect(await (await get("/conta", withSession(session))).text()).toContain('data-painel="vazio"');
    plant(2);
    Object.assign(api.analyses[0] as object, { verdict: "altamente_recomendado", score: 91, jobTitle: "CANARIO-CARGO", scoreDetail: [{ dimension: "salario", outcome: "nao_atende", importance: "ponderado" }] });
    const html = await (await get("/conta", withSession(session))).text();
    const figure = (id: string) => new RegExp(`data-resumo="${id}">([^<]*)<`).exec(html)?.[1];
    expect(["total", "altamente", "recomendadas", "media"].map(figure)).toEqual(["2", "1", "1", "81"]);
    expect(html).toMatch(/<span>Salário<\/span><span[^>]*>1 vaga<\/span>/);
    expect(html).toContain('href="/conta/analises?veredito=altamente_recomendado"');
    expect(html).not.toContain("CANARIO-CARGO");
    api.mode = { kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" };
    const down = await get("/conta", withSession(session));
    expect(down.status).toBe(200);
    const text = await down.text();
    expect(text).toContain('data-painel="indisponivel"');
    expect(text).toContain("Você está conectado.");
  });

  it("(ADR-040 D6) comparar: as caixas e o formulário GET, as duas lado a lado com o destaque, a orientação e a mesma resposta para o que não é da pessoa", async () => {
    const session = await login();
    const page = (query: string) => get(`${PAGINA}/comparar${query}`, withSession(session));
    api.history.set(OWNER, true);
    const [a] = plant(1) as [string];
    // Com uma análise só, não há o que comparar.
    expect(await (await get(PAGINA, withSession(session))).text()).not.toContain("data-comparar");
    api.analyses.length = 0;
    const [, b, foreign] = plant(3) as [string, string, string];
    Object.assign(api.analyses[0] as object, { score: 40, verdict: "foge", jobTitle: 'Dev & "Cia"', jobUrl: "https://acme.gupy.io/jobs/1", scoreDetail: [{ dimension: "salario", outcome: "nao_atende", importance: "ponderado" }] });
    Object.assign(api.analyses[1] as object, { scoreDetail: [{ dimension: "salario", outcome: "atende", importance: "ponderado" }, { dimension: "stack", outcome: "atende", importance: "ponderado" }] });
    const history = await (await get(PAGINA, withSession(session))).text();
    const compareForm = /<form\b[^>]*data-comparar[^>]*>/.exec(history)?.[0] ?? "";
    for (const attribute of ['id="comparar"', 'method="get"', 'action="/conta/analises/comparar"']) expect(compareForm).toContain(attribute);
    expect([...history.matchAll(/<input type="checkbox"[^>]*form="comparar"[^>]*>/g)]).toHaveLength(3);

    const response = await page(`?analise=${a}&analise=${b}`);
    expect(response.status).toBe(200);
    expectSecurityHeaders(response, "comparar");
    expect(response.headers.get("cache-control")).toContain("no-store");
    const html = await response.text();
    expect(html).toContain('data-comparacao="comparacao"');
    expect(html).toContain("A Vaga 2 tem 30 pontos a mais.");
    expect(html).toContain("Dev &amp; &quot;Cia&quot;</a>");
    const differs = [...html.matchAll(/<tr data-linha="(\w+)" data-difere="(\w+)"><th scope="row">([^<]+?) ?</g)].map((match) => [match[1], match[2], match[3]]);
    expect(differs).toEqual([["vaga", "nao", "Vaga"], ["data", "nao", "Data"], ["nota", "sim", "Nota"], ["veredito", "sim", "Veredito"], ["criterio", "nao", "Tecnologias"], ["criterio", "sim", "Salário"]]);
    expect(html).toContain("Não guardado");

    for (const [query, text] of [["", "Nenhuma vaga marcada."], [`?analise=${a}`, "Só uma vaga marcada."], [`?analise=${a}&analise=${b}&analise=${foreign}`, "Mais de duas vagas marcadas."]] as const) {
      const guided = await page(query);
      expect(guided.status, query).toBe(200);
      expect(await guided.text(), query).toContain(text);
    }
    api.foreign.add(foreign);
    // Uma tela só para os três casos: fora o nonce e os códigos do endereço, nada muda.
    const main = async (id: string) => /<main[\s\S]*<\/main>/.exec(await (await page(`?analise=${a}&analise=${id}`)).text())?.[0];
    const [ofOther, invented, malformed] = [await main(foreign), await main("11111111-2222-4333-8444-555555555555"), await main("x")];
    expect(ofOther).toContain("Não encontramos as duas análises");
    expect([invented, malformed]).toEqual([ofOther, ofOther]);
    expect((await get(`${PAGINA}/comparar?analise=${a}&analise=${b}`)).status).toBe(307);
  });

  it("(PH11) nenhum parâmetro ou cabeçalho muda o destino da avaliação (sem open redirect)", async () => {
    const session = await login();
    const hostile = { "x-forwarded-host": "evil.invalid", referer: "https://evil.invalid/" };
    const response = await fetch(`${portal}${AVALIAR}?destino=https://evil.invalid&next=//evil.invalid`, {
      method: "POST",
      redirect: "manual",
      headers: { cookie: `${COOKIE_NAMES.sessao}=${session}`, origin: portal, "sec-fetch-site": "same-origin", "content-type": FORM, ...hostile },
      body: new URLSearchParams({ analise: "11111111-2222-4333-8444-555555555555", acordo: "concordo" }).toString(),
    });
    expect(response.headers.get("location")).toBe(`${portal}${PAGINA}?aviso=avaliacao_nao_encontrada`);
  });
});

describe("SR-12", () => {
  it("nada sensível na saída do processo do portal", () => {
    expect(secrets.size).toBeGreaterThan(Object.keys(GOTRUE_CANARIES).length - 1);
    for (const secret of secrets) expect(output).not.toContain(secret);
    // ADR-028 condição 10: a pretensão nunca vai a log.
    expect(output).not.toContain(SALARY_CANARY_TEXT);
    expect(output).not.toContain("RASCUNHO-DE-TESTE");
  });
});
