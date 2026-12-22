// ADR-031 §7.9 D9.4 (condições H2, H5, H7, H8 e H10): GET /v1/account/analyses pelo buildApp, com o AccountService real
// em volta de um AccountStore falso. Cobre o registro pela opção `account`, a classe `historico` sem cota diária, a query
// estrita (400 sem tocar no banco), o cursor fora da forma (400 sem ler nada), a página validada na saída, a opção
// desligada (lista vazia), o 503 com o aviso sem campo, o `Cache-Control: no-store`, o SR-12 e o CORS (a extensão não
// alcança a rota; o portal chama servidor a servidor).
import { randomUUID } from "node:crypto";
import { fakeIdentity } from "./support/fake-identity.js";

import { ApiErrorSchema } from "@trampo/contracts";
import { AccountAnalysesPageSchema, AccountAnalysesPairSchema, AccountAnalysesSummarySchema } from "@trampo/contracts/account";
import { ACCOUNT_ANALYSES_PAGE_ROWS } from "@trampo/contracts/limits";
import Fastify from "fastify";
import { afterEach, describe, expect, test } from "vitest";

import {
  AccountService,
  CriteriaGuard,
  encodeAnalysesCursor,
  type AccountDeletion,
  type AccountRecords,
  type AccountSettingsLookup,
  type AccountStore,
  type AccountSubject,
  type AnalysesCursor,
  type AnalysesFilter,
  type AnalysesPageRead,
  type AnalysisScoresRead,
  type AnalysisHistoryChange,
  type AnalysisHistoryRow,
} from "../src/application/index.js";
import { systemClock } from "../src/infrastructure/time/system-clock.js";
import { buildApp } from "../src/presentation/build-app.js";
import { LOG_ALLOWLIST, LOG_MESSAGES } from "../src/presentation/logging/log-policy.js";
import { createAccountAnalysesHandler, createAccountPairHandler, createAccountSummaryHandler, type AccountRouteOptions } from "../src/presentation/routes/account.js";
import { FakeCriteriaRepository } from "./application/fakes/fake-criteria-repository.js";
import { TEST_AUTHORIZATION, TEST_PRINCIPAL, TEST_TOKEN, fakeVerifier } from "./auth-fakes.js";
import { fakeLimits } from "./limit-fakes.js";
import { NO_IDENTITY } from "./support/identity-fixtures.js";

const EXTENSION = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const PORTAL = "https://portal.trampo.example";
// O literal do contrato, não a constante: renomear a rota tem de quebrar o teste.
const PATH = "/v1/account/analyses";
const RAW = "2026-11-15T09:00:00.123456-03:00";
const uuid = (index: number): string => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const row = (index: number): AnalysisHistoryRow => ({
  analysis: { id: uuid(index), createdAt: "2026-11-15T12:00:00.123Z", decisionPath: "extracao_llm", verdict: "neutro", score: 50, ...NO_IDENTITY },
  feedback: index === 1 ? { agreement: "concordo", reason: null } : null,
  cursor: { key: RAW, id: uuid(index) },
});

class FakeHistoryStore implements AccountStore {
  readonly pages: { readonly subject: AccountSubject; readonly cursor: AnalysesCursor | null; readonly limit: number }[] = [];
  readonly filters: (AnalysesFilter | undefined)[] = [];
  scores: AnalysisScoresRead = { found: true, rows: [{ verdict: "recomendado", score: 70, scoreDetail: null }], truncated: false };
  scoreReads = 0;
  lookups = 0;
  lookup: AccountSettingsLookup = { found: true, settings: { analysisHistory: true, jobIdentity: false } };
  read: AnalysesPageRead = { found: true, rows: [row(1), row(2)] };

  deleteOwn(): Promise<AccountDeletion> {
    return Promise.resolve({ done: false, unavailable: true });
  }

  records(): Promise<AccountRecords> {
    return Promise.resolve({ found: false, unavailable: true });
  }

  settings(): Promise<AccountSettingsLookup> {
    this.lookups += 1;
    return Promise.resolve(this.lookup);
  }

  setAnalysisHistory(): Promise<AnalysisHistoryChange> {
    return Promise.resolve({ done: false, unavailable: true });
  }

  setJobIdentity(): Promise<AnalysisHistoryChange> {
    return Promise.resolve({ done: false, unavailable: true });
  }

  analysesPage(subject: AccountSubject, cursor: AnalysesCursor | null, limit: number, _signal?: AbortSignal, filter?: AnalysesFilter): Promise<AnalysesPageRead> {
    this.pages.push({ subject, cursor, limit });
    this.filters.push(filter);
    return Promise.resolve(this.read);
  }

  readonly pairs: { readonly subject: AccountSubject; readonly ids: readonly string[] }[] = [];
  analysesByIds(subject: AccountSubject, ids: readonly [string, string]): Promise<AnalysesPageRead> {
    this.pairs.push({ subject, ids });
    return Promise.resolve(this.read);
  }

  analysisScores(): Promise<AnalysisScoresRead> {
    this.scoreReads += 1;
    return Promise.resolve(this.scores);
  }
}

const apps: ReturnType<typeof buildApp>[] = [];
afterEach(async () => {
  for (const instance of apps.splice(0)) await instance.close();
});

function historyApp(options: { readonly store?: FakeHistoryStore; readonly service?: AccountRouteOptions["service"]; readonly lines?: string[]; readonly throwOn?: readonly string[] } = {}) {
  const store = options.store ?? new FakeHistoryStore();
  const fakes = fakeLimits();
  const throwOn = options.throwOn ?? [];
  const stream = {
    write: (line: string) => {
      options.lines?.push(line);
      if (throwOn.some((msg) => line.includes(`"msg":"${msg}"`))) throw new Error("destino de log fora do ar");
    },
  };
  const service =
    options.service ?? new AccountService({ store, criteria: new CriteriaGuard(new FakeCriteriaRepository(), systemClock), identity: fakeIdentity(), clock: systemClock, now: () => Date.now() });
  const instance = buildApp({
    accessTokenVerifier: fakeVerifier().verifier,
    limits: fakes.limits,
    corsAllowedOrigins: [EXTENSION, PORTAL],
    logger: options.lines === undefined && throwOn.length === 0 ? false : { level: "trace", stream },
    account: { service },
  });
  apps.push(instance);
  return { app: instance, store, rate: fakes.rate, quota: fakes.quota };
}

const list = (instance: ReturnType<typeof buildApp>, url = PATH, headers: Record<string, string> = {}) =>
  instance.inject({ method: "GET", url, headers: { authorization: TEST_AUTHORIZATION, ...headers } });

const records = (lines: readonly string[]) => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
const messages = (lines: readonly string[], level: number) => records(lines).filter((r) => r["level"] === level).map((r) => r["msg"]);

function expectApiError(res: { statusCode: number; json: () => unknown }, status: number, code: string) {
  expect(res.statusCode).toBe(status);
  expect(ApiErrorSchema.parse(res.json()).code).toBe(code);
}

describe("registro (D9.4, H8)", () => {
  test("sem a opção `account`, a rota não existe: 404 com token", async () => {
    const bare = buildApp({ accessTokenVerifier: fakeVerifier().verifier, limits: fakeLimits().limits, logger: false });
    apps.push(bare);
    expectApiError(await list(bare), 404, "PROIBIDO");
  });

  test("na classe `historico`, sem cota diária", async () => {
    const { app, rate, quota } = historyApp();
    await list(app);
    expect(rate.calls.map((call) => call.rateClass)).toEqual(["historico"]);
    expect(quota.calls).toHaveLength(0);
  });

  test.each([
    ["POST", PATH],
    ["GET", `${PATH}/`],
    ["GET", "/v1/account/Analyses"],
  ])("%s %s: 404, e nada chega ao banco", async (method, url) => {
    const { app, store } = historyApp();
    const res = await app.inject({ method: method as "GET", url, headers: { authorization: TEST_AUTHORIZATION, "content-type": "application/json" }, ...(method === "GET" ? {} : { payload: "{}" }) });
    expect(res.statusCode).toBe(404);
    expect(store.pages).toHaveLength(0);
    expect(store.lookups).toBe(0);
  });
});

describe("GET /v1/account/analyses (D9.3)", () => {
  test("200 com a página do contrato e no-store; o dono é o do principal; a 1ª página pede 21", async () => {
    const { app, store } = historyApp();
    const res = await list(app);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const page = AccountAnalysesPageSchema.parse(res.json());
    expect(page).toEqual({
      schemaVersion: 1,
      analysisHistory: true,
      analyses: [
        { ...row(1).analysis, feedback: { agreement: "concordo", reason: null } },
        { ...row(2).analysis, feedback: null },
      ],
      nextCursor: null,
    });
    expect(store.pages).toEqual([{ subject: { userId: TEST_PRINCIPAL.userId, accessToken: TEST_TOKEN }, cursor: null, limit: ACCOUNT_ANALYSES_PAGE_ROWS + 1 }]);
  });

  test("a página cheia leva o cursor da próxima, que volta como o par cru", async () => {
    const store = new FakeHistoryStore();
    store.read = { found: true, rows: Array.from({ length: ACCOUNT_ANALYSES_PAGE_ROWS + 1 }, (_, i) => row(i + 1)) };
    const { app } = historyApp({ store });
    const first = AccountAnalysesPageSchema.parse((await list(app)).json());
    expect(first.analyses).toHaveLength(ACCOUNT_ANALYSES_PAGE_ROWS);
    expect(first.nextCursor).toBe(encodeAnalysesCursor({ key: RAW, id: uuid(ACCOUNT_ANALYSES_PAGE_ROWS) }));
    expect((await list(app, `${PATH}?cursor=${String(first.nextCursor)}`)).statusCode).toBe(200);
    expect(store.pages.at(-1)?.cursor).toEqual({ key: RAW, id: uuid(ACCOUNT_ANALYSES_PAGE_ROWS) });
  });

  test("a opção desligada: 200 com a lista vazia, sem ler as análises (H6)", async () => {
    const store = new FakeHistoryStore();
    store.lookup = { found: true, settings: { analysisHistory: false, jobIdentity: false } };
    const { app } = historyApp({ store });
    const res = await list(app);
    expect(res.json()).toEqual({ schemaVersion: 1, analysisHistory: false, analyses: [], nextCursor: null });
    expect(store.pages).toHaveLength(0);
  });

  test.each([
    ["o cursor fora da forma", `${PATH}?cursor=a%2Fb`],
    ["o cursor vazio", `${PATH}?cursor=`],
    ["o cursor que não decodifica para o par", `${PATH}?cursor=AAAA`],
    ["outra chave na query", `${PATH}?limit=50`],
    ["o cursor e outra chave", `${PATH}?cursor=${encodeAnalysesCursor({ key: RAW, id: uuid(1) })}&user_id=x`],
    ["o cursor repetido", `${PATH}?cursor=a&cursor=b`],
  ])("%s: 400 PAYLOAD_INVALIDO, sem tocar no banco (H2)", async (_caso, url) => {
    const { app, store } = historyApp();
    const res = await list(app, url);
    expectApiError(res, 400, "PAYLOAD_INVALIDO");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(store.pages).toHaveLength(0);
    expect(store.lookups).toBe(0);
  });

  test("banco fora do ar: 503, no-store e só `conta_historico_indisponivel` no log, sem campo (H7 e H10)", async () => {
    const lines: string[] = [];
    const store = new FakeHistoryStore();
    store.read = { found: false, unavailable: true };
    const { app } = historyApp({ store, lines });
    const res = await list(app);
    expectApiError(res, 503, "SERVICO_INDISPONIVEL");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(messages(lines, 40)).toEqual(["conta_historico_indisponivel"]);
    expect(LOG_MESSAGES).toContain("conta_historico_indisponivel");
    for (const warn of records(lines).filter((r) => r["level"] === 40)) {
      expect(Object.keys(warn).every((key) => (LOG_ALLOWLIST.top as readonly string[]).includes(key))).toBe(true);
    }
  });

  test("o serviço que rejeita, ou devolve uma página fora do contrato: 503 (o serializador barra o texto da vaga, H5)", async () => {
    const base = { delete: () => Promise.resolve("indisponivel" as const), export: () => Promise.resolve({ ok: false as const }), settings: () => Promise.resolve({ ok: false as const }), setAnalysisHistory: () => Promise.resolve("indisponivel" as const), setJobIdentity: () => Promise.resolve("indisponivel" as const), summary: () => Promise.resolve({ ok: false as const }), pair: () => Promise.resolve({ ok: false as const }) };
    const rejects: AccountRouteOptions["service"] = { ...base, analyses: () => Promise.reject(new Error("x")) };
    expectApiError(await list(historyApp({ service: rejects }).app), 503, "SERVICO_INDISPONIVEL");
    const leaky = { schemaVersion: 1, analysisHistory: true, analyses: [{ ...row(1).analysis, feedback: null, text: "CANARIO-VAGA" }], nextCursor: null };
    const lies: AccountRouteOptions["service"] = { ...base, analyses: () => Promise.resolve({ ok: true, page: leaky as never }) };
    const res = await list(historyApp({ service: lies }).app);
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("CANARIO-VAGA");
  });

  test("o 503 de uma página com cursor: o aviso sem o cursor, sem o sub e sem o token (H10)", async () => {
    const lines: string[] = [];
    const store = new FakeHistoryStore();
    store.read = { found: false, unavailable: true };
    const { app } = historyApp({ store, lines });
    const cursor = encodeAnalysesCursor({ key: RAW, id: uuid(3) });
    expectApiError(await list(app, `${PATH}?cursor=${cursor}`), 503, "SERVICO_INDISPONIVEL");
    const warns = records(lines).filter((r) => r["level"] === 40);
    expect(warns.map((r) => r["msg"])).toEqual(["conta_historico_indisponivel"]);
    for (const warn of warns) expect(Object.keys(warn).sort()).toEqual(Object.keys(warn).filter((key) => (LOG_ALLOWLIST.top as readonly string[]).includes(key)).sort());
    const all = lines.join("\n");
    for (const secret of [cursor, RAW, uuid(3), TEST_PRINCIPAL.userId, TEST_TOKEN]) expect(all).not.toContain(secret);
  });

  test("log que lança no aviso: ainda 503", async () => {
    const store = new FakeHistoryStore();
    store.read = { found: false, unavailable: true };
    expectApiError(await list(historyApp({ store, throwOn: ["conta_historico_indisponivel"] }).app), 503, "SERVICO_INDISPONIVEL");
  });

  test("SR-12: o sucesso não vai ao log, e nada do sub, do token nem do cursor em linha nenhuma", async () => {
    const lines: string[] = [];
    const store = new FakeHistoryStore();
    const { app } = historyApp({ store, lines });
    const cursor = encodeAnalysesCursor({ key: RAW, id: uuid(1) });
    expect((await list(app, `${PATH}?cursor=${cursor}`)).statusCode).toBe(200);
    expect(messages(lines, 30).filter((msg) => msg !== "requisicao_recebida" && msg !== "requisicao_concluida")).toEqual([]);
    const all = lines.join("\n");
    for (const secret of [TEST_PRINCIPAL.userId, TEST_TOKEN, cursor, uuid(1)]) expect(all).not.toContain(secret);
  });
});

describe("handler sem principal (quebra de invariante): 401, sem tocar no serviço", () => {
  test("sem principal, e com principal sem Bearer", async () => {
    let touched = 0;
    const service: AccountRouteOptions["service"] = {
      delete: () => Promise.resolve("indisponivel"),
      export: () => Promise.resolve({ ok: false }),
      settings: () => Promise.resolve({ ok: false }),
      setAnalysisHistory: () => Promise.resolve("indisponivel"), setJobIdentity: () => Promise.resolve("indisponivel"), summary: () => Promise.resolve({ ok: false as const }), pair: () => Promise.resolve({ ok: false as const }),
      analyses: () => {
        touched += 1;
        return Promise.resolve({ ok: false, reason: "indisponivel" });
      },
    };
    const bare = Fastify({ logger: false, genReqId: () => randomUUID() });
    bare.decorateRequest("principal", null);
    bare.get("/x", async (request, reply) => createAccountAnalysesHandler(service)(request, reply));
    expect((await bare.inject({ method: "GET", url: "/x", headers: { authorization: TEST_AUTHORIZATION } })).statusCode).toBe(401);
    const noBearer = Fastify({ logger: false, genReqId: () => randomUUID() });
    noBearer.decorateRequest("principal", null);
    noBearer.addHook("onRequest", async (request) => {
      request.principal = TEST_PRINCIPAL;
    });
    noBearer.get("/x", async (request, reply) => createAccountAnalysesHandler(service)(request, reply));
    expect((await noBearer.inject({ method: "GET", url: "/x" })).statusCode).toBe(401);
    expect(touched).toBe(0);
    await bare.close();
    await noBearer.close();
  });
});

describe("CORS (D9.4, H8): a extensão não alcança a rota", () => {
  test("origem da extensão: 403 na borda, antes do JWT, do limite e do banco; o preflight também", async () => {
    const { app, store, rate } = historyApp();
    expectApiError(await list(app, PATH, { origin: EXTENSION }), 403, "PROIBIDO");
    const preflight = await app.inject({ method: "OPTIONS", url: PATH, headers: { origin: EXTENSION, "access-control-request-method": "GET" } });
    expect(preflight.statusCode).toBe(403);
    expectApiError(await list(app, "/v1/%61ccount/analyses", { origin: EXTENSION }), 403, "PROIBIDO");
    expect(store.pages).toHaveLength(0);
    expect(rate.calls).toHaveLength(0);
  });

  test("sem Origin (o portal, servidor a servidor): passa; origem fora da lista: 403", async () => {
    const { app } = historyApp();
    expect((await list(app)).statusCode).toBe(200);
    expectApiError(await list(app, PATH, { origin: "https://evil.invalid" }), 403, "PROIBIDO");
  });
});

describe("os filtros (ADR-040 D1)", () => {
  test("o veredito e a busca chegam ao banco como vieram; sem eles, nulos", async () => {
    const { app, store } = historyApp();
    expect((await list(app)).statusCode).toBe(200);
    expect((await list(app, `${PATH}?${new URLSearchParams({ verdict: "recomendado", q: 'C# "Pleno", (SP) 100%_*' })}`)).statusCode).toBe(200);
    expect(store.filters).toEqual([{ verdict: null, search: null }, { verdict: "recomendado", search: 'C# "Pleno", (SP) 100%_*' }]);
  });

  test.each([
    ["o veredito fora do enum", "verdict=otimo"],
    ["o veredito com operador", "verdict=recomendado,id.gt.0"],
    ["o veredito repetido", "verdict=recomendado&verdict=foge"],
    ["a busca vazia", "q="],
    ["a busca de 1 caractere", "q=a"],
    ["a busca de 61", `q=${"a".repeat(61)}`],
    ["a busca com espaço na ponta", "q=%20dev"],
    ["a busca com quebra de linha", "q=dev%0Aops"],
    ["a busca com caractere invisível", "q=dev%E2%80%8Bops"],
    ["a busca repetida", "q=dev&q=ops"],
    ["o filtro cru do PostgREST", "or=(id.gt.0)"],
  ])("%s: 400, e nada é lido", async (_caso, search) => {
    const { app, store } = historyApp();
    expectApiError(await list(app, `${PATH}?${search}`), 400, "PAYLOAD_INVALIDO");
    expect(store.lookups + store.pages.length).toBe(0);
  });

  test("a busca nunca vai ao log, nem no aviso da falha", async () => {
    const lines: string[] = [];
    const store = new FakeHistoryStore();
    store.read = { found: false, unavailable: true };
    const { app } = historyApp({ store, lines });
    expectApiError(await list(app, `${PATH}?q=canario-da-busca`), 503, "SERVICO_INDISPONIVEL");
    expect(messages(lines, 40)).toContain("conta_historico_indisponivel");
    expect(lines.join("\n")).not.toContain("canario-da-busca");
  });
});

describe("GET /v1/account/analyses/summary (ADR-040 D2)", () => {
  const SUMMARY = `${PATH}/summary`;

  test("200 na forma do contrato, `no-store`, na classe `historico`, com uma leitura", async () => {
    const { app, store, rate, quota } = historyApp();
    const res = await list(app, SUMMARY);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(AccountAnalysesSummarySchema.parse(res.json())).toMatchObject({ analysisHistory: true, total: 1, averageScore: 70 });
    expect(rate.calls.map((call) => call.rateClass)).toEqual(["historico"]);
    expect(quota.calls).toHaveLength(0);
    expect([store.lookups, store.scoreReads]).toEqual([1, 1]);
  });

  test("desligado: tudo zero, sem ler as análises", async () => {
    const { app, store } = historyApp();
    store.lookup = { found: true, settings: { analysisHistory: false, jobIdentity: false } };
    expect((await list(app, SUMMARY)).json()).toMatchObject({ analysisHistory: false, total: 0, averageScore: null, dimensions: [] });
    expect(store.scoreReads).toBe(0);
  });

  test("a falha do banco, ou o serviço que lança: 503 com `no-store`, nunca zero", async () => {
    const store = new FakeHistoryStore();
    store.scores = { found: false, unavailable: true };
    const lines: string[] = [];
    const failed = await list(historyApp({ store, lines }).app, SUMMARY);
    expectApiError(failed, 503, "SERVICO_INDISPONIVEL");
    expect(failed.headers["cache-control"]).toBe("no-store");
    expect(messages(lines, 40)).toContain("conta_historico_indisponivel");
    const service = { summary: () => Promise.reject(new Error("x")) } as unknown as AccountRouteOptions["service"];
    expectApiError(await list(historyApp({ service }).app, SUMMARY), 503, "SERVICO_INDISPONIVEL");
  });

  test("sem token: 401, e nada é lido; o handler direto sem dono, também 401", async () => {
    const { app, store } = historyApp();
    expect((await app.inject({ method: "GET", url: SUMMARY })).statusCode).toBe(401);
    expect(store.lookups).toBe(0);
    const bare = Fastify({ logger: false, genReqId: () => randomUUID() });
    bare.decorateRequest("principal", null);
    bare.get("/x", createAccountSummaryHandler({ summary: () => Promise.reject(new Error("não chega")) } as unknown as AccountRouteOptions["service"]));
    expect((await bare.inject("/x")).statusCode).toBe(401);
    await bare.close();
  });
});

describe("GET /v1/account/analyses/pair (ADR-040 D6)", () => {
  const PAIR = `${PATH}/pair`;
  const url = (a = uuid(1), b = uuid(2)): string => `${PAIR}?a=${a}&b=${b}`;

  test("200 na forma do contrato, `no-store`, na classe `historico`, com o dono do token", async () => {
    const { app, store, rate, quota } = historyApp();
    const res = await list(app, url(uuid(2), uuid(1)));
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(AccountAnalysesPairSchema.parse(res.json()).pair?.map((item) => item.id)).toEqual([uuid(2), uuid(1)]);
    expect(rate.calls.map((call) => call.rateClass)).toEqual(["historico"]);
    expect(quota.calls).toHaveLength(0);
    expect(store.pairs).toEqual([{ subject: { userId: TEST_PRINCIPAL.userId, accessToken: TEST_TOKEN }, ids: [uuid(2), uuid(1)] }]);
  });

  test("a que falta, por qualquer motivo, dá o mesmo corpo com `pair: null`", async () => {
    const store = new FakeHistoryStore();
    const bodies: string[] = [];
    for (const rows of [[], [row(1)], [row(2)]]) {
      store.read = { found: true, rows };
      const res = await list(historyApp({ store }).app, url());
      expect(res.statusCode).toBe(200);
      bodies.push(res.body);
    }
    expect(new Set(bodies)).toEqual(new Set([JSON.stringify({ schemaVersion: 1, analysisHistory: true, pair: null })]));
  });

  test.each([
    ["sem códigos", ""],
    ["um só", `?a=${uuid(1)}`],
    ["o mesmo duas vezes", `?a=${uuid(1)}&b=${uuid(1)}`],
    ["fora do UUID", `?a=${uuid(1)}&b=1`],
    ["com filtro do PostgREST", `?a=${uuid(1)}&b=${uuid(2)})`],
    ["repetido", `?a=${uuid(1)}&a=${uuid(3)}&b=${uuid(2)}`],
    ["outra chave", `?a=${uuid(1)}&b=${uuid(2)}&user_id=x`],
  ])("%s: 400, e nada é lido", async (_caso, search) => {
    const { app, store } = historyApp();
    expectApiError(await list(app, `${PAIR}${search}`), 400, "PAYLOAD_INVALIDO");
    expect(store.lookups + store.pairs.length).toBe(0);
  });

  test("a falha do banco, ou o serviço que lança: 503 com o aviso, nunca \"não encontrada\"", async () => {
    const store = new FakeHistoryStore();
    store.read = { found: false, unavailable: true };
    const lines: string[] = [];
    expectApiError(await list(historyApp({ store, lines }).app, url()), 503, "SERVICO_INDISPONIVEL");
    expect(messages(lines, 40)).toContain("conta_historico_indisponivel");
    expect(lines.join("\n")).not.toContain(uuid(1));
    const service = { pair: () => Promise.reject(new Error("x")) } as unknown as AccountRouteOptions["service"];
    expectApiError(await list(historyApp({ service }).app, url()), 503, "SERVICO_INDISPONIVEL");
  });

  test("sem token: 401, e nada é lido; o handler direto sem dono, também 401; a extensão não alcança a rota", async () => {
    const { app, store } = historyApp();
    expect((await app.inject({ method: "GET", url: url() })).statusCode).toBe(401);
    expect(store.lookups).toBe(0);
    expect((await list(app, url(), { origin: EXTENSION })).headers["access-control-allow-origin"]).toBeUndefined();
    const bare = Fastify({ logger: false, genReqId: () => randomUUID() });
    bare.decorateRequest("principal", null);
    bare.get("/x", createAccountPairHandler({ pair: () => Promise.reject(new Error("não chega")) } as unknown as AccountRouteOptions["service"]));
    expect((await bare.inject("/x")).statusCode).toBe(401);
    await bare.close();
  });
});
