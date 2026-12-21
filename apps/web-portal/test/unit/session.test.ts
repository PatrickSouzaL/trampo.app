import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { parsePortalConfig, type PortalConfig } from "../../src/server/config";
import { COOKIE_NAMES, type CookieWrite } from "../../src/server/cookies";
import { createGotrueClient } from "../../src/server/gotrue";
import { SEAL_PURPOSES, createSealer } from "../../src/server/seal";
import { PORTAL_SESSION_POLICY, createPortalAuth, type PortalAuth, type Redirect } from "../../src/server/session";
import { createAccessTokenVerifier } from "../../src/server/verifier";
import { GOTRUE_CANARIES, startFakeGotrue, type FakeGotrue } from "../support/fake-gotrue";

const PUBLISHABLE = ["sb", "publishable", "p".repeat(24)].join("_");
const PORTAL = "http://127.0.0.1:3999";
let fake: FakeGotrue;
let config: PortalConfig;
let clock = { ms: Date.now() };
let pending: Array<Promise<unknown>> = [];
let auth: PortalAuth;

const nowS = (): number => Math.floor(clock.ms / 1_000);

beforeAll(async () => {
  fake = await startFakeGotrue({ publishableKey: PUBLISHABLE, allowedRedirects: [`${PORTAL}/auth/retorno`] });
  config = parsePortalConfig({
    PORTAL_ORIGIN: PORTAL,
    SUPABASE_URL: fake.url.origin,
    SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
    API_ORIGIN: "http://127.0.0.1:3998",
    PORTAL_SEAL_KEYS: `a1:${randomBytes(32).toString("base64url")}`,
    PORTAL_SEAL_ACTIVE_KEY: "a1",
  });
});
afterAll(() => fake.close());
beforeEach(() => {
  fake.mode = { kind: "normal" };
  fake.hookRefuses = false;
  fake.claims = {};
  fake.expiresIn = 900;
  fake.requests.length = 0;
  fake.logouts.length = 0;
  clock = { ms: Date.now() };
  pending = [];
  auth = createPortalAuth({
    config,
    gotrue: createGotrueClient({ supabaseUrl: config.supabaseUrl, publishableKey: PUBLISHABLE, timeoutMs: 500 }),
    verifier: createAccessTokenVerifier({ issuer: config.issuer, jwksUrl: config.jwksUrl }),
    now: () => clock.ms,
    defer: (task) => pending.push(task),
  });
});

const sessaoSealer = () => createSealer(config.sealKeys, SEAL_PURPOSES.sessao, PORTAL);
const fluxoSealer = () => createSealer(config.sealKeys, SEAL_PURPOSES.fluxo, PORTAL);
const cookieOf = (result: { readonly cookies: readonly CookieWrite[] }, name: string) => result.cookies.find((cookie) => cookie.name === name);
const tokenCalls = () => fake.requests.filter((request) => request.url.startsWith("/auth/v1/token"));

/**
 * O navegador seguindo o `authorize`: devolve a query do retorno. O destino tem de ser o retorno do portal: com a regra
 * real do GoTrue no simulado, um `redirect_to` fora da Redirect URL exata cai no Site URL (ADR-027 §13, C13.5).
 */
async function followAuthorize(location: string): Promise<URLSearchParams> {
  const response = await fetch(location, { redirect: "manual" });
  const target = new URL(response.headers.get("location") as string);
  expect(`${target.origin}${target.pathname}`).toBe(`${PORTAL}/auth/retorno`);
  return target.searchParams;
}

async function login(): Promise<{ readonly session: CookieWrite; readonly result: Redirect }> {
  const start = await auth.startLogin({ provider: "github", secFetchSite: "same-origin" });
  const flow = cookieOf(start, COOKIE_NAMES.fluxo) as CookieWrite;
  const result = await auth.completeLogin({ search: await followAuthorize(start.location), flowCookie: flow.value });
  return { session: cookieOf(result, COOKIE_NAMES.sessao) as CookieWrite, result };
}

/** Cookie de sessão montado à mão (idade, inatividade, sid). */
function sealSession(payload: Record<string, unknown>): string {
  return sessaoSealer().seal(JSON.stringify(payload)) as string;
}

describe("startLogin (ADR-027 D2 passo 1)", () => {
  it.each(["same-origin", "none"])("Sec-Fetch-Site %s: 303 para o authorize com os 4 parâmetros e o cookie do fluxo", async (site) => {
    const result = await auth.startLogin({ provider: "google", secFetchSite: site });
    const url = new URL(result.location);
    expect(url.origin + url.pathname).toBe(`${fake.url.origin}/auth/v1/authorize`);
    expect([...url.searchParams.keys()]).toEqual(["provider", "redirect_to", "code_challenge", "code_challenge_method"]);
    expect(url.searchParams.get("provider")).toBe("google");
    expect(url.searchParams.get("code_challenge_method")).toBe("s256");
    // A Redirect URL exata, byte a byte: o GoTrue casa a allow-list contra a URL inteira, com a query (§13, C13.1).
    expect(url.searchParams.get("redirect_to")).toBe(`${PORTAL}/auth/retorno`);
    const flow = cookieOf(result, COOKIE_NAMES.fluxo) as CookieWrite;
    expect(flow.maxAge).toBe(300);
    const payload = JSON.parse(fluxoSealer().open(flow.value) as string) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(["iat", "p", "v"]);
    expect(payload["p"]).toBe("google");
    // O verifier só existe selado no cookie: nunca na URL.
    expect(result.location).not.toContain(payload["v"] as string);
    expect(url.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(fake.requests).toHaveLength(0);
  });

  it.each([
    ["cross-site", "github"],
    ["same-site", "github"],
    [null, "github"],
    ["same-origin", "gitlab"],
    ["same-origin", null],
    ["same-origin", "GitHub"],
  ])("Sec-Fetch-Site %s e provedor %s: aviso, sem cookie e sem rede", async (site, provider) => {
    const result = await auth.startLogin({ provider, secFetchSite: site });
    expect(result).toEqual({ kind: "redirect", location: `${PORTAL}/?aviso=entrada_recusada`, cookies: [] });
  });
});

describe("o GoTrue simulado segue a regra real do redirect_to (ADR-027 §13, C13.5; a tabela da sonda)", () => {
  const destinationOf = async (redirectTo: string): Promise<string> => {
    const authorize = new URL("/auth/v1/authorize", fake.url);
    authorize.search = new URLSearchParams({ provider: "github", redirect_to: redirectTo, code_challenge: "c".repeat(43), code_challenge_method: "s256" }).toString();
    const target = new URL((await fetch(authorize, { redirect: "manual" })).headers.get("location") as string);
    expect([...target.searchParams.keys()].at(-1)).toBe("code");
    return `${target.origin}${target.pathname}`;
  };

  it.each([
    ["a Redirect URL exata", `${PORTAL}/auth/retorno`, `${PORTAL}/auth/retorno`],
    ["a exata com o fragmento (o GoTrue casa sem ele)", `${PORTAL}/auth/retorno#x`, `${PORTAL}/auth/retorno`],
    ["a exata com ?st= (o HITL-052)", `${PORTAL}/auth/retorno?st=${"s".repeat(22)}`, "https://site-url.invalid/"],
    ["a exata com barra final", `${PORTAL}/auth/retorno/`, "https://site-url.invalid/"],
    ["outro caminho no host do portal", `${PORTAL}/conta`, "https://site-url.invalid/"],
    ["o host do Site URL, qualquer caminho e query (o caminho da extensão)", "https://site-url.invalid/auth?st=x", "https://site-url.invalid/auth"],
  ])("%s", async (_caso, redirectTo, expected) => {
    expect(await destinationOf(redirectTo)).toBe(expected);
  });
});

describe("completeLogin (ADR-027 D2 passo 2)", () => {
  it("troca, verifica, sela a sessão e vai para /conta; o cookie do fluxo é apagado", async () => {
    const { session, result } = await login();
    expect(result.location).toBe(`${PORTAL}/conta`);
    expect(cookieOf(result, COOKIE_NAMES.fluxo)).toEqual({ name: COOKIE_NAMES.fluxo, value: "", maxAge: 0 });
    expect(session.maxAge).toBe(PORTAL_SESSION_POLICY.maxAgeSeconds);
    const payload = JSON.parse(sessaoSealer().open(session.value) as string) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(["at", "ate", "iat", "rt", "sid", "sst"]);
    expect(payload["sst"]).toBe(nowS());
    expect(JSON.stringify(result)).not.toContain(GOTRUE_CANARIES.email);
  });

  async function started() {
    const start = await auth.startLogin({ provider: "github", secFetchSite: "same-origin" });
    const flow = cookieOf(start, COOKIE_NAMES.fluxo) as CookieWrite;
    const search = await followAuthorize(start.location);
    fake.requests.length = 0;
    return { flow, search };
  }

  const failed = (notice: string) => ({ kind: "redirect", location: `${PORTAL}/?aviso=${notice}`, cookies: [{ name: COOKIE_NAMES.fluxo, value: "", maxAge: 0 }] });

  it("o retorno do GoTrue traz só a chave code, na forma exata (o mesmo que o job db prova no GoTrue real)", async () => {
    const { search } = await started();
    expect([...search.keys()]).toEqual(["code"]);
    expect(search.get("code")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it.each([
    ["o st antigo junto do code", (s: URLSearchParams) => s.append("st", "x".repeat(22))],
    ["sem code", (s: URLSearchParams) => s.delete("code")],
    ["code repetido", (s: URLSearchParams) => s.append("code", s.get("code") as string)],
    ["chave extra", (s: URLSearchParams) => s.append("redirect_to", "https://evil.invalid")],
    ["chave vazia", (s: URLSearchParams) => s.append("", "x")],
    ["erro do IdP", (s: URLSearchParams) => (s.delete("code"), s.append("error", "access_denied"))],
    ["erro do IdP junto do code", (s: URLSearchParams) => s.append("error_code", "bad_oauth_state")],
    ["code fora da forma", (s: URLSearchParams) => s.set("code", "abc_def_ghi")],
    ["code em maiúsculas", (s: URLSearchParams) => s.set("code", (s.get("code") as string).toUpperCase())],
    ["code com sufixo", (s: URLSearchParams) => s.set("code", `${s.get("code") as string}0`)],
    ["code vazio", (s: URLSearchParams) => s.set("code", "")],
  ])("query hostil (%s): login_falhou sem chamar o GoTrue", async (_caso, mutate) => {
    const { flow, search } = await started();
    mutate(search);
    expect(await auth.completeLogin({ search, flowCookie: flow.value })).toEqual(failed("login_falhou"));
    expect(fake.requests).toHaveLength(0);
  });

  it("cookie do fluxo ausente, adulterado, de outra finalidade ou vencido: sem rede", async () => {
    const { flow, search } = await started();
    const sessaoComoFluxo = sealSession({ v: "x" });
    // QA-03 (sessão 55): a tag GCM de 16 bytes termina num de 4 caracteres (A, Q, g, w), e o cookie terminava em "AA" em
    // 1 de 256 rodadas (medido: 780 em 200 mil): o "adulterado" era o próprio cookie. O par trocado é sempre outro.
    const adulterado = `${flow.value.slice(0, -2)}${flow.value.endsWith("AA") ? "AQ" : "AA"}`;
    expect(adulterado).not.toBe(flow.value);
    for (const value of [undefined, adulterado, sessaoComoFluxo]) {
      expect(await auth.completeLogin({ search, flowCookie: value })).toEqual(failed("login_falhou"));
    }
    clock.ms += 301_000;
    expect(await auth.completeLogin({ search, flowCookie: flow.value })).toEqual(failed("login_falhou"));
    expect(fake.requests).toHaveLength(0);
  });

  it("payload do fluxo fora da forma não vale, inclusive a forma antiga com o st (o cookie em curso no deploy, §13)", async () => {
    const { flow, search } = await started();
    const own = JSON.parse(fluxoSealer().open(flow.value) as string) as Record<string, unknown>;
    const forged = fluxoSealer().seal(JSON.stringify({ ...own, extra: 1 })) as string;
    const legacy = fluxoSealer().seal(JSON.stringify({ ...own, st: "s".repeat(22) })) as string;
    const notJson = fluxoSealer().seal("{") as string;
    for (const value of [forged, legacy, notJson]) expect(await auth.completeLogin({ search, flowCookie: value })).toEqual(failed("login_falhou"));
    expect(fake.requests).toHaveLength(0);
    // Controle: o mesmo retorno com o cookie certo troca.
    expect((await auth.completeLogin({ search, flowCookie: flow.value })).location).toBe(`${PORTAL}/conta`);
  });

  it("o código de um fluxo com o cookie de outro (CSRF de login, T41): o GoTrue recusa pelo PKCE, login_falhou, uma chamada só", async () => {
    const a = await started();
    const b = await auth.startLogin({ provider: "github", secFetchSite: "same-origin" });
    const otherFlow = (cookieOf(b, COOKIE_NAMES.fluxo) as CookieWrite).value;
    fake.requests.length = 0;
    expect(await auth.completeLogin({ search: a.search, flowCookie: otherFlow })).toEqual(failed("login_falhou"));
    expect(tokenCalls()).toHaveLength(1);
  });

  it.each([
    ["503", { kind: "responde", status: 503, body: "" }],
    ["prazo", { kind: "trava" }],
  ] as const)("GoTrue %s: servico_indisponivel, sem nova tentativa", async (_caso, mode) => {
    const { flow, search } = await started();
    fake.mode = mode;
    expect(await auth.completeLogin({ search, flowCookie: flow.value })).toEqual(failed("servico_indisponivel"));
    expect(tokenCalls()).toHaveLength(1);
  });

  it.each([
    ["amr password", { amr: [{ method: "password", timestamp: 1 }] }, "login_falhou"],
    ["sem session_id", { sessionId: null }, "login_falhou"],
    ["access acima de 2.400 caracteres", { extra: { pad: "p".repeat(2_400) } }, "servico_indisponivel"],
  ] as const)("access recusado na entrada (%s): aviso e logout da sessão órfã", async (_caso, claims, notice) => {
    const { flow, search } = await started();
    fake.claims = claims;
    expect(await auth.completeLogin({ search, flowCookie: flow.value })).toEqual(failed(notice));
    await Promise.all(pending);
    expect(fake.requests.at(-1)?.url).toBe("/auth/v1/logout?scope=local");
  });

  it("JWKS fora: servico_indisponivel e logout da órfã", async () => {
    const { flow, search } = await started();
    const offline = createPortalAuth({
      config,
      gotrue: createGotrueClient({ supabaseUrl: config.supabaseUrl, publishableKey: PUBLISHABLE, timeoutMs: 500 }),
      verifier: { verify: () => Promise.resolve({ ok: false, reason: "indisponivel" }) },
      now: () => clock.ms,
      defer: (task) => pending.push(task),
    });
    expect(await offline.completeLogin({ search, flowCookie: flow.value })).toEqual(failed("servico_indisponivel"));
    await Promise.all(pending);
    expect(fake.requests.at(-1)?.url).toBe("/auth/v1/logout?scope=local");
  });
});

describe("resolveSession: a renovação no proxy (ADR-027 D6)", () => {
  it("sem cookie: ausente, sem mexer em nada", async () => {
    expect(await auth.resolveSession(undefined)).toEqual({ state: "ausente" });
  });

  it("cookie que não abre ou fora da forma: ausente e apagado", async () => {
    const clear = { name: COOKIE_NAMES.sessao, value: "", maxAge: 0 };
    expect(await auth.resolveSession("lixo")).toEqual({ state: "ausente", cookie: clear });
    expect(await auth.resolveSession(sealSession({ at: "x" }))).toEqual({ state: "ausente", cookie: clear });
    expect(await auth.resolveSession(sessaoSealer().seal("[") as string)).toEqual({ state: "ausente", cookie: clear });
  });

  it("access com mais de 60 s pela frente: ativa, sem rede", async () => {
    const { session } = await login();
    fake.requests.length = 0;
    clock.ms += (900 - 61) * 1_000;
    expect(await auth.resolveSession(session.value)).toEqual({ state: "ativa" });
    expect(fake.requests).toHaveLength(0);
  });

  it("perto do fim: renova, sela de novo com o mesmo sst e o Max-Age que falta das 24 h", async () => {
    const { session } = await login();
    const before = JSON.parse(sessaoSealer().open(session.value) as string) as Record<string, number | string>;
    clock.ms += 850_000;
    const result = await auth.resolveSession(session.value);
    expect(result.state).toBe("ativa");
    const after = JSON.parse(sessaoSealer().open(result.cookie?.value as string) as string) as Record<string, number | string>;
    expect(after["sst"]).toBe(before["sst"]);
    expect(after["iat"]).toBe(nowS());
    expect(after["rt"]).not.toBe(before["rt"]);
    expect(after["sid"]).toBe(before["sid"]);
    expect(result.cookie?.maxAge).toBe(PORTAL_SESSION_POLICY.maxAgeSeconds - 850);
  });

  it("idade acima de 24 h ou inatividade acima de 4 h: expirada, apagado, sem rede", async () => {
    const base = { at: "a.b.c", rt: "r", sid: randomUUID(), ate: nowS() + 900 };
    const clear = { name: COOKIE_NAMES.sessao, value: "", maxAge: 0 };
    expect(await auth.resolveSession(sealSession({ ...base, sst: nowS() - 86_401, iat: nowS() }))).toEqual({ state: "expirada", cookie: clear });
    expect(await auth.resolveSession(sealSession({ ...base, sst: nowS() - 86_400, iat: nowS() - 14_401 }))).toEqual({ state: "expirada", cookie: clear });
    expect(fake.requests).toHaveLength(0);
  });

  it("a recusa do hook (403 unknown) vira expirada com o cookie apagado, uma chamada só", async () => {
    const { session } = await login();
    fake.requests.length = 0;
    clock.ms += 850_000;
    fake.hookRefuses = true;
    expect(await auth.resolveSession(session.value)).toEqual({ state: "expirada", cookie: { name: COOKIE_NAMES.sessao, value: "", maxAge: 0 } });
    expect(tokenCalls()).toHaveLength(1);
  });

  it.each([
    ["503", { kind: "responde", status: 503, body: "" }],
    ["429", { kind: "responde", status: 429, body: JSON.stringify({ error_code: "over_request_rate_limit" }) }],
    ["403 em HTML", { kind: "responde", status: 403, body: "<html/>", contentType: "text/html" }],
  ] as const)("GoTrue %s: indisponível e o cookie fica (T30), sem nova tentativa", async (_caso, mode) => {
    const { session } = await login();
    fake.requests.length = 0;
    clock.ms += 850_000;
    fake.mode = mode;
    expect(await auth.resolveSession(session.value)).toEqual({ state: "indisponivel" });
    expect(tokenCalls()).toHaveLength(1);
  });

  it("pode ter rotacionado: uma nova tentativa com o mesmo refresh, que o reuso de 10 s aceita", async () => {
    const { session } = await login();
    fake.requests.length = 0;
    clock.ms += 850_000;
    // A 1ª resposta morre no meio do corpo; a 2ª tentativa sai com o modo normal.
    fake.mode = { kind: "corta", vezes: 1 };
    const result = await auth.resolveSession(session.value);
    expect(result.state).toBe("ativa");
    const bodies = tokenCalls().map((request) => request.body);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe(bodies[1]);
  });

  it("pode ter rotacionado duas vezes: indisponível com o cookie", async () => {
    const { session } = await login();
    fake.requests.length = 0;
    clock.ms += 850_000;
    fake.mode = { kind: "corta" };
    expect(await auth.resolveSession(session.value)).toEqual({ state: "indisponivel" });
    expect(tokenCalls()).toHaveLength(2);
  });

  it("access novo de outra sessão (sid divergente) ou com amr password: expirada", async () => {
    const { session } = await login();
    clock.ms += 850_000;
    fake.claims = { sessionId: randomUUID() };
    expect((await auth.resolveSession(session.value)).state).toBe("expirada");
    fake.claims = {};
    const second = await login();
    clock.ms += 850_000;
    fake.claims = { amr: [{ method: "password", timestamp: 1 }] };
    expect((await auth.resolveSession(second.session.value)).state).toBe("expirada");
  });

  it("access novo acima do teto do cookie: indisponível, o cookie antigo fica", async () => {
    const { session } = await login();
    clock.ms += 850_000;
    fake.claims = { extra: { pad: "p".repeat(2_400) } };
    expect(await auth.resolveSession(session.value)).toEqual({ state: "indisponivel" });
  });

  it("JWKS fora depois da renovação: sela os tokens novos e diz indisponível", async () => {
    const { session } = await login();
    clock.ms += 850_000;
    const offline = createPortalAuth({
      config,
      gotrue: createGotrueClient({ supabaseUrl: config.supabaseUrl, publishableKey: PUBLISHABLE, timeoutMs: 500 }),
      verifier: { verify: () => Promise.resolve({ ok: false, reason: "indisponivel" }) },
      now: () => clock.ms,
      defer: (task) => pending.push(task),
    });
    const result = await offline.resolveSession(session.value);
    expect(result.state).toBe("indisponivel");
    expect(result.cookie?.maxAge).toBeGreaterThan(0);
  });
});

describe("readSession: a DAL (ADR-027 D5)", () => {
  it("verifica o access e devolve só o userId", async () => {
    const { session } = await login();
    expect(await auth.readSession(session.value)).toEqual({ ok: true, userId: GOTRUE_CANARIES.userId });
  });

  it("sem cookie, vencida, sid divergente ou access inválido: sem sessão", async () => {
    expect(await auth.readSession(undefined)).toEqual({ ok: false });
    const { session } = await login();
    const payload = JSON.parse(sessaoSealer().open(session.value) as string) as Record<string, unknown>;
    expect(await auth.readSession(sealSession({ ...payload, sid: randomUUID() }))).toEqual({ ok: false });
    expect(await auth.readSession(sealSession({ ...payload, sst: nowS() - 90_000 }))).toEqual({ ok: false });
    expect(await auth.readSession(sealSession({ ...payload, at: "a.b.c" }))).toEqual({ ok: false });
  });
});

describe("logout (ADR-027 D7)", () => {
  const allowed = { origin: PORTAL, secFetchSite: "same-origin" };

  it.each([
    ["sem Origin", { origin: null, secFetchSite: "same-origin" }],
    ["outra origem", { origin: "https://evil.invalid", secFetchSite: "same-origin" }],
    ["Origin null", { origin: "null", secFetchSite: "same-origin" }],
    ["origem com barra", { origin: `${PORTAL}/`, secFetchSite: "same-origin" }],
    ["cross-site", { origin: PORTAL, secFetchSite: "cross-site" }],
    ["sem Sec-Fetch-Site", { origin: PORTAL, secFetchSite: null }],
  ])("%s: 403, cookie intacto e sem rede", async (_caso, input) => {
    const { session } = await login();
    fake.requests.length = 0;
    expect(await auth.logout({ ...input, sessionCookie: session.value })).toEqual({ kind: "forbidden" });
    expect(fake.requests).toHaveLength(0);
  });

  it("apaga o cookie e encerra a sessão no GoTrue com escopo local", async () => {
    const { session } = await login();
    const sid = (JSON.parse(sessaoSealer().open(session.value) as string) as Record<string, string>)["sid"] as string;
    expect(await auth.logout({ ...allowed, sessionCookie: session.value })).toEqual({
      kind: "redirect",
      location: `${PORTAL}/?aviso=saiu`,
      cookies: [{ name: COOKIE_NAMES.sessao, value: "", maxAge: 0 }],
    });
    expect(fake.requests.at(-1)?.url).toBe("/auth/v1/logout?scope=local");
    expect(fake.liveSessions.has(sid)).toBe(false);
  });

  it("sem cookie: só apaga", async () => {
    expect(await auth.logout({ ...allowed, sessionCookie: undefined })).toEqual({ kind: "redirect", location: `${PORTAL}/?aviso=saiu`, cookies: [{ name: COOKIE_NAMES.sessao, value: "", maxAge: 0 }] });
    expect(fake.requests).toHaveLength(0);
  });

  it("GoTrue fora: o cookie é apagado assim mesmo, com o aviso saiu_local", async () => {
    const { session } = await login();
    fake.mode = { kind: "responde", status: 503, body: "" };
    expect(await auth.logout({ ...allowed, sessionCookie: session.value })).toEqual({
      kind: "redirect",
      location: `${PORTAL}/?aviso=saiu_local`,
      cookies: [{ name: COOKIE_NAMES.sessao, value: "", maxAge: 0 }],
    });
  });

  it("access perto do fim: renova antes, para o Bearer valer", async () => {
    const { session } = await login();
    clock.ms += 850_000;
    fake.requests.length = 0;
    const result = await auth.logout({ ...allowed, sessionCookie: session.value });
    expect(result.kind === "redirect" && result.location).toBe(`${PORTAL}/?aviso=saiu`);
    expect(fake.requests.map((request) => request.url)).toEqual(["/auth/v1/token?grant_type=refresh_token", "/auth/v1/logout?scope=local"]);
  });

  it("renovação recusada no logout: tenta encerrar assim mesmo, com o access que tem", async () => {
    const { session } = await login();
    clock.ms += 850_000;
    fake.hookRefuses = true;
    fake.requests.length = 0;
    const result = await auth.logout({ ...allowed, sessionCookie: session.value });
    expect(result.kind === "redirect" && result.location).toBe(`${PORTAL}/?aviso=saiu`);
    expect(fake.requests.map((request) => request.url)).toEqual(["/auth/v1/token?grant_type=refresh_token", "/auth/v1/logout?scope=local"]);
  });

  it("o Sair comum não derruba a outra sessão do usuário (a extensão): escopo local, e ela ainda renova", async () => {
    const { session } = await login();
    const other = await fake.addSession();
    fake.requests.length = 0;
    await auth.logout({ ...allowed, sessionCookie: session.value });
    expect(fake.logouts.map((logout) => logout.scope)).toEqual(["local"]);
    expect(fake.liveSessions.has(other.sessionId)).toBe(true);
    expect((await createGotrueClient({ supabaseUrl: config.supabaseUrl, publishableKey: PUBLISHABLE }).refresh(other.refreshToken)).ok).toBe(true);
  });
});

describe("logoutEverywhere: sair de todos os dispositivos (ADR-027 §9.2)", () => {
  const allowed = { origin: PORTAL, secFetchSite: "same-origin" };
  const cleared = [{ name: COOKIE_NAMES.sessao, value: "", maxAge: 0 }];
  const everywhere = { kind: "redirect", location: `${PORTAL}/?aviso=saiu_de_tudo`, cookies: cleared };
  const unconfirmed = { kind: "redirect", location: `${PORTAL}/?aviso=saiu_sem_confirmar`, cookies: cleared };
  const logoutCalls = () => fake.requests.filter((request) => request.url.startsWith("/auth/v1/logout"));
  const accessOf = (cookie: CookieWrite): string => (JSON.parse(sessaoSealer().open(cookie.value) as string) as Record<string, string>)["at"] as string;

  it.each([
    ["sem Origin", { origin: null, secFetchSite: "same-origin" }],
    ["outra origem", { origin: "https://evil.invalid", secFetchSite: "same-origin" }],
    ["Origin null", { origin: "null", secFetchSite: "same-origin" }],
    ["origem com barra", { origin: `${PORTAL}/`, secFetchSite: "same-origin" }],
    ["cross-site", { origin: PORTAL, secFetchSite: "cross-site" }],
    ["same-site", { origin: PORTAL, secFetchSite: "same-site" }],
    ["none (URL digitada)", { origin: PORTAL, secFetchSite: "none" }],
    ["sem Sec-Fetch-Site", { origin: PORTAL, secFetchSite: null }],
  ])("%s: 403, cookie intacto, sem rede e as sessões vivas", async (_caso, input) => {
    const { session } = await login();
    const other = await fake.addSession();
    fake.requests.length = 0;
    expect(await auth.logoutEverywhere({ ...input, sessionCookie: session.value })).toEqual({ kind: "forbidden" });
    expect(fake.requests).toHaveLength(0);
    expect(fake.liveSessions.has(other.sessionId)).toBe(true);
    expect((await auth.readSession(session.value)).ok).toBe(true);
  });

  it("apaga o cookie e encerra TODAS as sessões do usuário com um POST de escopo global", async () => {
    const { session } = await login();
    const other = await fake.addSession();
    fake.requests.length = 0;
    expect(await auth.logoutEverywhere({ ...allowed, sessionCookie: session.value })).toEqual(everywhere);
    expect(fake.requests.map((request) => `${request.method} ${request.url}`)).toEqual(["POST /auth/v1/logout?scope=global"]);
    expect(fake.requests[0]?.headers["authorization"]).toBe(`Bearer ${accessOf(session)}`);
    expect(fake.logouts).toHaveLength(1);
    expect(fake.logouts[0]?.scope).toBe("global");
    expect(fake.logouts[0]?.revoked).toContain(other.sessionId);
    expect(fake.liveSessions.has(other.sessionId)).toBe(false);
    // A outra sessão (a extensão) cai na renovação seguinte.
    expect(await createGotrueClient({ supabaseUrl: config.supabaseUrl, publishableKey: PUBLISHABLE }).refresh(other.refreshToken)).toEqual({ ok: false, reason: "recusado" });
  });

  it("sem cookie, ou com cookie que não abre: apaga e não confirma, sem rede (não há Bearer para o global)", async () => {
    expect(await auth.logoutEverywhere({ ...allowed, sessionCookie: undefined })).toEqual(unconfirmed);
    expect(await auth.logoutEverywhere({ ...allowed, sessionCookie: "s1.a1.AAAA.BBBB.CCCC" })).toEqual(unconfirmed);
    const flow = fluxoSealer().seal(JSON.stringify({ v: "v".repeat(43), st: "s".repeat(22), p: "github", iat: nowS() })) as string;
    expect(await auth.logoutEverywhere({ ...allowed, sessionCookie: flow })).toEqual(unconfirmed);
    expect(fake.requests).toHaveLength(0);
  });

  it("o 403 session_not_found não confirma: a sessão do Bearer já caiu, e a outra continua viva (F1)", async () => {
    const { session } = await login();
    const other = await fake.addSession();
    await createGotrueClient({ supabaseUrl: config.supabaseUrl, publishableKey: PUBLISHABLE }).logout(accessOf(session), "local");
    fake.requests.length = 0;
    expect(await auth.logoutEverywhere({ ...allowed, sessionCookie: session.value })).toEqual(unconfirmed);
    expect(logoutCalls().map((request) => request.url)).toEqual(["/auth/v1/logout?scope=global"]);
    expect(fake.liveSessions.has(other.sessionId)).toBe(true);
  });

  it.each([
    ["403 session_not_found", { kind: "responde", status: 403, body: JSON.stringify({ error_code: "session_not_found" }) }],
    ["403 bad_jwt", { kind: "responde", status: 403, body: JSON.stringify({ error_code: "bad_jwt" }) }],
    ["401 com o corpo", { kind: "responde", status: 401, body: JSON.stringify({ error_code: "no_authorization" }) }],
    ["401 do gateway", { kind: "responde", status: 401, body: JSON.stringify({ message: "Invalid API key" }) }],
    ["429", { kind: "responde", status: 429, body: "" }],
    ["500", { kind: "responde", status: 500, body: "" }],
    ["503", { kind: "responde", status: 503, body: "" }],
    ["prazo", { kind: "trava" }],
    ["resposta cortada", { kind: "corta" }],
    ["redirecionamento", { kind: "redireciona", location: "http://127.0.0.1:1/" }],
  ] as const)("%s: o cookie some, o aviso não promete nada e há um POST só", async (_caso, mode) => {
    const { session } = await login();
    fake.requests.length = 0;
    fake.mode = mode;
    expect(await auth.logoutEverywhere({ ...allowed, sessionCookie: session.value })).toEqual(unconfirmed);
    expect(fake.requests.map((request) => request.url)).toEqual(["/auth/v1/logout?scope=global"]);
  });

  it("conexão recusada: o cookie some e o aviso não promete nada", async () => {
    const { session } = await login();
    const offline = createPortalAuth({
      config,
      gotrue: createGotrueClient({ supabaseUrl: "http://127.0.0.1:1", publishableKey: PUBLISHABLE, timeoutMs: 500 }),
      verifier: createAccessTokenVerifier({ issuer: config.issuer, jwksUrl: config.jwksUrl }),
      now: () => clock.ms,
      defer: (task) => pending.push(task),
    });
    fake.requests.length = 0;
    expect(await offline.logoutEverywhere({ ...allowed, sessionCookie: session.value })).toEqual(unconfirmed);
    expect(fake.requests).toHaveLength(0);
  });

  it("access perto do fim: renova antes, e o Bearer do global é o access novo", async () => {
    const { session } = await login();
    clock.ms += 850_000;
    fake.requests.length = 0;
    expect(await auth.logoutEverywhere({ ...allowed, sessionCookie: session.value })).toEqual(everywhere);
    expect(fake.requests.map((request) => request.url)).toEqual(["/auth/v1/token?grant_type=refresh_token", "/auth/v1/logout?scope=global"]);
    expect(fake.requests[1]?.headers["authorization"]).toBe(`Bearer ${fake.issued.at(-1)?.accessToken}`);
    expect(fake.requests[1]?.headers["authorization"]).not.toBe(`Bearer ${accessOf(session)}`);
  });

  it("com mais de 60 s pela frente: não renova", async () => {
    const { session } = await login();
    clock.ms += (900 - PORTAL_SESSION_POLICY.renewBeforeSeconds - 5) * 1_000;
    fake.requests.length = 0;
    expect(await auth.logoutEverywhere({ ...allowed, sessionCookie: session.value })).toEqual(everywhere);
    expect(tokenCalls()).toHaveLength(0);
  });

  it("renovação que falha (o hook, ou o GoTrue fora só no /token): segue com o access que há, uma tentativa de logout", async () => {
    const { session } = await login();
    clock.ms += 850_000;
    fake.hookRefuses = true;
    fake.requests.length = 0;
    expect(await auth.logoutEverywhere({ ...allowed, sessionCookie: session.value })).toEqual(everywhere);
    expect(fake.requests.map((request) => request.url)).toEqual(["/auth/v1/token?grant_type=refresh_token", "/auth/v1/logout?scope=global"]);
    expect(fake.requests[1]?.headers["authorization"]).toBe(`Bearer ${accessOf(session)}`);
  });

  it("cookie com a idade ou a inatividade vencidas: ainda tenta o global (o refresh pode estar vivo no servidor)", async () => {
    const { session } = await login();
    const other = await fake.addSession();
    clock.ms += (PORTAL_SESSION_POLICY.idleSeconds + 10) * 1_000;
    fake.requests.length = 0;
    expect(await auth.logoutEverywhere({ ...allowed, sessionCookie: session.value })).toEqual(everywhere);
    expect(fake.requests.map((request) => request.url)).toEqual(["/auth/v1/token?grant_type=refresh_token", "/auth/v1/logout?scope=global"]);
    expect(fake.liveSessions.has(other.sessionId)).toBe(false);
  });

  it("nada do pedido escolhe o escopo: a entrada só tem Origin, Sec-Fetch-Site e o cookie", async () => {
    const { session } = await login();
    fake.requests.length = 0;
    const hostile = { ...allowed, sessionCookie: session.value, scope: "local", search: "?scope=local" };
    expect(await auth.logoutEverywhere(hostile)).toEqual(everywhere);
    expect(logoutCalls().map((request) => request.url)).toEqual(["/auth/v1/logout?scope=global"]);
    const again = await login();
    fake.requests.length = 0;
    await auth.logout({ ...allowed, sessionCookie: again.session.value, scope: "global", search: "?scope=global" } as Parameters<PortalAuth["logout"]>[0]);
    expect(logoutCalls().map((request) => request.url)).toEqual(["/auth/v1/logout?scope=local"]);
  });
});

describe("apiAccess: a sessão para a API (ADR-028 D4)", () => {
  const clear = { name: COOKIE_NAMES.sessao, value: "", maxAge: 0 };
  const payloadOf = (value: string) => JSON.parse(sessaoSealer().open(value) as string) as Record<string, string | number>;

  it("sem cookie: ausente, sem cookie a gravar, nos três modos", async () => {
    for (const mode of ["leitura", "gravacao", "forcada"] as const) expect(await auth.apiAccess(undefined, mode)).toEqual({ ok: false, state: "ausente" });
  });

  it("cookie que não abre: ausente; só os modos que gravam o apagam", async () => {
    expect(await auth.apiAccess("lixo", "leitura")).toEqual({ ok: false, state: "ausente" });
    expect(await auth.apiAccess("lixo", "gravacao")).toEqual({ ok: false, state: "ausente", cookie: clear });
    expect(await auth.apiAccess("lixo", "forcada")).toEqual({ ok: false, state: "ausente", cookie: clear });
  });

  it("idade ou inatividade vencidas: expirada, sem rede; só os modos que gravam o apagam", async () => {
    const base = { at: "a.b.c", rt: "r", sid: randomUUID(), ate: nowS() + 900, iat: nowS() };
    const old = sealSession({ ...base, sst: nowS() - 86_401 });
    expect(await auth.apiAccess(old, "leitura")).toEqual({ ok: false, state: "expirada", sessionId: base.sid });
    expect(await auth.apiAccess(old, "gravacao")).toEqual({ ok: false, state: "expirada", sessionId: base.sid, cookie: clear });
    expect(fake.requests).toHaveLength(0);
  });

  it("leitura: o access do cookie, verificado, sem rede e sem cookie novo, mesmo perto do fim", async () => {
    const { session } = await login();
    const payload = payloadOf(session.value);
    fake.requests.length = 0;
    clock.ms += 850_000;
    expect(await auth.apiAccess(session.value, "leitura")).toEqual({ ok: true, accessToken: payload["at"], userId: GOTRUE_CANARIES.userId, sessionId: payload["sid"], startedAt: payload["sst"] });
    // O início da sessão é o do login, não o de agora (a exclusão da conta pede login recente, ADR-029 D6).
    expect(payload["sst"]).toBe(nowS() - 850);
    expect(fake.requests).toHaveLength(0);
  });

  it("leitura com access que não verifica: ausente; com o JWKS fora: indisponível", async () => {
    const { session } = await login();
    const payload = payloadOf(session.value);
    expect(await auth.apiAccess(sealSession({ ...payload, at: "a.b.c" }), "leitura")).toEqual({ ok: false, state: "ausente", sessionId: payload["sid"] });
    expect(await auth.apiAccess(sealSession({ ...payload, sid: randomUUID() }), "leitura")).toMatchObject({ ok: false, state: "ausente" });
    const offline = createPortalAuth({
      config,
      gotrue: createGotrueClient({ supabaseUrl: config.supabaseUrl, publishableKey: PUBLISHABLE, timeoutMs: 500 }),
      verifier: { verify: () => Promise.resolve({ ok: false, reason: "indisponivel" }) },
      now: () => clock.ms,
      defer: (task) => pending.push(task),
    });
    expect(await offline.apiAccess(session.value, "leitura")).toEqual({ ok: false, state: "indisponivel", sessionId: payload["sid"] });
    expect(await offline.apiAccess(session.value, "gravacao")).toEqual({ ok: false, state: "indisponivel", sessionId: payload["sid"] });
  });

  it("gravação com access que não verifica: ausente, com o cookie apagado e sem rede", async () => {
    const { session } = await login();
    const payload = payloadOf(session.value);
    fake.requests.length = 0;
    expect(await auth.apiAccess(sealSession({ ...payload, at: "a.b.c" }), "gravacao")).toEqual({ ok: false, state: "ausente", sessionId: payload["sid"], cookie: clear });
    expect(fake.requests).toHaveLength(0);
  });

  it("gravação com mais de 60 s pela frente: o access do cookie, sem rede", async () => {
    const { session } = await login();
    fake.requests.length = 0;
    clock.ms += (900 - 61) * 1_000;
    const result = await auth.apiAccess(session.value, "gravacao");
    expect(result).toEqual({ ok: true, accessToken: payloadOf(session.value)["at"], userId: GOTRUE_CANARIES.userId, sessionId: payloadOf(session.value)["sid"], startedAt: payloadOf(session.value)["sst"] });
    expect(fake.requests).toHaveLength(0);
  });

  it("gravação perto do fim: renova antes, com o mesmo sst, e devolve o access novo e o cookie", async () => {
    const { session } = await login();
    const before = payloadOf(session.value);
    clock.ms += 850_000;
    fake.requests.length = 0;
    const result = await auth.apiAccess(session.value, "gravacao");
    expect(result.ok).toBe(true);
    const after = payloadOf(result.cookie?.value as string);
    // A renovação não rejuvenesce a sessão: o início continua o do login (ADR-029 D6).
    expect(result).toMatchObject({ ok: true, accessToken: after["at"], userId: GOTRUE_CANARIES.userId, sessionId: before["sid"], startedAt: before["sst"] });
    expect(before["sst"]).toBe(nowS() - 850);
    expect(after["at"]).not.toBe(before["at"]);
    expect([after["sst"], after["sid"], after["iat"]]).toEqual([before["sst"], before["sid"], nowS()]);
    expect(result.cookie?.maxAge).toBe(PORTAL_SESSION_POLICY.maxAgeSeconds - 850);
    expect(tokenCalls()).toHaveLength(1);
  });

  it("o início da sessão segue o login mesmo no cookie renovado, lido depois sem renovar (ADR-029 D6)", async () => {
    const { session } = await login();
    const started = payloadOf(session.value)["sst"];
    clock.ms += 700_000;
    const renewed = await auth.apiAccess(session.value, "forcada");
    const cookie = renewed.cookie?.value as string;
    expect(payloadOf(cookie)["iat"]).toBe(nowS());
    expect(payloadOf(cookie)["iat"]).not.toBe(started);
    for (const mode of ["leitura", "gravacao"] as const) expect(await auth.apiAccess(cookie, mode)).toMatchObject({ ok: true, startedAt: started });
  });

  it("forçada: renova mesmo com tempo de sobra (o 401 da API, D4)", async () => {
    const { session } = await login();
    fake.requests.length = 0;
    const result = await auth.apiAccess(session.value, "forcada");
    expect(result.ok && payloadOf(result.cookie?.value as string)["at"]).not.toBe(payloadOf(session.value)["at"]);
    expect(tokenCalls()).toHaveLength(1);
  });

  it("renovação recusada (o hook) ou de outra sessão: expirada com o cookie apagado", async () => {
    const { session } = await login();
    const sid = payloadOf(session.value)["sid"];
    fake.hookRefuses = true;
    expect(await auth.apiAccess(session.value, "forcada")).toEqual({ ok: false, state: "expirada", sessionId: sid, cookie: clear });
    fake.hookRefuses = false;
    fake.claims = { sessionId: randomUUID() };
    expect(await auth.apiAccess(session.value, "forcada")).toEqual({ ok: false, state: "expirada", sessionId: sid, cookie: clear });
  });

  it("GoTrue fora na renovação: indisponível, o cookie fica (T30)", async () => {
    const { session } = await login();
    clock.ms += 850_000;
    fake.mode = { kind: "responde", status: 503, body: "" };
    expect(await auth.apiAccess(session.value, "gravacao")).toEqual({ ok: false, state: "indisponivel", sessionId: payloadOf(session.value)["sid"] });
  });

  it("JWKS fora depois da renovação: os tokens novos ficam selados, e a resposta é indisponível", async () => {
    const { session } = await login();
    const offline = createPortalAuth({
      config,
      gotrue: createGotrueClient({ supabaseUrl: config.supabaseUrl, publishableKey: PUBLISHABLE, timeoutMs: 500 }),
      verifier: { verify: () => Promise.resolve({ ok: false, reason: "indisponivel" }) },
      now: () => clock.ms,
      defer: (task) => pending.push(task),
    });
    const result = await offline.apiAccess(session.value, "forcada");
    expect(result).toMatchObject({ ok: false, state: "indisponivel", sessionId: payloadOf(session.value)["sid"] });
    expect(result.cookie?.maxAge).toBeGreaterThan(0);
  });

  it("access novo acima do teto do cookie: indisponível, sem cookie novo", async () => {
    const { session } = await login();
    fake.claims = { extra: { pad: "p".repeat(2_400) } };
    expect(await auth.apiAccess(session.value, "forcada")).toEqual({ ok: false, state: "indisponivel", sessionId: payloadOf(session.value)["sid"] });
  });
});
