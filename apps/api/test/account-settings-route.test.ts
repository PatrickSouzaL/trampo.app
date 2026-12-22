// ADR-031 §7.2 D6.5 (condições 18, 20 e 21): GET /v1/account/settings e PUT /v1/account/analysis-history pelo buildApp,
// com o AccountService real em volta de um AccountStore falso. Cobre o registro pela opção `account`, a classe `conta`
// sem cota diária, a ordem de defesa (401 sem ler o corpo, 429 antes do corpo, 413 sem parse, 400 sem tocar no banco),
// os desfechos (200 só com a opção revalidada; 204 só com a palavra do pedido; 503 nunca diz que apagou), o
// `Cache-Control: no-store` em toda resposta, o SR-12 com o log capturado e o CORS (a extensão não alcança nenhuma das
// duas). O fluxo com as peças reais (JWT, PostgREST simulado) está no teste de boot.
import { randomUUID } from "node:crypto";
import { fakeIdentity } from "./support/fake-identity.js";

import { ApiErrorSchema } from "@trampo/contracts";
import { AccountSettingsSchema } from "@trampo/contracts/account";
import { ACCOUNT_ANALYSIS_HISTORY_BODY_MAX_BYTES } from "@trampo/contracts/limits";
import Fastify from "fastify";
import { afterEach, describe, expect, test } from "vitest";

import {
  AccountService,
  CriteriaGuard,
  type AccountDeletion,
  type AccountRecords,
  type AccountSettingsLookup,
  type AccountStore,
  type AccountSubject,
  type AnalysesPageRead,
  type AnalysisScoresRead,
  type AnalysisHistoryChange,
} from "../src/application/index.js";
import { systemClock } from "../src/infrastructure/time/system-clock.js";
import { buildApp } from "../src/presentation/build-app.js";
import { LOG_ALLOWLIST, LOG_MESSAGES } from "../src/presentation/logging/log-policy.js";
import { createAccountSettingsHandler, createOptionHandler, type AccountRouteOptions } from "../src/presentation/routes/account.js";
import { FakeCriteriaRepository } from "./application/fakes/fake-criteria-repository.js";
import { TEST_AUTHORIZATION, TEST_PRINCIPAL, TEST_TOKEN, fakeVerifier } from "./auth-fakes.js";
import { type FakeBehavior, fakeLimits } from "./limit-fakes.js";

const EXTENSION = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const PORTAL = "https://portal.trampo.example";
const LIMITED = { kind: "valor", value: { ok: false, reason: "limite_excedido", retryAfterSeconds: 30 } } as const;
// Os literais do contrato, não as constantes: renomear uma rota tem de quebrar o teste.
const SETTINGS_PATH = "/v1/account/settings";
const IDENTITY_PATH = "/v1/account/job-identity";
const HISTORY_PATH = "/v1/account/analysis-history";

class FakeSettingsStore implements AccountStore {
  readonly lookups: AccountSubject[] = [];
  readonly changes: { readonly subject: AccountSubject; readonly enabled: boolean }[] = [];
  readonly identityChanges: { readonly subject: AccountSubject; readonly enabled: boolean }[] = [];
  lookup: AccountSettingsLookup = { found: true, settings: { analysisHistory: false, jobIdentity: false } };
  change: ((enabled: boolean) => AnalysisHistoryChange) | null = null;

  deleteOwn(): Promise<AccountDeletion> {
    return Promise.resolve({ done: false, unavailable: true });
  }

  records(): Promise<AccountRecords> {
    return Promise.resolve({ found: false, unavailable: true });
  }

  settings(subject: AccountSubject): Promise<AccountSettingsLookup> {
    this.lookups.push(subject);
    return Promise.resolve(this.lookup);
  }

  setAnalysisHistory(subject: AccountSubject, enabled: boolean): Promise<AnalysisHistoryChange> {
    this.changes.push({ subject, enabled });
    return Promise.resolve(this.change === null ? { done: true, result: enabled ? "ligado" : "desligado" } : this.change(enabled));
  }

  setJobIdentity(subject: AccountSubject, enabled: boolean): Promise<AnalysisHistoryChange> {
    this.identityChanges.push({ subject, enabled });
    return Promise.resolve(this.change === null ? { done: true, result: enabled ? "ligado" : "desligado" } : this.change(enabled));
  }

  analysisScores(): Promise<AnalysisScoresRead> {
    return Promise.resolve({ found: false, unavailable: true });
  }

  analysesByIds(): Promise<AnalysesPageRead> {
    return Promise.resolve({ found: false, unavailable: true });
  }

  analysesPage(): Promise<AnalysesPageRead> {
    return Promise.resolve({ found: false, unavailable: true });
  }
}

/** Todo app criado no teste fecha no fim (alguns casos sobem dois). */
const apps: ReturnType<typeof buildApp>[] = [];
afterEach(async () => {
  for (const instance of apps.splice(0)) await instance.close();
});

interface AppOptions {
  readonly store?: FakeSettingsStore;
  readonly service?: AccountRouteOptions["service"];
  readonly rate?: FakeBehavior;
  readonly lines?: string[];
  readonly throwOn?: readonly string[];
}

function settingsApp(options: AppOptions = {}) {
  const store = options.store ?? new FakeSettingsStore();
  const fakes = fakeLimits(options.rate === undefined ? {} : { rate: options.rate });
  const throwOn = options.throwOn ?? [];
  const stream = {
    write: (line: string) => {
      options.lines?.push(line);
      if (throwOn.some((msg) => line.includes(`"msg":"${msg}"`))) throw new Error("destino de log fora do ar");
    },
  };
  const counts = { parser: 0 };
  const service =
    options.service ?? new AccountService({ store, criteria: new CriteriaGuard(new FakeCriteriaRepository(), systemClock), identity: fakeIdentity(), clock: systemClock, now: () => Date.now() });
  const instance = buildApp({
    accessTokenVerifier: fakeVerifier().verifier,
    limits: fakes.limits,
    corsAllowedOrigins: [EXTENSION, PORTAL],
    logger: options.lines === undefined && throwOn.length === 0 ? false : { level: "trace", stream },
    account: { service },
  });
  const defaultJson = instance.getDefaultJsonParser("error", "error");
  instance.removeContentTypeParser("application/json");
  instance.addContentTypeParser("application/json", { parseAs: "string" }, (request, body, done) => {
    counts.parser += 1;
    defaultJson(request, typeof body === "string" ? body : body.toString("utf8"), done);
  });
  apps.push(instance);
  return { app: instance, store, rate: fakes.rate, quota: fakes.quota, counts };
}

function readSettings(instance: ReturnType<typeof buildApp>, headers: Record<string, string> = {}) {
  return instance.inject({ method: "GET", url: SETTINGS_PATH, headers: { authorization: TEST_AUTHORIZATION, ...headers } });
}

function setHistory(instance: ReturnType<typeof buildApp>, payload: unknown = { enabled: false }, headers: Record<string, string> = {}, url = HISTORY_PATH) {
  return instance.inject({
    method: "PUT",
    url,
    headers: { authorization: TEST_AUTHORIZATION, "content-type": "application/json", ...headers },
    payload: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

const records = (lines: readonly string[]) => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
const messages = (lines: readonly string[], level: number) => records(lines).filter((r) => r["level"] === level).map((r) => r["msg"]);

function expectApiError(res: { statusCode: number; json: () => unknown }, status: number, code: string) {
  expect(res.statusCode).toBe(status);
  expect(ApiErrorSchema.parse(res.json()).code).toBe(code);
}

describe("registro (ADR-031 §7.2 D6.5)", () => {
  test("sem a opção `account`, as duas rotas não existem: 404 com token", async () => {
    const bare = buildApp({ accessTokenVerifier: fakeVerifier().verifier, limits: fakeLimits().limits, logger: false });
    apps.push(bare);
    expectApiError(await readSettings(bare), 404, "PROIBIDO");
    expectApiError(await setHistory(bare), 404, "PROIBIDO");
  });

  test("a leitura na classe `historico` e a gravação na `conta`, e nenhuma gasta cota diária (ADR-031 §7.7)", async () => {
    // A leitura é um `select` curto, feito a cada visita à página: na `conta` (3 por minuto, contando as negadas), ligar,
    // voltar e recarregar duas vezes já mostrava a opção como "não lida" (HITL-050 §5).
    const { app, rate, quota } = settingsApp();
    await readSettings(app);
    await setHistory(app);
    expect(rate.calls.map((call) => call.rateClass)).toEqual(["historico", "conta"]);
    expect(quota.calls).toHaveLength(0);
  });

  test.each([
    ["POST na rota da opção", "POST", HISTORY_PATH],
    ["GET na rota da opção", "GET", HISTORY_PATH],
    ["DELETE na rota da opção", "DELETE", HISTORY_PATH],
    ["PUT na leitura", "PUT", SETTINGS_PATH],
    ["POST na leitura", "POST", SETTINGS_PATH],
    ["barra final", "PUT", `${HISTORY_PATH}/`],
    ["caixa diferente", "PUT", "/v1/account/Analysis-History"],
  ])("%s: 404, e nada chega ao banco", async (_caso, method, url) => {
    const { app, store } = settingsApp();
    const res = await app.inject({
      method: method as "GET",
      url,
      headers: { authorization: TEST_AUTHORIZATION, "content-type": "application/json" },
      ...(method === "GET" ? {} : { payload: JSON.stringify({ enabled: false }) }),
    });
    expect(res.statusCode).toBe(404);
    expect(store.changes).toHaveLength(0);
    expect(store.lookups).toHaveLength(0);
  });
});

describe("GET /v1/account/settings", () => {
  test.each([[true, true], [true, false], [false, false]])("200 com as opções (%s, %s) do contrato e no-store; o dono é o do principal", async (analysisHistory, jobIdentity) => {
    const store = new FakeSettingsStore();
    store.lookup = { found: true, settings: { analysisHistory, jobIdentity } };
    const { app } = settingsApp({ store });
    const res = await readSettings(app);
    expect(res.statusCode).toBe(200);
    expect(AccountSettingsSchema.parse(res.json())).toEqual({ analysisHistory, jobIdentity });
    expect(Object.keys(res.json() as object)).toEqual(["analysisHistory", "jobIdentity"]);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(store.lookups).toEqual([{ userId: TEST_PRINCIPAL.userId, accessToken: TEST_TOKEN }]);
  });

  test("banco fora do ar: 503 (nunca 'desligada'), no-store e só `conta_opcoes_indisponivel` no log", async () => {
    const lines: string[] = [];
    const store = new FakeSettingsStore();
    store.lookup = { found: false, unavailable: true };
    const { app } = settingsApp({ store, lines });
    const res = await readSettings(app);
    expectApiError(res, 503, "SERVICO_INDISPONIVEL");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(messages(lines, 40)).toEqual(["conta_opcoes_indisponivel"]);
  });

  test("o serviço que rejeita ou devolve fora do contrato: 503, e o serializador barra a opção fora da forma", async () => {
    const service: AccountRouteOptions["service"] = {
      delete: () => Promise.resolve("indisponivel"),
      export: () => Promise.resolve({ ok: false }),
      settings: () => Promise.reject(new Error("x")),
      setAnalysisHistory: () => Promise.resolve("indisponivel"), setJobIdentity: () => Promise.resolve("indisponivel"), summary: () => Promise.resolve({ ok: false as const }), pair: () => Promise.resolve({ ok: false as const }),
      analyses: () => Promise.resolve({ ok: false, reason: "indisponivel" }),
    };
    expectApiError(await readSettings(settingsApp({ service }).app), 503, "SERVICO_INDISPONIVEL");
    const lying: AccountRouteOptions["service"] = { ...service, settings: () => Promise.resolve({ ok: true, settings: { analysisHistory: "sim" as unknown as boolean, jobIdentity: false } }) };
    const res = await readSettings(settingsApp({ service: lying }).app);
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("sim");
  });

  test("sem token: 401; rate limit: 429; os dois com no-store e sem tocar no banco", async () => {
    const { app, store } = settingsApp();
    const res = await app.inject({ method: "GET", url: SETTINGS_PATH });
    expectApiError(res, 401, "NAO_AUTENTICADO");
    expect(res.headers["cache-control"]).toBe("no-store");
    const limited = settingsApp({ rate: LIMITED });
    const throttled = await readSettings(limited.app);
    expectApiError(throttled, 429, "LIMITE_DE_TAXA");
    expect(throttled.headers["cache-control"]).toBe("no-store");
    expect(store.lookups).toHaveLength(0);
    expect(limited.store.lookups).toHaveLength(0);
  });
});

describe("PUT /v1/account/analysis-history", () => {
  test.each([true, false])("enabled %s: 204 sem corpo, no-store, o booleano chega à porta com o dono do principal", async (enabled) => {
    const { app, store } = settingsApp();
    const res = await setHistory(app, { enabled });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe("");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(store.changes).toEqual([{ subject: { userId: TEST_PRINCIPAL.userId, accessToken: TEST_TOKEN }, enabled }]);
  });

  test("a palavra trocada (desligar devolvendo `ligado`): 503, nunca 204 (condição 21)", async () => {
    const store = new FakeSettingsStore();
    store.change = () => ({ done: true, result: "ligado" });
    const { app } = settingsApp({ store });
    expectApiError(await setHistory(app, { enabled: false }), 503, "SERVICO_INDISPONIVEL");
  });

  test("banco fora do ar: 503 (não prova nada), no-store e só `historico_opcao_indisponivel` no log", async () => {
    const lines: string[] = [];
    const store = new FakeSettingsStore();
    store.change = () => ({ done: false, unavailable: true });
    const { app } = settingsApp({ store, lines });
    const res = await setHistory(app);
    expectApiError(res, 503, "SERVICO_INDISPONIVEL");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(messages(lines, 40)).toEqual(["historico_opcao_indisponivel"]);
    expect(store.changes).toHaveLength(1);
  });

  test.each([
    ["vazio", {}],
    ["texto", { enabled: "false" }],
    ["número", { enabled: 0 }],
    ["nulo", { enabled: null }],
    ["alvo no corpo (chave a mais)", { enabled: false, uid: "x" }],
    ["o nome da leitura", { analysisHistory: false, jobIdentity: false }],
    ["lista", [{ enabled: false }]],
    ["JSON quebrado", "{"],
  ])("corpo fora do schema (%s): 400 PAYLOAD_INVALIDO, sem tocar no banco", async (_caso, payload) => {
    const { app, store } = settingsApp();
    const res = await setHistory(app, payload);
    expectApiError(res, 400, "PAYLOAD_INVALIDO");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(store.changes).toHaveLength(0);
  });

  test("corpo acima de 64 bytes: 413 sem parse; no teto exato ele é lido (e recusado pelo schema)", async () => {
    const { app, store, counts } = settingsApp();
    const pad = (bytes: number): string => {
      const base = JSON.stringify({ enabled: false, x: "" });
      return JSON.stringify({ enabled: false, x: "a".repeat(bytes - base.length) });
    };
    expect(pad(ACCOUNT_ANALYSIS_HISTORY_BODY_MAX_BYTES + 1)).toHaveLength(65);
    expectApiError(await setHistory(app, pad(ACCOUNT_ANALYSIS_HISTORY_BODY_MAX_BYTES + 1)), 413, "PAYLOAD_GRANDE_DEMAIS");
    expect(counts.parser).toBe(0);
    expectApiError(await setHistory(app, pad(ACCOUNT_ANALYSIS_HISTORY_BODY_MAX_BYTES)), 400, "PAYLOAD_INVALIDO");
    expect(counts.parser).toBe(1);
    expect(store.changes).toHaveLength(0);
  });

  test("sem token: 401 sem ler o corpo; rate limit: 429 antes do corpo; nada chega ao banco", async () => {
    const { app, store, counts } = settingsApp();
    const res = await app.inject({ method: "PUT", url: HISTORY_PATH, headers: { "content-type": "application/json" }, payload: JSON.stringify({ enabled: false }) });
    expectApiError(res, 401, "NAO_AUTENTICADO");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(counts.parser).toBe(0);
    const limited = settingsApp({ rate: LIMITED });
    const throttled = await setHistory(limited.app);
    expectApiError(throttled, 429, "LIMITE_DE_TAXA");
    expect(limited.counts.parser).toBe(0);
    expect(store.changes).toHaveLength(0);
    expect(limited.store.changes).toHaveLength(0);
  });

  test.each([
    [false, "ligado"],
    [true, "desligado"],
  ] as const)("o serviço que devolve a palavra do outro pedido (enabled %s, %s): 503, nunca 204 (defesa da própria rota)", async (enabled, word) => {
    const service: AccountRouteOptions["service"] = {
      delete: () => Promise.resolve("indisponivel"),
      export: () => Promise.resolve({ ok: false }),
      settings: () => Promise.resolve({ ok: false }),
      setAnalysisHistory: () => Promise.resolve(word), setJobIdentity: () => Promise.resolve(word),
      summary: () => Promise.resolve({ ok: false }), pair: () => Promise.resolve({ ok: false as const }),
      analyses: () => Promise.resolve({ ok: false, reason: "indisponivel" }),
    };
    expectApiError(await setHistory(settingsApp({ service }).app, { enabled }), 503, "SERVICO_INDISPONIVEL");
  });

  test("o serviço que rejeita: 503, nunca 204", async () => {
    const service: AccountRouteOptions["service"] = {
      delete: () => Promise.resolve("indisponivel"),
      export: () => Promise.resolve({ ok: false }),
      settings: () => Promise.resolve({ ok: false }),
      setAnalysisHistory: () => Promise.reject(new Error("x")),
      setJobIdentity: () => Promise.reject(new Error("x")),
      summary: () => Promise.resolve({ ok: false }), pair: () => Promise.resolve({ ok: false as const }),
      analyses: () => Promise.resolve({ ok: false, reason: "indisponivel" }),
    };
    expectApiError(await setHistory(settingsApp({ service }).app), 503, "SERVICO_INDISPONIVEL");
  });

  test("log que lança no aviso: ainda 503", async () => {
    const store = new FakeSettingsStore();
    store.change = () => ({ done: false, unavailable: true });
    const { app } = settingsApp({ store, throwOn: ["historico_opcao_indisponivel"] });
    expectApiError(await setHistory(app), 503, "SERVICO_INDISPONIVEL");
    store.lookup = { found: false, unavailable: true };
    const other = settingsApp({ store, throwOn: ["conta_opcoes_indisponivel"] });
    expectApiError(await readSettings(other.app), 503, "SERVICO_INDISPONIVEL");
  });
});

describe("PUT /v1/account/job-identity (ADR-037 D-37-3 A)", () => {
  const setIdentity = (instance: ReturnType<typeof buildApp>, payload: unknown = { enabled: false }, headers: Record<string, string> = {}) => setHistory(instance, payload, headers, IDENTITY_PATH);

  test.each([true, false])("enabled %s: 204, no-store, na classe `conta`; só a opção da identificação muda", async (enabled) => {
    const { app, store, rate, quota } = settingsApp();
    const res = await setIdentity(app, { enabled });
    expect([res.statusCode, res.body, res.headers["cache-control"]]).toEqual([204, "", "no-store"]);
    expect(store.identityChanges).toEqual([{ subject: { userId: TEST_PRINCIPAL.userId, accessToken: TEST_TOKEN }, enabled }]);
    expect(store.changes).toHaveLength(0);
    expect(rate.calls.map((call) => call.rateClass)).toEqual(["conta"]);
    expect(quota.calls).toHaveLength(0);
  });

  test("o histórico não toca na identificação", async () => {
    const { app, store } = settingsApp();
    await setHistory(app, { enabled: true });
    expect(store.identityChanges).toHaveLength(0);
  });

  test("o banco que não confirma (sem o histórico, fora do ar): 503 com o aviso sem campo", async () => {
    const lines: string[] = [];
    const store = new FakeSettingsStore();
    store.change = () => ({ done: false, unavailable: true });
    const { app } = settingsApp({ store, lines });
    expectApiError(await setIdentity(app, { enabled: true }), 503, "SERVICO_INDISPONIVEL");
    expect(messages(lines, 40)).toEqual(["historico_opcao_indisponivel"]);
  });

  test("corpo fora do schema: 400; acima de 64 bytes: 413 sem parse; sem token: 401; nada chega ao banco", async () => {
    const { app, store, counts } = settingsApp();
    expectApiError(await setIdentity(app, { enabled: false, x: "a".repeat(64) }), 413, "PAYLOAD_GRANDE_DEMAIS");
    expect(counts.parser).toBe(0);
    for (const payload of [{}, { enabled: "true" }, { enabled: true, uid: "x" }, { jobIdentity: true }]) expectApiError(await setIdentity(app, payload), 400, "PAYLOAD_INVALIDO");
    expectApiError(await app.inject({ method: "PUT", url: IDENTITY_PATH, headers: { "content-type": "application/json" }, payload: '{"enabled":true}' }), 401, "NAO_AUTENTICADO");
    expect(store.identityChanges).toHaveLength(0);
  });

  test("a extensão só lê as opções: o PUT das duas dá 403, e a leitura passa com o CORS dela", async () => {
    const { app, store } = settingsApp();
    expectApiError(await setIdentity(app, { enabled: true }, { origin: EXTENSION }), 403, "PROIBIDO");
    expectApiError(await setHistory(app, { enabled: true }, { origin: EXTENSION }), 403, "PROIBIDO");
    expect([store.changes, store.identityChanges]).toEqual([[], []]);
    const read = await readSettings(app, { origin: EXTENSION });
    expect([read.statusCode, read.headers["access-control-allow-origin"], read.json()]).toEqual([200, EXTENSION, { analysisHistory: false, jobIdentity: false }]);
    const preflight = await app.inject({ method: "OPTIONS", url: SETTINGS_PATH, headers: { origin: EXTENSION, "access-control-request-method": "GET", "access-control-request-headers": "authorization" } });
    expect(preflight.statusCode).toBe(204);
  });
});

describe("handlers sem principal (quebra de invariante): 401, sem tocar no serviço", () => {
  test.each([
    ["leitura", createAccountSettingsHandler],
    ["opção do histórico", (service: AccountRouteOptions["service"]) => createOptionHandler(service, "setAnalysisHistory")],
    ["opção da identificação", (service: AccountRouteOptions["service"]) => createOptionHandler(service, "setJobIdentity")],
  ])("%s", async (_caso, create) => {
    let touched = 0;
    const service: AccountRouteOptions["service"] = {
      delete: () => Promise.resolve("indisponivel"),
      export: () => Promise.resolve({ ok: false }),
      settings: () => {
        touched += 1;
        return Promise.resolve({ ok: false });
      },
      setAnalysisHistory: () => {
        touched += 1;
        return Promise.resolve("indisponivel");
      },
      setJobIdentity: () => {
        touched += 1;
        return Promise.resolve("indisponivel");
      },
      summary: () => Promise.resolve({ ok: false }), pair: () => Promise.resolve({ ok: false as const }),
      analyses: () => Promise.resolve({ ok: false, reason: "indisponivel" }),
    };
    const bare = Fastify({ logger: false, genReqId: () => randomUUID() });
    bare.decorateRequest("principal", null);
    bare.all("/x", async (request, reply) => create(service)(request, reply));
    expect((await bare.inject({ method: "PUT", url: "/x", headers: { authorization: TEST_AUTHORIZATION } })).statusCode).toBe(401);
    const noBearer = Fastify({ logger: false, genReqId: () => randomUUID() });
    noBearer.decorateRequest("principal", null);
    noBearer.addHook("onRequest", async (request) => {
      request.principal = TEST_PRINCIPAL;
    });
    noBearer.all("/x", async (request, reply) => create(service)(request, reply));
    expect((await noBearer.inject({ method: "PUT", url: "/x" })).statusCode).toBe(401);
    expect(touched).toBe(0);
    await bare.close();
    await noBearer.close();
  });
});

describe("SR-12 (ADR-031 D7)", () => {
  test("nenhum sucesso vai ao log; os avisos sem campo; nada do sub nem do token em linha nenhuma", async () => {
    const lines: string[] = [];
    const store = new FakeSettingsStore();
    const { app } = settingsApp({ store, lines });
    expect((await readSettings(app)).statusCode).toBe(200);
    expect((await setHistory(app, { enabled: false })).statusCode).toBe(204);
    expect(messages(lines, 30).filter((msg) => msg !== "requisicao_recebida" && msg !== "requisicao_concluida")).toEqual([]);
    store.change = () => ({ done: false, unavailable: true });
    store.lookup = { found: false, unavailable: true };
    await setHistory(app);
    await readSettings(app);
    for (const warn of records(lines).filter((r) => r["level"] === 40)) {
      expect(Object.keys(warn).every((key) => (LOG_ALLOWLIST.top as readonly string[]).includes(key))).toBe(true);
    }
    const all = lines.join("\n");
    for (const secret of [TEST_PRINCIPAL.userId, TEST_PRINCIPAL.sessionId, TEST_TOKEN]) expect(all).not.toContain(secret);
    for (const message of ["conta_opcoes_indisponivel", "historico_opcao_indisponivel"]) expect(LOG_MESSAGES).toContain(message);
  });
});

describe("CORS (ADR-031 §7.2 D6.5): a extensão só alcança a leitura (ADR-037)", () => {
  test("origem da extensão na gravação: 403 na borda, antes do JWT e do banco; o preflight também", async () => {
    const { app, store, rate } = settingsApp();
    expectApiError(await setHistory(app, { enabled: false }, { origin: EXTENSION }), 403, "PROIBIDO");
    for (const [method, url] of [["PUT", SETTINGS_PATH], ["PUT", HISTORY_PATH], ["PUT", IDENTITY_PATH], ["GET", "/v1/account/analyses"], ["GET", "/v1/account/export"]] as const) {
      const preflight = await app.inject({ method: "OPTIONS", url, headers: { origin: EXTENSION, "access-control-request-method": method } });
      expect(preflight.statusCode).toBe(403);
    }
    expectApiError(await setHistory(app, { enabled: false }, { origin: EXTENSION }, "/v1/%61ccount/analysis-history"), 403, "PROIBIDO");
    expect(store.changes).toHaveLength(0);
    expect(store.lookups).toHaveLength(0);
    expect(rate.calls).toHaveLength(0);
  });

  test("origem fora da lista: 403; sem Origin (o portal, servidor a servidor) e com a origem do portal: passa", async () => {
    const { app, store } = settingsApp();
    expectApiError(await setHistory(app, { enabled: false }, { origin: "https://evil.invalid" }), 403, "PROIBIDO");
    expect(store.changes).toHaveLength(0);
    expect((await setHistory(app)).statusCode).toBe(204);
    const withOrigin = await readSettings(app, { origin: PORTAL });
    expect(withOrigin.statusCode).toBe(200);
    expect(withOrigin.headers["access-control-allow-origin"]).toBe(PORTAL);
  });
});
