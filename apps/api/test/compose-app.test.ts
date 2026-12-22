// Teste de boot do F1-API-04b (aceite do BACKLOG): a raiz de composição que o main.ts usa sobe com o ambiente
// completo, monta POST /v1/analyze e responde 401 sem token. Também prova o fluxo inteiro com as peças reais
// (JWT verificado num JWKS local, limites no Upstash simulado, critérios no PostgREST simulado com a pretensão
// cifrada) e a falha fechado do boot: sem a publishable, com chave secret ou legada, sem o anel da pretensão ou
// com o ambiente do Redis ou do JWT inválido, nada sobe. Nenhum teste toca serviço real nem Docker.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import { AnalysisStreamEventSchema, ApiErrorSchema, type AnalysisStreamEvent } from "@trampo/contracts";
import { AccountExportSchema } from "@trampo/contracts/account";
import { AuthSessionResponseSchema } from "@trampo/contracts/auth";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ZodError } from "zod";

import {
  CacheConfigError,
  CriteriaGuard,
  EXTRACTION_PROMPT_VERSION,
  ProviderChainConfigError,
  RouterConfigError,
} from "../src/application/index.js";
import { AppliedImportanceSchema, DimensionOutcomeSchema, ScoreDimensionSchema } from "@trampo/contracts/analysis-report";
import { JOB_COMPANY_MAX_CHARS, JOB_IDENTITY_TITLE_MAX_CHARS } from "@trampo/contracts/limits";
import { ACCOUNT_POSTGREST_CLIENT, NO_EXTRACTOR_PROMPT_VERSION, composeApp, type ComposedApp, type Environment } from "../src/composition/compose-app.js";
import {
  composeProductionApp,
  createProductionExtractor,
  productionLlmComposition,
  type ProductionLlmTestHooks,
} from "../src/composition/production-app.js";
import { AllowedAmrConfigError } from "../src/infrastructure/auth/allowed-amr-env.js";
import { AuthSessionConfigError } from "../src/infrastructure/auth/auth-session-env.js";
import { KeyringReuseError } from "../src/infrastructure/crypto/aead-envelope.js";
import { createHmacKeyPseudonymizer } from "../src/infrastructure/crypto/hmac-key-pseudonymizer.js";
import {
  RefreshKeyringConfigError,
  createAeadRefreshSealer,
  parseRefreshKeyring,
} from "../src/infrastructure/crypto/aead-refresh-sealer.js";
import { SalaryKeyringConfigError, createSalaryCipher, parseSalaryKeyring } from "../src/infrastructure/crypto/salary-cipher.js";
import { WORKERS_AI_DEFAULT_MODEL, WorkersAiConfigError } from "../src/infrastructure/llm/cloudflare-workers-ai-extractor.js";
import { GROQ_MODEL as GROQ_ADAPTER_MODEL, GroqConfigError } from "../src/infrastructure/llm/groq-extractor.js";
import { PostgrestClientConfigError } from "../src/infrastructure/supabase/postgrest-user-client.js";
import { SupabaseSecretKeyError } from "../src/infrastructure/supabase/secret-key-env.js";
import { INVALID_ADDRESS_BUCKET } from "../src/presentation/edge/client-address.js";
import { ClientIpModeConfigError } from "../src/presentation/edge/client-ip-mode.js";
import { OpenStreams } from "../src/presentation/streaming/open-streams.js";
import { InMemoryTelemetry } from "../src/infrastructure/telemetry/in-memory-telemetry.js";
import { systemClock } from "../src/infrastructure/time/system-clock.js";
import { CLEAN_RAW, CLEAN_TEXT, GROQ_MODEL, REQUEST_ID } from "./application/fakes/analyze-job-harness.js";
import { ScriptedExtractor } from "./application/fakes/scripted-extractor.js";
import { criteria, weighted } from "./domain/fakes/scoring-fixtures.js";
import { completion, startFakeGroq } from "./infrastructure/fakes/fake-groq.js";
import { FAKE_USER_EMAIL, FAKE_USER_IDP_NAME, startFakePostgrest, type FakePostgrest } from "./infrastructure/fakes/fake-postgrest.js";
import { startFakeUpstash, type FakeUpstash } from "./infrastructure/fakes/fake-upstash.js";
import { envelope, startFakeWorkersAi } from "./infrastructure/fakes/fake-workers-ai.js";
import { nowSeconds, signToken, signingKey, supabaseClaims, type SigningKey } from "./infrastructure/jwks-fixture.js";
import { GOTRUE_CANARIES, startFakeGotrue, type FakeGotrue } from "./support/fake-gotrue.js";
import { HAPPY_PATH_TIMEOUT_MS } from "./support/socket-deadlines.js";
import { NO_IDENTITY } from "./support/identity-fixtures.js";

const PUBLISHABLE = "sb_publishable_boot-teste";
const UPSTASH_TOKEN = "AXyz_token-de-boot.123";
const OWNER = "6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f";
const SALARY_KEY = randomBytes(32).toString("base64url");
const PEPPER = randomBytes(32).toString("base64url");
const REFRESH_KEY = randomBytes(32).toString("base64url");
const LEGACY_KEY_PREFIX = "eyJhbGciOiJIUzI1NiJ9";
// Canários das variáveis mortas (S-5a), montados em tempo de execução (cuidados 14 e 38 do TRILHAS).
const EDGE_KEYS_CANARY = `k1.${"canario"}-de-borda`;
const SECRET_KEY_CANARY = `sb_secret_${"canario"}-123`;
const SALARY = { minimum: 9_000, currency: "BRL", period: "mes", importance: weighted(3) } as const;

let postgrest: FakePostgrest;
let upstash: FakeUpstash;
let key: SigningKey;
let composed: ComposedApp | undefined;

beforeEach(async () => {
  key = await signingKey();
  postgrest = await startFakePostgrest(PUBLISHABLE);
  postgrest.jwks = [key.jwk];
  upstash = await startFakeUpstash(UPSTASH_TOKEN);
});
afterEach(async () => {
  await composed?.app.close();
  composed = undefined;
  await postgrest.close();
  await upstash.close();
});

function environment(over: Record<string, string | undefined> = {}): Environment {
  const origin = postgrest.url.origin;
  return {
    SUPABASE_URL: origin,
    SUPABASE_JWKS_URL: `${origin}/auth/v1/.well-known/jwks.json`,
    SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
    UPSTASH_REDIS_REST_URL: upstash.url.origin,
    UPSTASH_REDIS_REST_TOKEN: UPSTASH_TOKEN,
    RATE_KEY_PEPPER: PEPPER,
    CRITERIA_SALARY_KEYS: `k1:${SALARY_KEY}`,
    CRITERIA_SALARY_ACTIVE_KEY: "k1",
    CORS_ALLOWED_ORIGINS: "",
    TRUST_PROXY: "false",
    API_BEHIND_PROXY: "false",
    API_CLIENT_IP_SOURCE: "socket",
    AUTH_REFRESH_SEAL_KEYS: `r1k1:${REFRESH_KEY}`,
    AUTH_REFRESH_SEAL_ACTIVE_KEY: "r1k1",
    ...over,
  };
}

function boot(over: Record<string, string | undefined> = {}, options: Parameters<typeof composeApp>[1] = {}): ComposedApp {
  composed = composeApp(environment(over), { logger: false, ...options });
  return composed;
}

const body = (mode: "auto" | "aprofundada" = "auto") =>
  JSON.stringify({
    schemaVersion: 1,
    requestId: REQUEST_ID,
    source: { platform: "gupy", extractorVersion: "gupy-1" },
    job: { titleHint: "Desenvolvedor Backend Pleno", text: CLEAN_TEXT, clientTruncated: false },
    mode,
  });

const analyze = (instance: ComposedApp, headers: Record<string, string> = {}, mode: "auto" | "aprofundada" = "auto") =>
  instance.app.inject({ method: "POST", url: "/v1/analyze", headers: { "content-type": "application/json", ...headers }, payload: body(mode) });

function events(raw: string): AnalysisStreamEvent[] {
  return raw
    .trim()
    .split("\n\n")
    .map((block) => AnalysisStreamEventSchema.parse(JSON.parse(block.split("\n")[1]?.slice("data: ".length) ?? "")));
}

/** Grava a linha de um dono como o PUT /v1/criteria grava (pretensão só no cifrado) e devolve o token do OWNER. */
async function storeOwnerCriteria(owner: string = OWNER): Promise<string> {
  const value = criteria({ salary: SALARY });
  const { salary, schemaVersion, ...rest } = value;
  const cipher = createSalaryCipher(parseSalaryKeyring(`k1:${SALARY_KEY}`, "k1"));
  postgrest.rows.push({ user_id: owner, schema_version: schemaVersion, criteria: rest, salary_ciphertext: cipher.seal(owner, salary) });
  return ownerToken();
}

/** Token do OWNER, conhecido pela RLS do PostgREST simulado. */
async function ownerToken(): Promise<string> {
  const token = await signToken(key, supabaseClaims(`${postgrest.url.origin}/auth/v1`, { sub: OWNER }));
  postgrest.sessions.set(token, OWNER);
  return token;
}

function criteriaRequest(instance: ComposedApp, method: "GET" | "PUT", headers: Record<string, string> = {}, payload?: unknown) {
  return instance.app.inject({
    method,
    url: "/v1/criteria",
    headers: { ...(payload === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
}

describe("aceite: boot com o ambiente completo", () => {
  test("monta POST /v1/analyze e responde 401 sem token, sem tocar o banco nem o Redis", async () => {
    const instance = boot();
    const res = await analyze(instance);
    expect(res.statusCode).toBe(401);
    expect(ApiErrorSchema.parse(res.json()).code).toBe("NAO_AUTENTICADO");
    expect(postgrest.requests).toHaveLength(0);
    expect(upstash.requests).toHaveLength(0);
  });

  test("/health responde, e host e porta têm os padrões do .env.example", async () => {
    const instance = boot();
    expect((await instance.app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    expect([instance.host, instance.port]).toEqual(["127.0.0.1", 3001]);
  });

  test("sem a opção logger (o main.ts), sobe com o log padrão da lista fechada", async () => {
    composed = composeApp(environment());
    expect(composed.app.log.level).toBe("info");
    expect((await composed.app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
  });

  test("HOST e PORT do ambiente valem", () => {
    const instance = boot({ HOST: "0.0.0.0", PORT: "4010" });
    expect([instance.host, instance.port]).toEqual(["0.0.0.0", 4010]);
  });

  test("CORS_ALLOWED_ORIGINS do ambiente chega à borda: a origem listada é ecoada, outra é 403", async () => {
    const extension = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
    const instance = boot({ CORS_ALLOWED_ORIGINS: extension });
    const allowed = await analyze(instance, { origin: extension });
    expect(allowed.statusCode).toBe(401);
    expect(allowed.headers["access-control-allow-origin"]).toBe(extension);
    const denied = await analyze(instance, { origin: "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba" });
    expect(denied.statusCode).toBe(403);
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  test.each([
    ["false", "10.0.0.7"],
    ["10.0.0.0/8", "203.0.113.9"],
  ])("TRUST_PROXY=%s chega ao Fastify: o IP visto é %s", async (trustProxy, expected) => {
    const token = await signToken(key, supabaseClaims(`${postgrest.url.origin}/auth/v1`, { sub: OWNER }));
    const instance = boot({ TRUST_PROXY: trustProxy, API_BEHIND_PROXY: trustProxy === "false" ? "false" : "true" });
    instance.app.get("/probe/ip", async (request) => ({ ip: request.ip }));
    const res = await instance.app.inject({
      method: "GET",
      url: "/probe/ip",
      remoteAddress: "10.0.0.7",
      headers: { "x-forwarded-for": "203.0.113.9", authorization: `Bearer ${token}` },
    });
    expect(res.json()).toEqual({ ip: expected });
  });

  // S-5a (ADR-030 §8.2 D2; emenda da sessão 36 do ADR-007 D5): o modo do ambiente chega ao buildApp.
  test.each([
    ["203.0.113.7, 198.51.100.9", "198.51.100.9"],
    [undefined, INVALID_ADDRESS_BUCKET],
  ])("API_CLIENT_IP_SOURCE=ultimo-xff chega ao buildApp: com X-Forwarded-For %j, o IP do cliente é %s, nunca o socket", async (xff, expected) => {
    const token = await signToken(key, supabaseClaims(`${postgrest.url.origin}/auth/v1`, { sub: OWNER }));
    const instance = boot({ API_CLIENT_IP_SOURCE: "ultimo-xff", API_BEHIND_PROXY: "true" });
    instance.app.get("/probe/ip", async (request) => ({ ip: request.clientIp }));
    const res = await instance.app.inject({
      method: "GET",
      url: "/probe/ip",
      remoteAddress: "10.0.0.7",
      headers: { authorization: `Bearer ${token}`, ...(xff === undefined ? {} : { "x-forwarded-for": xff }) },
    });
    expect(res.json()).toEqual({ ip: expected });
  });

  test("o registro dos streams sai do boot e é o da rota de análise: com o encerramento em curso, o stream fecha na hora", async () => {
    const token = await storeOwnerCriteria();
    const instance = boot();
    expect(instance.streams).toBeInstanceOf(OpenStreams);
    instance.streams.closeAll();
    const res = await analyze(instance, { authorization: `Bearer ${token}` });
    const terminal = events(res.body).filter((event) => event.type !== "stage");
    expect(terminal).toMatchObject([{ type: "error", error: { code: "SERVICO_INDISPONIVEL" } }]);
  });

  test("a versão do extrator sem LLM usa o prompt p0", () => {
    expect(NO_EXTRACTOR_PROMPT_VERSION).toBe("p0");
  });
});

describe("fluxo completo com as peças reais", () => {
  test("token verificado, limites no Redis e critérios decifrados: 200 em SSE com um result", async () => {
    const token = await storeOwnerCriteria();
    const lines: string[] = [];
    const instance = boot({}, { logger: { level: "trace", stream: { write: (line: string) => lines.push(line) } } });
    const res = await analyze(instance, { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/event-stream/);
    const terminal = events(res.body).filter((event) => event.type !== "stage");
    expect(terminal.map((event) => event.type)).toEqual(["result"]);
    // O token do usuário foi ao PostgREST com a publishable (os critérios e, depois do result, a opção do histórico);
    // os limites passaram pelo Upstash.
    await vi.waitFor(() => expect(postgrest.requests).toHaveLength(2));
    expect(postgrest.requests).toEqual([
      expect.objectContaining({ method: "GET", apikey: PUBLISHABLE, authorization: `Bearer ${token}` }),
      expect.objectContaining({ method: "GET", apikey: PUBLISHABLE, authorization: `Bearer ${token}` }),
    ]);
    expect(new URL(postgrest.requests[1]?.url ?? "", "http://x").pathname).toBe("/rest/v1/user_settings");
    expect(upstash.requests.length).toBeGreaterThan(0);
    // SR-12 e critério 4: nada do token, da chave, do dono ou da pretensão no log.
    for (const leak of [token, PUBLISHABLE, OWNER, UPSTASH_TOKEN, SALARY_KEY, PEPPER, "9000"]) expect(lines.join("")).not.toContain(leak);
  });

  test("F1-OBS-03: o resumo de telemetria sai no fim do pedido que cruza os 15 minutos, com a telemetria do boot", async () => {
    const token = await storeOwnerCriteria();
    const telemetry = new InMemoryTelemetry();
    let now = 0;
    const lines: string[] = [];
    const instance = boot({}, { telemetry, summaryClock: { nowMs: () => now, sleep: () => Promise.resolve() }, logger: { level: "info", stream: { write: (line: string) => lines.push(line) } } });
    expect((await analyze(instance, { authorization: `Bearer ${token}` })).statusCode).toBe(200);
    now = 15 * 60_000;
    expect((await instance.app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    const summaries = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((record) => record["msg"] === "telemetria_resumo");
    expect(summaries).toHaveLength(1);
    expect(Object.keys(summaries[0]?.["resumo"] as object).some((key) => key.startsWith("analysis_total{"))).toBe(true);
    for (const leak of [token, OWNER]) expect(lines.join("")).not.toContain(leak);
  });

  test("07i: a análise conta na telemetria dada ao boot, a mesma instância que o BFF de autenticação recebe", async () => {
    const token = await storeOwnerCriteria();
    const telemetry = new InMemoryTelemetry();
    const instance = boot({}, { telemetry });
    expect((await analyze(instance, { authorization: `Bearer ${token}` })).statusCode).toBe(200);
    expect(telemetry.seriesKeys().filter((key) => key.startsWith("analysis_total"))).toHaveLength(1);
    expect(telemetry.seriesKeys().some((key) => key.startsWith("auth_"))).toBe(false);
  });

  test("F1-API-06 fatia 6b: com o gravador ligado e sem o consentimento (o padrão), nada vai a `analyses` (ADR-031 §7.2 D6.4)", async () => {
    const token = await storeOwnerCriteria();
    const telemetry = new InMemoryTelemetry();
    const instance = boot({}, { telemetry });
    expect((await analyze(instance, { authorization: `Bearer ${token}` })).statusCode).toBe(200);
    await vi.waitFor(() => expect(telemetry.seriesKeys()).toContain('analysis_record_total[["outcome","sem_consentimento"]]'));
    // A opção foi lida com o mesmo Bearer, e nenhum insert saiu.
    const settingsRead = postgrest.requests.find((sent) => sent.url.startsWith("/rest/v1/user_settings"));
    expect(settingsRead).toEqual(expect.objectContaining({ method: "GET", authorization: `Bearer ${token}` }));
    expect(postgrest.requests.some((sent) => sent.url.startsWith("/rest/v1/analyses"))).toBe(false);
    expect(postgrest.analyses).toHaveLength(0);
  });

  test("F1-API-06 fatia 6b: com o consentimento ligado, a linha mínima chega a `analyses` com o dono do token", async () => {
    const token = await storeOwnerCriteria();
    postgrest.settings.set(OWNER, true);
    const telemetry = new InMemoryTelemetry();
    const instance = boot({}, { telemetry });
    const res = await analyze(instance, { authorization: `Bearer ${token}` });
    const result = events(res.body).find((event) => event.type === "result") as { readonly report?: { readonly analysisId?: string } } | undefined;
    await vi.waitFor(() => expect(postgrest.analyses).toHaveLength(1));
    expect(postgrest.analyses[0]).toEqual(expect.objectContaining({ id: result?.report?.analysisId, user_id: OWNER }));
    expect(telemetry.seriesKeys()).toContain('analysis_record_total[["outcome","gravada"]]');
  });

  test("sem linha de critérios: 409 CRITERIOS_NAO_CONFIGURADOS", async () => {
    const token = await signToken(key, supabaseClaims(`${postgrest.url.origin}/auth/v1`, { sub: OWNER }));
    postgrest.sessions.set(token, OWNER);
    const res = await analyze(boot(), { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(409);
    expect(ApiErrorSchema.parse(res.json()).code).toBe("CRITERIOS_NAO_CONFIGURADOS");
  });

  test("anel do boot sem a chave da linha (chave perdida): 503, nunca 409", async () => {
    const token = await storeOwnerCriteria();
    const res = await analyze(boot({ CRITERIA_SALARY_KEYS: `k2:${randomBytes(32).toString("base64url")}`, CRITERIA_SALARY_ACTIVE_KEY: "k2" }), {
      authorization: `Bearer ${token}`,
    });
    expect(res.statusCode).toBe(503);
    expect(ApiErrorSchema.parse(res.json()).code).toBe("SERVICO_INDISPONIVEL");
  });
});

// F1-API-07, commit 07d (ADR-004 D6): o `amr` vale para TODA rota protegida já existente, pelo verificador do boot.
describe("amr exigido no boot (ADR-004 D6)", () => {
  /** Token de login por senha (o que o signup da pilha local emite), conhecido pela RLS do PostgREST simulado. */
  async function passwordToken(): Promise<string> {
    await storeOwnerCriteria();
    const token = await signToken(
      key,
      supabaseClaims(`${postgrest.url.origin}/auth/v1`, { sub: OWNER, amr: [{ method: "password", timestamp: 1 }] }),
    );
    postgrest.sessions.set(token, OWNER);
    return token;
  }

  test("ambiente padrão: token de senha dá 401 em /v1/analyze e /v1/criteria, sem tocar o banco nem o Redis", async () => {
    const token = await passwordToken();
    const instance = boot();
    const auth = { authorization: `Bearer ${token}` };
    const responses = [await analyze(instance, auth), await criteriaRequest(instance, "GET", auth)];
    for (const res of responses) {
      expect(res.statusCode).toBe(401);
      expect(ApiErrorSchema.parse(res.json()).code).toBe("NAO_AUTENTICADO");
    }
    expect(postgrest.requests.filter((request) => request.url.includes("/rest/v1/"))).toHaveLength(0);
    expect(upstash.requests).toHaveLength(0);
  });

  test("AUTH_ALLOWED_AMR=oauth explícito: o mesmo 401", async () => {
    const token = await passwordToken();
    const res = await analyze(boot({ AUTH_ALLOWED_AMR: "oauth", NODE_ENV: "test" }), { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(401);
  });

  test("pilha local (NODE_ENV=test e AUTH_ALLOWED_AMR=oauth,password): o token de senha entra", async () => {
    const token = await passwordToken();
    const res = await analyze(boot({ AUTH_ALLOWED_AMR: "oauth,password", NODE_ENV: "test" }), { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(200);
  });
});

describe("rotas de critérios (F1-API-05 commit 5; ADR-021 §4)", () => {
  const OTHER_OWNER = "0f9e8d7c-6b5a-4c3d-8e2f-1a0b9c8d7e6f";
  const restRequests = () => postgrest.requests.filter((request) => request.url.includes("/rest/v1/"));
  const capture = (lines: string[]) => ({ logger: { level: "trace" as const, stream: { write: (line: string) => lines.push(line) } } });

  test("o boot monta GET e PUT /v1/criteria: 401 com no-store sem token, sem tocar o banco nem o Redis", async () => {
    const instance = boot();
    for (const method of ["GET", "PUT"] as const) {
      const res = await criteriaRequest(instance, method, {}, method === "PUT" ? criteria() : undefined);
      expect(res.statusCode).toBe(401);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    expect(restRequests()).toHaveLength(0);
    expect(upstash.requests).toHaveLength(0);
  });

  test("PUT, GET e a análise passam pelo MESMO CriteriaGuard, com a pretensão só cifrada no banco", async () => {
    const seen = { load: new Set<unknown>(), save: new Set<unknown>() };
    const originalLoad = CriteriaGuard.prototype.load;
    const originalSave = CriteriaGuard.prototype.save;
    const loadSpy = vi.spyOn(CriteriaGuard.prototype, "load").mockImplementation(function (this: CriteriaGuard, ...args) {
      seen.load.add(this);
      return originalLoad.apply(this, args);
    });
    const saveSpy = vi.spyOn(CriteriaGuard.prototype, "save").mockImplementation(function (this: CriteriaGuard, ...args) {
      seen.save.add(this);
      return originalSave.apply(this, args);
    });
    try {
      const token = await ownerToken();
      const lines: string[] = [];
      const instance = boot({}, capture(lines));
      const value = criteria({ salary: SALARY });
      const auth = { authorization: `Bearer ${token}` };

      const saved = await criteriaRequest(instance, "PUT", auth, value);
      expect(saved.statusCode).toBe(204);
      expect(saved.body).toBe("");
      const [written] = restRequests();
      expect(written).toEqual(expect.objectContaining({ method: "POST", apikey: PUBLISHABLE, authorization: `Bearer ${token}` }));
      expect(written?.body).not.toContain("9000");
      expect(postgrest.rows).toEqual([expect.objectContaining({ user_id: OWNER })]);

      const read = await criteriaRequest(instance, "GET", auth);
      expect(read.statusCode).toBe(200);
      expect(read.headers["cache-control"]).toBe("no-store");
      expect(read.json()).toEqual(value);

      expect((await analyze(instance, auth)).statusCode).toBe(200);
      expect([loadSpy.mock.calls.length, saveSpy.mock.calls.length]).toEqual([2, 1]);
      const [guard] = [...seen.save];
      expect(guard).toBeInstanceOf(CriteriaGuard);
      expect([...seen.load]).toEqual([guard]);
      for (const leak of [token, OWNER, "9000", SALARY_KEY]) expect(lines.join("")).not.toContain(leak);
    } finally {
      loadSpy.mockRestore();
      saveSpy.mockRestore();
    }
  });

  test("GET com a linha só de outro dono: 409 CRITERIOS_NAO_CONFIGURADOS (a RLS a esconde)", async () => {
    const token = await storeOwnerCriteria(OTHER_OWNER);
    const res = await criteriaRequest(boot(), "GET", { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(409);
    expect(ApiErrorSchema.parse(res.json()).code).toBe("CRITERIOS_NAO_CONFIGURADOS");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  test("GET com a chave perdida: 503, nunca 409; o PUT seguinte recupera a linha (ADR-021 D2)", async () => {
    const token = await storeOwnerCriteria();
    const instance = boot({ CRITERIA_SALARY_KEYS: `k2:${randomBytes(32).toString("base64url")}`, CRITERIA_SALARY_ACTIVE_KEY: "k2" });
    const auth = { authorization: `Bearer ${token}` };
    const lost = await criteriaRequest(instance, "GET", auth);
    expect(lost.statusCode).toBe(503);
    expect(ApiErrorSchema.parse(lost.json()).code).toBe("SERVICO_INDISPONIVEL");
    expect((await criteriaRequest(instance, "PUT", auth, criteria({ salary: SALARY }))).statusCode).toBe(204);
    expect((await criteriaRequest(instance, "GET", auth)).json()).toEqual(criteria({ salary: SALARY }));
  });

  test("F1-SEC-02 (ADR-018, emenda da sessão 49): com a k2 ativa no anel, o GET responde igual, a linha volta recifrada em k2 e o resumo conta aceita", async () => {
    const token = await storeOwnerCriteria();
    const stored = postgrest.rows[0]?.salary_ciphertext;
    const telemetry = new InMemoryTelemetry();
    const instance = boot({ CRITERIA_SALARY_KEYS: `k1:${SALARY_KEY},k2:${randomBytes(32).toString("base64url")}`, CRITERIA_SALARY_ACTIVE_KEY: "k2" }, { telemetry });
    const auth = { authorization: `Bearer ${token}` };
    const res = await criteriaRequest(instance, "GET", auth);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(criteria({ salary: SALARY }));
    await vi.waitFor(() => expect(telemetry.counterSummary()["criteria_rewrap_total{outcome=aceita}"]).toBe(1));
    expect(postgrest.rows[0]?.salary_ciphertext).not.toBe(stored);
    expect(postgrest.rows[0]?.salary_ciphertext.split(".")[1]).toBe("k2");
    expect((await criteriaRequest(instance, "GET", auth)).json()).toEqual(criteria({ salary: SALARY }));
    expect(postgrest.requests.filter((request) => request.method === "PATCH")).toHaveLength(1);
  });

  test("PostgREST que recusa a gravação ecoando a linha: 503 sem eco e só `criterios_gravacao_indisponivel` no log", async () => {
    const token = await ownerToken();
    postgrest.mode = { kind: "status", status: 409, body: JSON.stringify({ details: "Failing row contains (9000, nota-canaria)" }) };
    const lines: string[] = [];
    const instance = boot({}, capture(lines));
    const res = await criteriaRequest(instance, "PUT", { authorization: `Bearer ${token}` }, criteria({ salary: SALARY, notes: "nota-canaria" }));
    expect(res.statusCode).toBe(503);
    for (const leak of ["nota-canaria", "9000", "Failing"]) {
      expect(res.body).not.toContain(leak);
      expect(lines.join("")).not.toContain(leak);
    }
    const warned = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((r) => r["level"] === 40);
    expect(warned.map((r) => r["msg"])).toEqual(["criterios_gravacao_indisponivel"]);
  });
});

describe("rota de feedback (ADR-031 D4)", () => {
  test("o boot monta POST /v1/analyses/:analysisId/feedback: 401 com no-store sem token, sem tocar o banco nem o Redis", async () => {
    const instance = boot();
    const res = await instance.app.inject({
      method: "POST",
      url: "/v1/analyses/1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d/feedback",
      headers: { "content-type": "application/json" },
      payload: '{"agreement":"concordo","reason":null}',
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(postgrest.requests).toHaveLength(0);
    expect(upstash.requests).toHaveLength(0);
  });

  test("pelas peças reais: a própria análise dá 204, a de outro dono dá 404 PROIBIDO, a classe `feedback` no Redis", async () => {
    const token = await ownerToken();
    const mine = "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d";
    const theirs = "2c3d4e5f-6071-4b8c-9d0e-1f2a3b4c5d6e";
    postgrest.analyses.push({ id: mine, user_id: OWNER }, { id: theirs, user_id: "0d9c8b7a-6f5e-4d3c-8b2a-1f0e9d8c7b6a" });
    const instance = boot();
    const send = (id: string) =>
      instance.app.inject({
        method: "POST",
        url: `/v1/analyses/${id}/feedback`,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        payload: '{"agreement":"discordo","reason":"veredito_errado"}',
      });
    expect((await send(mine)).statusCode).toBe(204);
    const denied = await send(theirs);
    expect(denied.statusCode).toBe(404);
    expect(ApiErrorSchema.parse(denied.json()).code).toBe("PROIBIDO");
    expect(postgrest.feedback).toEqual([expect.objectContaining({ analysis_id: mine, user_id: OWNER, agreement: "discordo" })]);
    expect(JSON.stringify(upstash.requests)).toContain("feedback");
  });
});

// F1-OBS-04 (ADR-031 §7.11; O1 a O6): pelas peças reais, com o PostgREST e o Upstash simulados em socket real.
describe("o sinal de discordo por plataforma e por versão (F1-OBS-04)", () => {
  const feedback = (instance: ComposedApp, token: string, id: string, payload: string) =>
    instance.app.inject({
      method: "POST",
      url: `/v1/analyses/${id}/feedback`,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      payload,
    });
  const resultId = (raw: string): string =>
    (events(raw).find((event) => event.type === "result") as { readonly report: { readonly analysisId: string } }).report.analysisId;

  test("a análise gravada deixa a meta no Upstash (TTL da retenção); o 1º voto conta pela plataforma e pela versão, o 2º não (O3, O4)", async () => {
    const token = await storeOwnerCriteria();
    postgrest.settings.set(OWNER, true);
    const telemetry = new InMemoryTelemetry();
    const instance = boot({}, { telemetry });
    const id = resultId((await analyze(instance, { authorization: `Bearer ${token}` })).body);
    await vi.waitFor(() => expect(upstash.store.values.get(`fb:meta:${id}`)).toBeDefined());
    // Sem LLM no boot, o caminho é determinístico: a versão é `nenhum`.
    expect(JSON.parse(String(upstash.store.values.get(`fb:meta:${id}`)))).toStrictEqual({ platform: "gupy", prompt: "nenhum" });
    expect(upstash.store.ttlMs.get(`fb:meta:${id}`)).toBe(90 * 86_400 * 1_000);
    expect((await feedback(instance, token, id, '{"agreement":"discordo","reason":"nota_alta_demais"}')).statusCode).toBe(204);
    expect((await feedback(instance, token, id, '{"agreement":"concordo","reason":null}')).statusCode).toBe(204);
    expect(postgrest.feedback).toEqual([expect.objectContaining({ analysis_id: id, agreement: "concordo" })]);
    expect(telemetry.counterSummary()).toMatchObject({
      "feedback_total{agreement=discordo,platform=gupy,prompt=nenhum}": 1,
      "analysis_feedback_total{agreement=discordo,reason=nota_alta_demais}": 1,
    });
    expect(Object.keys(telemetry.counterSummary()).filter((key) => key.includes("agreement=concordo"))).toEqual([]);
    expect(upstash.store.ttlMs.get(`fb:voto:${id}`)).toBe(90 * 86_400 * 1_000);
  });

  test("sem o consentimento, nada vai ao Upstash além do rate limit (O4)", async () => {
    const token = await storeOwnerCriteria();
    const telemetry = new InMemoryTelemetry();
    const instance = boot({}, { telemetry });
    await analyze(instance, { authorization: `Bearer ${token}` });
    await vi.waitFor(() => expect(telemetry.seriesKeys()).toContain('analysis_record_total[["outcome","sem_consentimento"]]'));
    expect([...upstash.store.values.keys()].some((stored) => stored.startsWith("fb:"))).toBe(false);
  });

  test("a linha forjada direto no PostgREST (a API nunca a viu) e a meta forjada no Upstash: `sem_meta` (O1, O2)", async () => {
    const token = await ownerToken();
    const forged = "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d";
    const tampered = "2c3d4e5f-6071-4b8c-9d0e-1f2a3b4c5d6e";
    postgrest.analyses.push({ id: forged, user_id: OWNER }, { id: tampered, user_id: OWNER });
    upstash.store.values.set(`fb:meta:${tampered}`, '{"platform":"twitter","prompt":"p3"}');
    const telemetry = new InMemoryTelemetry();
    const instance = boot({}, { telemetry });
    expect((await feedback(instance, token, forged, '{"agreement":"discordo","reason":"outro"}')).statusCode).toBe(204);
    expect((await feedback(instance, token, tampered, '{"agreement":"discordo","reason":"outro"}')).statusCode).toBe(204);
    expect(telemetry.counterSummary()).toMatchObject({ "feedback_total{agreement=discordo,platform=sem_meta,prompt=sem_meta}": 2 });
    expect(Object.keys(telemetry.counterSummary()).some((key) => key.includes("twitter"))).toBe(false);
  });

  test("nenhum identificador no resumo: o canário do analysisId, do sub e do requestId (O5), com o controle positivo", async () => {
    const token = await storeOwnerCriteria();
    postgrest.settings.set(OWNER, true);
    const telemetry = new InMemoryTelemetry();
    const instance = boot({}, { telemetry });
    const id = resultId((await analyze(instance, { authorization: `Bearer ${token}` })).body);
    await vi.waitFor(() => expect(upstash.store.values.get(`fb:meta:${id}`)).toBeDefined());
    expect((await feedback(instance, token, id, '{"agreement":"discordo","reason":null}')).statusCode).toBe(204);
    const canaries = [id, OWNER, REQUEST_ID].flatMap((value) => [value, value.replaceAll("-", "")]);
    const leaks = (text: string): string[] => canaries.filter((canary) => text.toLowerCase().includes(canary.toLowerCase()));
    const summary = JSON.stringify(telemetry.counterSummary());
    expect(summary).toContain("feedback_total{agreement=discordo,platform=gupy,prompt=nenhum}");
    expect(leaks(summary)).toEqual([]);
    // Controle positivo: os canários estavam em jogo (o id está nos comandos do Upstash), e o detector os acha.
    expect(leaks(JSON.stringify(upstash.requests.map((request) => request.commands)))).toContain(id);
    expect(leaks(`${summary}${OWNER}${REQUEST_ID}`)).toEqual(expect.arrayContaining([OWNER, REQUEST_ID]));
  });

  test("o Upstash fora do ar: a análise e o 204 iguais, e nenhum voto contado (O6)", async () => {
    const token = await storeOwnerCriteria();
    postgrest.settings.set(OWNER, true);
    const telemetry = new InMemoryTelemetry();
    const instance = boot({}, { telemetry });
    const id = resultId((await analyze(instance, { authorization: `Bearer ${token}` })).body);
    await vi.waitFor(() => expect(postgrest.analyses).toHaveLength(1));
    // Só o sinal cai: o rate limit da rota de feedback roda antes, com o Upstash normal.
    const exec = upstash.store.transaction.bind(upstash.store);
    upstash.store.transaction = (commands) => (JSON.stringify(commands).includes("fb:") ? commands.map(() => ({ error: "ERR fora do ar" })) : exec(commands));
    expect((await feedback(instance, token, id, '{"agreement":"discordo","reason":null}')).statusCode).toBe(204);
    expect(telemetry.seriesKeys().some((key) => key.startsWith("feedback_total"))).toBe(false);
  });
});

describe("rotas da conta (ADR-029 D3 a D5)", () => {
  const OTHER_OWNER = "0f9e8d7c-6b5a-4c3d-8e2f-1a0b9c8d7e6f";
  const ANALYSIS_ID = "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b";
  const CONFIRMED = { schemaVersion: 1, confirmation: "excluir minha conta" };
  const restRequests = () => postgrest.requests.filter((request) => request.url.includes("/rest/v1/"));
  const capture = (lines: string[]) => ({ logger: { level: "trace" as const, stream: { write: (line: string) => lines.push(line) } } });
  const exportData = (instance: ComposedApp, headers: Record<string, string> = {}) => instance.app.inject({ method: "GET", url: "/v1/account/export", headers });
  const remove = (instance: ComposedApp, headers: Record<string, string> = {}, payload: unknown = CONFIRMED) =>
    instance.app.inject({ method: "POST", url: "/v1/account/delete", headers: { "content-type": "application/json", ...headers }, payload: JSON.stringify(payload) });
  const analysisRow = (owner: string) => ({ id: ANALYSIS_ID, user_id: owner, created_at: "2026-11-15T12:00:00+00:00", decision_path: "extracao_llm", verdict: "neutro", score: 50 });
  const feedbackRow = (owner: string) => ({ analysis_id: ANALYSIS_ID, user_id: owner, agreement: "concordo", reason: null, updated_at: "2026-11-15T12:30:00+00:00" });

  test("o cliente da conta fica logo abaixo do prazo da exclusão e lê até 256 KiB por página (ADR-031 D5)", () => {
    expect(ACCOUNT_POSTGREST_CLIENT).toEqual({ timeoutMs: 1_800, maxResponseBytes: 2_621_440 });
    expect(Object.isFrozen(ACCOUNT_POSTGREST_CLIENT)).toBe(true);
    // A maior linha possível (ADR-037): 4 bytes por caractere, os 9 itens do resumo e o maior link, com os espaços do jsonb.
    const longest = (options: readonly string[]): string => options.reduce((a, b) => (b.length > a.length ? b : a));
    const row = {
      ...analysisRow("0".repeat(36)),
      score_detail: ScoreDimensionSchema.options.map((dimension) => ({ dimension, outcome: longest(DimensionOutcomeSchema.options), importance: longest(AppliedImportanceSchema.options) })),
      job_company: "\u{1F600}".repeat(JOB_COMPANY_MAX_CHARS),
      job_title: "\u{1F600}".repeat(JOB_IDENTITY_TITLE_MAX_CHARS),
      job_url: `https://${"a".repeat(63)}.vagas.solides.com.br/vaga/${"9".repeat(20)}`,
    };
    expect(Buffer.byteLength(JSON.stringify(row, null, 1)) * 1_000).toBeLessThan(ACCOUNT_POSTGREST_CLIENT.maxResponseBytes);
  });

  test("F1-PORTAL-05: a exportação traz a identidade do GoTrue (Bearer do dono, nada do nome do IdP); o GoTrue fora derruba tudo (P-2, P-3)", async () => {
    const token = await ownerToken();
    const instance = boot();
    const res = await exportData(instance, { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(200);
    const document = AccountExportSchema.parse(res.json());
    expect(document.schemaVersion).toBe(2);
    expect(document.identity).toEqual({ email: FAKE_USER_EMAIL, providers: ["github"], createdAt: "2026-11-01T10:00:00.000Z" });
    expect(res.body).not.toContain(FAKE_USER_IDP_NAME);
    const userRead = postgrest.requests.find((request) => request.url === "/auth/v1/user");
    expect(userRead).toEqual(expect.objectContaining({ method: "GET", authorization: `Bearer ${token}` }));
    postgrest.users.set(OWNER, null);
    const failed = await exportData(instance, { authorization: `Bearer ${token}` });
    expect(failed.statusCode).toBe(503);
    expect(failed.body).not.toContain(FAKE_USER_EMAIL);
  });

  test("o boot monta as duas rotas: 401 com no-store sem token, sem tocar o banco nem o Redis", async () => {
    const instance = boot();
    for (const res of [await exportData(instance), await remove(instance)]) {
      expect(res.statusCode).toBe(401);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    expect(restRequests()).toHaveLength(0);
    expect(upstash.requests).toHaveLength(0);
  });

  test("exportação pelas peças reais: a pretensão decifrada, as duas listas do dono, a classe `conta` no Redis e nada no log", async () => {
    const token = await storeOwnerCriteria();
    postgrest.analyses.push(analysisRow(OWNER), analysisRow(OTHER_OWNER));
    postgrest.feedback.push(feedbackRow(OWNER), feedbackRow(OTHER_OWNER));
    const lines: string[] = [];
    const res = await exportData(boot({}, capture(lines)), { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const document = AccountExportSchema.parse(res.json());
    expect(document.criteria).toEqual(criteria({ salary: SALARY }));
    expect(document.analyses).toEqual([{ id: ANALYSIS_ID, createdAt: "2026-11-15T12:00:00.000Z", decisionPath: "extracao_llm", verdict: "neutro", score: 50, ...NO_IDENTITY }]);
    expect(document.feedback).toEqual([{ analysisId: ANALYSIS_ID, agreement: "concordo", reason: null, updatedAt: "2026-11-15T12:30:00.000Z" }]);
    expect([document.analysesTruncated, document.feedbackTruncated]).toEqual([false, false]);
    // Três leituras, todas com a publishable e o Bearer do dono; nenhuma escrita.
    expect(restRequests().map((request) => `${request.method} ${new URL(request.url, "http://x").pathname}`).sort()).toEqual([
      "GET /rest/v1/analyses",
      "GET /rest/v1/analysis_feedback",
      "GET /rest/v1/user_criteria",
    ]);
    for (const request of restRequests()) expect(request).toEqual(expect.objectContaining({ apikey: PUBLISHABLE, authorization: `Bearer ${token}` }));
    expect(JSON.stringify(upstash.requests.map((request) => request.commands))).toContain("rl:conta:");
    for (const leak of [token, OWNER, "9000", SALARY_KEY, ANALYSIS_ID]) expect(lines.join("")).not.toContain(leak);
  });

  test("exclusão pelas peças reais: um RPC sem argumento com o Bearer do dono, 204, e só as linhas dele somem", async () => {
    const token = await storeOwnerCriteria();
    await storeOwnerCriteria(OTHER_OWNER);
    postgrest.analyses.push(analysisRow(OWNER), analysisRow(OTHER_OWNER));
    postgrest.feedback.push(feedbackRow(OWNER), feedbackRow(OTHER_OWNER));
    const lines: string[] = [];
    const instance = boot({}, capture(lines));
    const res = await remove(instance, { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(204);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(restRequests().map((request) => `${request.method} ${request.url} ${request.body}`)).toEqual(["POST /rest/v1/rpc/delete_own_account {}"]);
    expect(restRequests()[0]).toEqual(expect.objectContaining({ apikey: PUBLISHABLE, authorization: `Bearer ${token}` }));
    expect(postgrest.deletions).toEqual([OWNER]);
    expect([postgrest.rows, postgrest.analyses, postgrest.feedback].map((list) => list.map((row) => row.user_id))).toEqual([[OTHER_OWNER], [OTHER_OWNER], [OTHER_OWNER]]);
    const records = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(records.filter((r) => r["msg"] === "conta_excluida")).toHaveLength(1);
    for (const leak of [token, OWNER, "excluir minha conta"]) expect(lines.join("")).not.toContain(leak);
    // Depois: a exportação do mesmo token sai vazia (o access ainda vale), nunca a de outro dono.
    const after = AccountExportSchema.parse((await exportData(instance, { authorization: `Bearer ${token}` })).json());
    expect([after.criteria, after.analyses, after.feedback]).toEqual([null, [], []]);
  });

  test("F1-API-06 fatia 6b, a opção do histórico pelas peças reais: ligar, analisar (grava), desligar (apaga), ler", async () => {
    const token = await storeOwnerCriteria();
    postgrest.analyses.push(analysisRow(OTHER_OWNER));
    const lines: string[] = [];
    const instance = boot({}, capture(lines));
    const auth = { authorization: `Bearer ${token}` };
    const read = async () => instance.app.inject({ method: "GET", url: "/v1/account/settings", headers: auth });
    const put = async (enabled: boolean) =>
      instance.app.inject({ method: "PUT", url: "/v1/account/analysis-history", headers: { ...auth, "content-type": "application/json" }, payload: JSON.stringify({ enabled }) });
    // A leitura na classe `historico` (10 por minuto); ligar e desligar na `conta` (3 por minuto, a mais estrita).
    expect((await read()).json()).toEqual({ analysisHistory: false, jobIdentity: false });
    const on = await put(true);
    expect([on.statusCode, on.headers["cache-control"]]).toEqual([204, "no-store"]);
    expect(postgrest.settings.get(OWNER)).toBe(true);
    expect((await analyze(instance, auth)).statusCode).toBe(200);
    await vi.waitFor(() => expect(postgrest.analyses.filter((row) => row.user_id === OWNER)).toHaveLength(1));
    expect((await put(false)).statusCode).toBe(204);
    // Desligar apagou só as do dono; a do outro fica.
    expect(postgrest.analyses.map((row) => row.user_id)).toEqual([OTHER_OWNER]);
    expect(postgrest.settings.get(OWNER)).toBe(false);
    // Ler de novo depois de ligar e desligar (o HITL-050 §5: na `conta`, era a 4ª chamada e dava 429, "não lida").
    for (let visit = 0; visit < 3; visit += 1) expect((await read()).json()).toEqual({ analysisHistory: false, jobIdentity: false });
    // A gravação continua na `conta`: a 3ª passa (desligar é idempotente), a 4ª no mesmo minuto é 429.
    expect((await put(false)).statusCode).toBe(204);
    expect((await put(false)).statusCode).toBe(429);
    expect(postgrest.consentCalls).toEqual([
      { owner: OWNER, name: "enable_analysis_history" },
      { owner: OWNER, name: "disable_analysis_history" },
      { owner: OWNER, name: "disable_analysis_history" },
    ]);
    // As duas classes no Redis, e nada do dono nem do token no log.
    const commands = JSON.stringify(upstash.requests.map((request) => request.commands));
    expect(commands).toContain("rl:conta:");
    expect(commands).toContain("rl:historico:");
    for (const leak of [token, OWNER]) expect(lines.join("")).not.toContain(leak);
  });

  test("login antigo no banco: 403 PROIBIDO, e nada some", async () => {
    const token = await storeOwnerCriteria();
    postgrest.deleteResult = "login_antigo";
    const res = await remove(boot(), { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(403);
    expect(ApiErrorSchema.parse(res.json()).code).toBe("PROIBIDO");
    expect(postgrest.rows).toHaveLength(1);
  });

  test("PostgREST fora do ar ou com resposta fora das três palavras: 503 e só o aviso no log", async () => {
    const token = await ownerToken();
    const lines: string[] = [];
    const instance = boot({}, capture(lines));
    postgrest.mode = { kind: "status", status: 503 };
    expect((await remove(instance, { authorization: `Bearer ${token}` })).statusCode).toBe(503);
    expect((await exportData(instance, { authorization: `Bearer ${token}` })).statusCode).toBe(503);
    postgrest.mode = { kind: "normal" };
    postgrest.deleteResult = { ok: true };
    const res = await remove(instance, { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(503);
    expect(ApiErrorSchema.parse(res.json()).code).toBe("SERVICO_INDISPONIVEL");
    const warned = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((r) => r["level"] === 40).map((r) => r["msg"]);
    expect(warned.filter((msg) => String(msg).startsWith("conta_"))).toEqual(["conta_exclusao_indisponivel", "conta_exportacao_indisponivel", "conta_exclusao_indisponivel"]);
  });

  test("sem a frase de confirmação: 400, e o banco não é tocado", async () => {
    const token = await ownerToken();
    const res = await remove(boot(), { authorization: `Bearer ${token}` }, { schemaVersion: 1 });
    expect(res.statusCode).toBe(400);
    expect(restRequests()).toHaveLength(0);
  });
});

describe("falha fechado no boot", () => {
  test.each<[string, Record<string, string | undefined>, new (...args: never[]) => Error]>([
    ["sem SUPABASE_PUBLISHABLE_KEY", { SUPABASE_PUBLISHABLE_KEY: undefined }, PostgrestClientConfigError],
    ["com a chave secret no lugar da publishable", { SUPABASE_PUBLISHABLE_KEY: "sb_secret_vazada-123" }, PostgrestClientConfigError],
    ["com a chave legada (eyJ)", { SUPABASE_PUBLISHABLE_KEY: `${LEGACY_KEY_PREFIX}.eyJyb2xlIjoiYW5vbiJ9.assinatura` }, PostgrestClientConfigError],
    ["sem CRITERIA_SALARY_KEYS", { CRITERIA_SALARY_KEYS: undefined }, SalaryKeyringConfigError],
    ["sem CRITERIA_SALARY_ACTIVE_KEY", { CRITERIA_SALARY_ACTIVE_KEY: undefined }, SalaryKeyringConfigError],
    ["kid ativo fora do anel", { CRITERIA_SALARY_ACTIVE_KEY: "k9" }, SalaryKeyringConfigError],
    ["chave da pretensão curta", { CRITERIA_SALARY_KEYS: `k1:${randomBytes(16).toString("base64url")}` }, SalaryKeyringConfigError],
    ["sem UPSTASH_REDIS_REST_TOKEN", { UPSTASH_REDIS_REST_TOKEN: undefined }, ZodError],
    ["sem RATE_KEY_PEPPER", { RATE_KEY_PEPPER: undefined }, ZodError],
    ["sem SUPABASE_URL", { SUPABASE_URL: undefined }, ZodError],
    ["JWKS de outro projeto", { SUPABASE_JWKS_URL: "https://outro.supabase.co/auth/v1/.well-known/jwks.json" }, ZodError],
    ["TRUST_PROXY true", { TRUST_PROXY: "true" }, ZodError],
    ["AUTH_ALLOWED_AMR com senha fora de NODE_ENV=test", { AUTH_ALLOWED_AMR: "oauth,password" }, AllowedAmrConfigError],
    ["AUTH_ALLOWED_AMR com senha e NODE_ENV=production", { AUTH_ALLOWED_AMR: "password", NODE_ENV: "production" }, AllowedAmrConfigError],
    ["AUTH_ALLOWED_AMR com otp", { AUTH_ALLOWED_AMR: "oauth,otp", NODE_ENV: "test" }, AllowedAmrConfigError],
    // F1-API-07 07g (ADR-004 D5 e D8 item 4): o anel do refresh, as idades e o API_BEHIND_PROXY no boot.
    ["sem API_BEHIND_PROXY fora de NODE_ENV=test", { API_BEHIND_PROXY: undefined }, ClientIpModeConfigError],
    ["sem API_BEHIND_PROXY com NODE_ENV=production", { API_BEHIND_PROXY: undefined, NODE_ENV: "production" }, ClientIpModeConfigError],
    ["API_BEHIND_PROXY=true com TRUST_PROXY=false", { API_BEHIND_PROXY: "true" }, ClientIpModeConfigError],
    ["API_BEHIND_PROXY=false com os saltos do proxy", { TRUST_PROXY: "10.0.0.0/8" }, ClientIpModeConfigError],
    ["API_BEHIND_PROXY fora de true e false", { API_BEHIND_PROXY: "sim" }, ClientIpModeConfigError],
    // S-5a (ADR-030 §8.3 condições 3 e 5; emenda da sessão 36 do ADR-007 D5): o modo de IP e as variáveis mortas.
    ["sem API_CLIENT_IP_SOURCE fora de NODE_ENV=test", { API_CLIENT_IP_SOURCE: undefined }, ClientIpModeConfigError],
    ["API_CLIENT_IP_SOURCE=cloudflare (o plano do Koyeb)", { API_CLIENT_IP_SOURCE: "cloudflare" }, ClientIpModeConfigError],
    ["ultimo-xff com TRUST_PROXY", { API_CLIENT_IP_SOURCE: "ultimo-xff", API_BEHIND_PROXY: "true", TRUST_PROXY: "10.0.0.0/8" }, ClientIpModeConfigError],
    ["ultimo-xff com API_BEHIND_PROXY=false", { API_CLIENT_IP_SOURCE: "ultimo-xff" }, ClientIpModeConfigError],
    ["EDGE_AUTH_KEYS vazia", { EDGE_AUTH_KEYS: "" }, ClientIpModeConfigError],
    ["EDGE_AUTH_KEYS com um anel", { EDGE_AUTH_KEYS: EDGE_KEYS_CANARY }, ClientIpModeConfigError],
    ["SUPABASE_SECRET_KEY presente", { SUPABASE_SECRET_KEY: SECRET_KEY_CANARY }, SupabaseSecretKeyError],
    ["SUPABASE_SECRET_KEY vazia", { SUPABASE_SECRET_KEY: "" }, SupabaseSecretKeyError],
    ["sem AUTH_REFRESH_SEAL_KEYS", { AUTH_REFRESH_SEAL_KEYS: undefined }, RefreshKeyringConfigError],
    ["sem AUTH_REFRESH_SEAL_ACTIVE_KEY", { AUTH_REFRESH_SEAL_ACTIVE_KEY: undefined }, RefreshKeyringConfigError],
    ["kid do refresh fora de [a-z0-9]{1,16}", { AUTH_REFRESH_SEAL_KEYS: `R1:${REFRESH_KEY}`, AUTH_REFRESH_SEAL_ACTIVE_KEY: "R1" }, RefreshKeyringConfigError],
    ["chave do refresh curta", { AUTH_REFRESH_SEAL_KEYS: `r1k1:${randomBytes(16).toString("base64url")}` }, RefreshKeyringConfigError],
    ["idade máxima abaixo de 3.600", { AUTH_SESSION_MAX_AGE_SECONDS: "3599" }, AuthSessionConfigError],
    // F1-API-09 (ADR-004 D5): o teto é o 86.400 do hook; o teto antigo de 7 dias também não sobe.
    ["idade máxima acima de 86.400", { AUTH_SESSION_MAX_AGE_SECONDS: "86401" }, AuthSessionConfigError],
    ["idade máxima no teto antigo de 604.800", { AUTH_SESSION_MAX_AGE_SECONDS: "604800" }, AuthSessionConfigError],
    ["inatividade acima da idade máxima", { AUTH_SESSION_MAX_AGE_SECONDS: "7200", AUTH_SESSION_IDLE_SECONDS: "7201" }, AuthSessionConfigError],
    ["a chave da pretensão repetida no anel do refresh (pendência do 07b)", { AUTH_REFRESH_SEAL_KEYS: `r1k1:${REFRESH_KEY},r2:${SALARY_KEY}` }, KeyringReuseError],
    ["a chave do refresh repetida no anel da pretensão", { CRITERIA_SALARY_KEYS: `k1:${SALARY_KEY},k2:${REFRESH_KEY}` }, KeyringReuseError],
  ])("%s: nada sobe e a mensagem não repete segredo", (_name, over, kind) => {
    let error: unknown;
    try {
      composeApp(environment(over), { logger: false });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(kind);
    const message = String((error as Error).message);
    for (const secret of [SALARY_KEY, REFRESH_KEY, PEPPER, UPSTASH_TOKEN, "sb_secret_vazada-123", LEGACY_KEY_PREFIX, "r1k1", "r2", "k2", EDGE_KEYS_CANARY, SECRET_KEY_CANARY, "10.0.0.0"]) {
      expect(message).not.toContain(secret);
    }
  });

  test("F1-API-09: AUTH_SESSION_MAX_AGE_SECONDS=86401 não sobe, e nem o log nem a mensagem trazem o valor", async () => {
    const lines: string[] = [];
    let error: unknown;
    try {
      composeApp(environment({ AUTH_SESSION_MAX_AGE_SECONDS: "86401" }), {
        logger: { level: "trace", stream: { write: (line) => void lines.push(line) } },
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AuthSessionConfigError);
    expect(String((error as Error).message)).toContain("AUTH_SESSION_MAX_AGE_SECONDS");
    expect(String((error as Error).message)).not.toContain("86401");
    for (const line of lines) expect(line).not.toContain("86401");
    // Controle: o mesmo logger, com o teto exato, sobe e escreve (o "nenhum log" acima não é um logger mudo).
    composed = composeApp(environment({ AUTH_SESSION_MAX_AGE_SECONDS: "86400" }), {
      logger: { level: "trace", stream: { write: (line) => void lines.push(line) } },
    });
    expect((await composed.app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    expect(lines.some((line) => line.includes("requisicao_recebida"))).toBe(true);
  });
});

// F1-OBS-02 (ADR-015, emenda da sessão 43; I-1 a I-6): pelas peças reais, com o LLM simulado, o PostgREST e o Upstash
// simulados em socket real. Três usuários distintos com "fato extraído errado" derrubam a entrada do cache da vaga; um
// usuário com três análises da mesma vaga, não; sem o consentimento, nada liga a análise à vaga; nenhum `sub` cru vai ao
// Upstash (SR-17).
describe("a invalidação do cache por discordo recorrente (F1-OBS-02)", () => {
  const USERS = ["7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e", "9c3d4e5f-6a7b-4c8d-ae9f-1a2b3c4d5e6f"] as const;
  const wrongFact = '{"agreement":"discordo","reason":"fato_extraido_errado"}';
  const llmOptions = () => ({
    extractors: [new ScriptedExtractor("groq", systemClock, [{ kind: "ok", raw: CLEAN_RAW }, { kind: "ok", raw: CLEAN_RAW }, { kind: "ok", raw: CLEAN_RAW }] as const, GROQ_MODEL)],
    promptVersion: "p3",
  });
  const cacheKeys = (): string[] => [...upstash.store.values.keys()].filter((stored) => stored.startsWith("jobfacts:"));

  /** Um usuário com os critérios gravados, o histórico ligado (ou não) e um token que a RLS simulada conhece. */
  async function user(sub: string, consent = true): Promise<string> {
    const { salary, schemaVersion, ...rest } = criteria({ salary: SALARY });
    const cipher = createSalaryCipher(parseSalaryKeyring(`k1:${SALARY_KEY}`, "k1"));
    postgrest.rows.push({ user_id: sub, schema_version: schemaVersion, criteria: rest, salary_ciphertext: cipher.seal(sub, salary) });
    if (consent) postgrest.settings.set(sub, true);
    const token = await signToken(key, supabaseClaims(`${postgrest.url.origin}/auth/v1`, { sub }));
    postgrest.sessions.set(token, sub);
    return token;
  }

  /** Analisa a vaga (aprofundada, pelo LLM ou pelo cache) e espera a ligação gravada; devolve o id da análise. */
  async function analyzed(instance: ComposedApp, token: string, linked = true): Promise<string> {
    const res = await analyze(instance, { authorization: `Bearer ${token}` }, "aprofundada");
    const report = (events(res.body).find((event) => event.type === "result") as { readonly report: { readonly analysisId: string; readonly decisionPath: string } }).report;
    expect(["extracao_llm", "cache_jobfacts"]).toContain(report.decisionPath);
    if (linked) await vi.waitFor(() => expect(upstash.store.values.get(`fb:cache:${report.analysisId}`)).toMatch(/^[0-9a-f]{64}$/));
    await vi.waitFor(() => expect(cacheKeys()).toHaveLength(1));
    return report.analysisId;
  }

  const vote = (instance: ComposedApp, token: string, id: string) =>
    instance.app.inject({
      method: "POST",
      url: `/v1/analyses/${id}/feedback`,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      payload: wrongFact,
    });

  test("três usuários distintos com fato errado: a entrada do cache e o conjunto saem, e o evento vai ao resumo", async () => {
    const telemetry = new InMemoryTelemetry();
    const instance = boot({ LLM_PROVIDER_CHAIN: "groq" }, { telemetry, llm: llmOptions() });
    const tokens = await Promise.all(USERS.map((sub) => user(sub)));
    const ids: string[] = [];
    for (const token of tokens) ids.push(await analyzed(instance, token));
    const [cacheKey] = cacheKeys();
    const textHash = String(upstash.store.values.get(`fb:cache:${ids[0] ?? ""}`));
    expect(cacheKey?.endsWith(`:${textHash}`)).toBe(true);
    // I-2: a ligação vive 24 h.
    expect(upstash.store.ttlMs.get(`fb:cache:${ids[0] ?? ""}`)).toBe(86_400 * 1_000);

    for (const [i, token] of tokens.slice(0, 2).entries()) expect((await vote(instance, token, ids[i] ?? "")).statusCode).toBe(204);
    expect(cacheKeys()).toHaveLength(1);
    expect((upstash.store.values.get(`fb:ruim:${textHash}`) as Set<string> | undefined)?.size).toBe(2);
    // I-3: o membro é o HMAC com o pepper do rate limit no domínio `voto`, nunca o do balde do rate limit (`sub`).
    const pseudonymizer = createHmacKeyPseudonymizer(PEPPER);
    const members = [...((upstash.store.values.get(`fb:ruim:${textHash}`) as Set<string> | undefined) ?? [])].sort();
    expect(members).toEqual(USERS.slice(0, 2).map((sub) => pseudonymizer.pseudonym("voto", sub)).sort());
    expect(members.some((member) => USERS.some((sub) => member === pseudonymizer.pseudonym("sub", sub)))).toBe(false);
    expect(upstash.store.ttlMs.get(`fb:ruim:${textHash}`)).toBe(864_000 * 1_000);
    // A ligação já usada sai antes das 24 h.
    expect(upstash.store.values.has(`fb:cache:${ids[0] ?? ""}`)).toBe(false);

    expect((await vote(instance, tokens[2] ?? "", ids[2] ?? "")).statusCode).toBe(204);
    expect(cacheKeys()).toEqual([]);
    expect(upstash.store.values.has(`fb:ruim:${textHash}`)).toBe(false);
    expect(telemetry.seriesKeys().filter((series) => series.startsWith("analysis_cache_invalidated_total"))).toHaveLength(1);

    // SR-17 (I-3): nenhum `sub` cru em nenhum comando ao Upstash; controle positivo: os ids das análises estão lá.
    const sent = JSON.stringify(upstash.requests.map((request) => request.commands)).toLowerCase();
    const leaks = (values: readonly string[]): string[] => values.flatMap((value) => [value, value.replaceAll("-", "")]).filter((form) => sent.includes(form));
    expect(leaks(USERS)).toEqual([]);
    expect(leaks([ids[0] ?? ""])).not.toEqual([]);
  });

  test("um usuário com três análises da mesma vaga conta uma vez: a entrada fica (I-4)", async () => {
    const telemetry = new InMemoryTelemetry();
    const instance = boot({ LLM_PROVIDER_CHAIN: "groq" }, { telemetry, llm: llmOptions() });
    const token = await user(USERS[0]);
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) ids.push(await analyzed(instance, token));
    for (const id of ids) expect((await vote(instance, token, id)).statusCode).toBe(204);
    expect(cacheKeys()).toHaveLength(1);
    const sets = [...upstash.store.values.entries()].filter(([name]) => name.startsWith("fb:ruim:"));
    expect(sets).toHaveLength(1);
    expect((sets[0]?.[1] as Set<string>).size).toBe(1);
    expect(telemetry.seriesKeys().some((series) => series.startsWith("analysis_cache_invalidated_total"))).toBe(false);
  });

  test("sem o consentimento: nenhuma ligação, e o voto não marca nada (I-1)", async () => {
    const telemetry = new InMemoryTelemetry();
    const instance = boot({ LLM_PROVIDER_CHAIN: "groq" }, { telemetry, llm: llmOptions() });
    const token = await user(USERS[0], false);
    await analyzed(instance, token, false);
    await vi.waitFor(() => expect(telemetry.seriesKeys()).toContain('analysis_record_total[["outcome","sem_consentimento"]]'));
    expect([...upstash.store.values.keys()].some((stored) => stored.startsWith("fb:"))).toBe(false);
  });
});

// Sessão 44 (emenda ao ADR-010): o 429 da classe `conta` não chega ao serviço (o `account_total` não o vê), mas conta
// pela classe no resumo; nenhum id, rota crua ou `retryAfter` no rótulo.
describe("o limitado por classe no resumo (emenda da sessão 44 ao ADR-010)", () => {
  test("três gravações da opção passam e contam no account_total; a 4ª é 429 e conta só no rate_limited_total{limit=conta}", async () => {
    const token = await ownerToken();
    const telemetry = new InMemoryTelemetry();
    const instance = boot({}, { telemetry });
    const put = async () =>
      instance.app.inject({
        method: "PUT",
        url: "/v1/account/analysis-history",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        payload: JSON.stringify({ enabled: false }),
      });
    for (let i = 0; i < 3; i += 1) expect((await put()).statusCode).toBe(204);
    expect((await put()).statusCode).toBe(429);
    const summary = telemetry.counterSummary();
    expect(summary["account_total{operation=historico_desligar,result=ok}"]).toBe(3);
    expect(summary["rate_limited_total{limit=conta}"]).toBe(1);
    expect(Object.keys(summary).filter((key) => key.startsWith("rate_limited_total"))).toEqual(["rate_limited_total{limit=conta}"]);
    expect(JSON.stringify(summary)).not.toContain(OWNER);
  });
});

describe("com adapters de LLM (o F1-LLM-02 os entrega)", () => {
  const llm = (steps = [{ kind: "ok", raw: CLEAN_RAW } as const], model = GROQ_MODEL) => ({
    extractors: [new ScriptedExtractor("groq", systemClock, steps, model)],
    promptVersion: "p1",
  });

  test("análise aprofundada passa pelo router real e reserva cota no QuotaLedger do Redis", async () => {
    const token = await storeOwnerCriteria();
    const options = llm();
    const instance = boot({ LLM_PROVIDER_CHAIN: "groq" }, { llm: options });
    const res = await analyze(instance, { authorization: `Bearer ${token}` }, "aprofundada");
    expect(res.statusCode).toBe(200);
    const [result] = events(res.body).filter((event) => event.type === "result");
    expect(result?.type === "result" && result.report.decisionPath).toBe("extracao_llm");
    expect(options.extractors[0]?.calls).toHaveLength(1);
    // O ledger (chaves de provedor) e o cache (jobfacts) usaram o mesmo Upstash.
    const sent = JSON.stringify(upstash.requests.map((request) => request.commands));
    expect(sent).toContain("groq");
    expect(sent).toContain("jobfacts:");
    // O modelo do adapter vale para o cache: a gravação (SET NX, sem bloquear a resposta) acontece logo depois.
    const written = (): boolean =>
      upstash.requests.some((request) => JSON.stringify(request.commands).startsWith('[["SET","jobfacts:'));
    for (let tries = 0; tries < 50 && !written(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(written()).toBe(true);
  });

  test.each<[string, Record<string, string | undefined>, ReturnType<typeof llm>, new (...args: never[]) => Error]>([
    ["cadeia com provedor sem adapter", { LLM_PROVIDER_CHAIN: "groq,cloudflare_workers_ai" }, llm(), RouterConfigError],
    ["cadeia com o Ollama (só dev)", { LLM_PROVIDER_CHAIN: "ollama" }, llm(), ProviderChainConfigError],
    ["sem LLM_PROVIDER_CHAIN", { LLM_PROVIDER_CHAIN: undefined }, llm(), ProviderChainConfigError],
    ["versão de prompt fora do padrão", { LLM_PROVIDER_CHAIN: "groq" }, { ...llm(), promptVersion: "P 1" }, CacheConfigError],
  ])("%s: o boot falha", (_name, over, options, kind) => {
    expect(() => composeApp(environment(over), { logger: false, llm: options })).toThrow(kind);
  });
});

describe("composição de produção: a cadeia de LLM do ambiente (Trilha L1; ADR-022 D8, ADR-020 D8)", () => {
  const GROQ_KEY = `gsk_CANARIO_GROQ_${"a".repeat(24)}`;
  const CF_ACCOUNT = "0123456789abcdef0123456789abcdef";
  const CF_TOKEN = `CANARIO_CF_${"b".repeat(40)}`;
  const BAD_KEY = `CANARIO_${"c".repeat(30)}`;
  const SECRETS = [GROQ_KEY, CF_TOKEN, BAD_KEY, SALARY_KEY, PEPPER, UPSTASH_TOKEN];
  const llmEnv = (over: Record<string, string | undefined> = {}): Record<string, string | undefined> => ({
    LLM_PROVIDER_CHAIN: "groq,cloudflare_workers_ai",
    GROQ_API_KEY: GROQ_KEY,
    CLOUDFLARE_ACCOUNT_ID: CF_ACCOUNT,
    CLOUDFLARE_API_TOKEN: CF_TOKEN,
    CLOUDFLARE_WORKERS_AI_MODEL: "",
    ...over,
  });
  const caught = (run: () => unknown): Error => {
    try {
      run();
    } catch (error) {
      return error as Error;
    }
    throw new Error("esperava falha no boot");
  };

  test("a cadeia completa: Groq e Workers AI na ordem da LLM_PROVIDER_CHAIN, com o prompt do código (p3)", () => {
    const llm = productionLlmComposition(llmEnv());
    expect(llm.extractors.map(({ provider, model }) => [provider, model])).toEqual([
      ["groq", GROQ_ADAPTER_MODEL],
      ["cloudflare_workers_ai", WORKERS_AI_DEFAULT_MODEL],
    ]);
    expect(llm.promptVersion).toBe(EXTRACTION_PROMPT_VERSION);
    expect(EXTRACTION_PROMPT_VERSION).toBe("p3");
    // Nenhuma credencial aparece no objeto montado (só no closure de cada adapter).
    for (const secret of [GROQ_KEY, CF_TOKEN]) expect(JSON.stringify(llm)).not.toContain(secret);
  });

  test("a ordem segue a cadeia, e a credencial de provedor fora dela não é exigida", () => {
    const inverted = productionLlmComposition(llmEnv({ LLM_PROVIDER_CHAIN: " cloudflare_workers_ai , groq " }));
    expect(inverted.extractors.map(({ provider }) => provider)).toEqual(["cloudflare_workers_ai", "groq"]);
    const groqOnly = productionLlmComposition(llmEnv({ LLM_PROVIDER_CHAIN: "groq", CLOUDFLARE_API_TOKEN: undefined }));
    expect(groqOnly.extractors.map(({ provider }) => provider)).toEqual(["groq"]);
    const workersOnly = productionLlmComposition(llmEnv({ LLM_PROVIDER_CHAIN: "cloudflare_workers_ai", GROQ_API_KEY: undefined }));
    expect(workersOnly.extractors.map(({ provider }) => provider)).toEqual(["cloudflare_workers_ai"]);
  });

  test("CLOUDFLARE_WORKERS_AI_MODEL: ausente ou vazia dá o modelo medido no S-1; outra forma válida vale", () => {
    const model = (value: string | undefined): string | undefined =>
      productionLlmComposition(llmEnv({ CLOUDFLARE_WORKERS_AI_MODEL: value })).extractors[1]?.model;
    expect(model(undefined)).toBe(WORKERS_AI_DEFAULT_MODEL);
    expect(model("")).toBe(WORKERS_AI_DEFAULT_MODEL);
    expect(model("@cf/meta/llama-3.1-8b-instruct")).toBe("@cf/meta/llama-3.1-8b-instruct");
  });

  test.each<[string, Record<string, string | undefined>, new (...args: never[]) => Error, string | null]>([
    ["sem LLM_PROVIDER_CHAIN", { LLM_PROVIDER_CHAIN: undefined }, ProviderChainConfigError, null],
    ["cadeia vazia", { LLM_PROVIDER_CHAIN: "" }, ProviderChainConfigError, null],
    ["cadeia com o Ollama (só dev)", { LLM_PROVIDER_CHAIN: "groq,ollama" }, ProviderChainConfigError, null],
    ["cadeia com o Gemini (HITL-012)", { LLM_PROVIDER_CHAIN: "google_ai_studio" }, ProviderChainConfigError, null],
    ["cadeia com provedor repetido", { LLM_PROVIDER_CHAIN: "groq,groq" }, ProviderChainConfigError, null],
    ["sem GROQ_API_KEY", { GROQ_API_KEY: undefined }, GroqConfigError, "GROQ_API_KEY"],
    ["GROQ_API_KEY vazia", { GROQ_API_KEY: "" }, GroqConfigError, "GROQ_API_KEY"],
    ["GROQ_API_KEY fora da forma (sem gsk_)", { GROQ_API_KEY: BAD_KEY }, GroqConfigError, "GROQ_API_KEY"],
    ["sem CLOUDFLARE_ACCOUNT_ID", { CLOUDFLARE_ACCOUNT_ID: undefined }, WorkersAiConfigError, "CLOUDFLARE_ACCOUNT_ID"],
    ["sem CLOUDFLARE_API_TOKEN", { CLOUDFLARE_API_TOKEN: undefined }, WorkersAiConfigError, "CLOUDFLARE_API_TOKEN"],
    ["modelo da Workers AI fora da forma", { CLOUDFLARE_WORKERS_AI_MODEL: "@cf/../x" }, WorkersAiConfigError, "CLOUDFLARE_WORKERS_AI_MODEL"],
  ])("%s: o boot de produção falha fechado, sem repetir segredo", (_name, over, kind, variable) => {
    const error = caught(() => composeProductionApp(environment(llmEnv(over)), { logger: false }));
    expect(error).toBeInstanceOf(kind);
    if (variable !== null) expect((error as GroqConfigError | WorkersAiConfigError).variable).toBe(variable);
    // A cadeia é recusada pela validação dela, não só pelo segundo cadeado (createProductionExtractor).
    else expect(error.message).toContain("LLM_PROVIDER_CHAIN");
    for (const secret of SECRETS) expect(String(error.message)).not.toContain(secret);
  });

  test("o boot de produção exige a cadeia: o mesmo ambiente sem as variáveis de LLM não sobe", () => {
    // O composeApp sem a opção subiria só determinístico; o composeProductionApp, não.
    expect(() => composeProductionApp(environment(), { logger: false })).toThrow(ProviderChainConfigError);
  });

  test.each(["ollama", "google_ai_studio"] as const)("%s não tem adapter de produção (segundo cadeado depois da cadeia)", (provider) => {
    expect(() => createProductionExtractor(provider, llmEnv())).toThrow(ProviderChainConfigError);
  });

  test("o main.ts sobe pela composição de produção, sem ganchos de teste (T28)", () => {
    const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
    expect(main).toContain("composeProductionApp(process.env);");
    expect(main).not.toContain("composeApp(");
    expect(main).not.toContain("baseUrl");
  });

  describe("de ponta a ponta, com o Groq e a Workers AI simulados em socket real", () => {
    const servers = async () => {
      const groq = await startFakeGroq();
      const workers = await startFakeWorkersAi();
      const hooks: ProductionLlmTestHooks = { baseUrls: { groq: groq.url, cloudflare_workers_ai: workers.url } };
      return { groq, workers, hooks, close: () => Promise.all([groq.close(), workers.close()]) };
    };
    const bootProduction = (hooks: ProductionLlmTestHooks): ComposedApp => {
      composed = composeProductionApp(environment(llmEnv()), { logger: false }, hooks);
      return composed;
    };
    const reportOf = (raw: string) => {
      const [result] = events(raw).filter((event) => event.type === "result");
      if (result?.type !== "result") throw new Error("sem evento result");
      return result.report;
    };
    const redisCommands = (): string => JSON.stringify(upstash.requests.map((request) => request.commands));

    test("Groq responde: a análise sai da extração do Groq, a chave só no Authorization, e a Workers AI não é chamada", async () => {
      const fake = await servers();
      try {
        fake.groq.mode = { kind: "responde", body: completion(CLEAN_RAW) };
        const token = await storeOwnerCriteria();
        const res = await analyze(bootProduction(fake.hooks), { authorization: `Bearer ${token}` }, "aprofundada");
        expect(res.statusCode).toBe(200);
        expect(reportOf(res.body).decisionPath).toBe("extracao_llm");
        expect(fake.groq.requests).toHaveLength(1);
        expect(fake.groq.requests[0]?.headers.authorization).toBe(`Bearer ${GROQ_KEY}`);
        expect(JSON.parse(fake.groq.requests[0]?.body ?? "{}")).toMatchObject({ model: GROQ_ADAPTER_MODEL });
        expect(fake.workers.requests).toHaveLength(0);
        // O ledger reservou no Groq; nenhuma credencial de LLM foi ao Redis.
        expect(redisCommands()).toContain("groq");
        for (const secret of [GROQ_KEY, CF_TOKEN]) expect(redisCommands()).not.toContain(secret);
      } finally {
        await fake.close();
      }
    });

    test("Groq em 429: troca imediata para a Workers AI, que responde (fallback da cadeia)", async () => {
      const fake = await servers();
      try {
        fake.groq.mode = { kind: "responde", status: 429, body: "{}", headers: { "retry-after": "30" } };
        fake.workers.mode = { kind: "responde", body: envelope(CLEAN_RAW) };
        const token = await storeOwnerCriteria();
        const res = await analyze(bootProduction(fake.hooks), { authorization: `Bearer ${token}` }, "aprofundada");
        expect(res.statusCode).toBe(200);
        expect(reportOf(res.body).decisionPath).toBe("extracao_llm");
        expect(fake.groq.requests).toHaveLength(1);
        expect(fake.workers.requests).toHaveLength(1);
        expect(fake.workers.requests[0]?.headers.authorization).toBe(`Bearer ${CF_TOKEN}`);
        // O 429 grava o bloqueio compartilhado do Groq (ADR-022 D7.3), sem esperar a resposta.
        for (let tries = 0; tries < 50 && !redisCommands().includes("llm:block:groq"); tries += 1) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(redisCommands()).toContain("llm:block:groq");
      } finally {
        await fake.close();
      }
    });

    test("os dois provedores recusam: a análise cai no determinístico (ADR-001 C5), sem erro para o usuário", async () => {
      const fake = await servers();
      try {
        fake.groq.mode = { kind: "responde", status: 400, body: "{}" };
        fake.workers.mode = { kind: "responde", status: 400, body: "{}" };
        const token = await storeOwnerCriteria();
        const res = await analyze(bootProduction(fake.hooks), { authorization: `Bearer ${token}` }, "aprofundada");
        expect(res.statusCode).toBe(200);
        expect(reportOf(res.body).decisionPath).toBe("fallback_deterministico");
        expect(fake.groq.requests).toHaveLength(1);
        expect(fake.workers.requests).toHaveLength(1);
      } finally {
        await fake.close();
      }
    });
  });
});

describe("BFF de autenticação no boot (F1-API-07 07g; ADR-004 D4 a D8)", () => {
  const EXTENSION = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
  const CODE = "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";
  const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const SID = "0b1c2d3e-4f50-4a6b-9c7d-8e9fa0b1c2d3";
  let gotrue: FakeGotrue;
  /** Access tokens assinados que o GoTrue simulado vai emitir, em ordem; vazio, um com as claims padrão. */
  const tokenQueue: string[] = [];
  let defaultToken = "";

  beforeEach(async () => {
    tokenQueue.length = 0;
    gotrue = await startFakeGotrue(PUBLISHABLE, {
      accessToken: () => tokenQueue.shift() ?? defaultToken,
      jwks: () => ({ keys: [key.jwk] }),
    });
    defaultToken = await signToken(key, supabaseClaims(`${gotrue.url.origin}/auth/v1`));
  });
  afterEach(async () => {
    await gotrue.close();
  });

  function bootAuth(over: Record<string, string | undefined> = {}, lines?: string[], telemetry?: InMemoryTelemetry): ComposedApp {
    const origin = gotrue.url.origin;
    return boot(
      {
        SUPABASE_URL: origin,
        SUPABASE_JWKS_URL: `${origin}/auth/v1/.well-known/jwks.json`,
        CORS_ALLOWED_ORIGINS: EXTENSION,
        ...over,
      },
      {
        ...(lines === undefined ? {} : { logger: { level: "info", stream: { write: (line) => void lines.push(line) } } }),
        ...(telemetry === undefined ? {} : { telemetry }),
      },
    );
  }

  const post = (instance: ComposedApp, route: "exchange" | "refresh" | "logout", payload: unknown, headers: Record<string, string> = {}) =>
    instance.app.inject({
      method: "POST",
      url: `/v1/auth/${route}`,
      headers: { "content-type": "application/json", origin: EXTENSION, ...headers },
      payload: JSON.stringify(payload),
    });
  const exchangeBody = (code = CODE) => ({ schemaVersion: 1, authCode: code, codeVerifier: VERIFIER });
  const tokenCalls = () => gotrue.requests.filter((request) => request.url.startsWith("/auth/v1/token"));
  /** O anel do boot (o mesmo do `environment()`), para forjar envelopes genuínos com idades escolhidas. */
  const bootSealer = () => createAeadRefreshSealer(parseRefreshKeyring(`r1k1:${REFRESH_KEY}`, "r1k1"));
  function sealedEnvelope(sst: number, iat: number): string {
    const sealed = bootSealer().seal({ rt: "rt-de-teste", sid: SID, sst, iat }, EXTENSION);
    if (!sealed.ok) throw new Error("envelope de teste fora da política");
    return sealed.envelope;
  }

  test("troca → renovação → logout pelas peças reais; o Redis só é tocado no logout, depois do JWT", async () => {
    const instance = bootAuth();
    gotrue.addFlow(CODE, VERIFIER);
    const exchanged = await post(instance, "exchange", exchangeBody());
    expect(exchanged.statusCode).toBe(200);
    expect(exchanged.headers["cache-control"]).toBe("no-store");
    const session = AuthSessionResponseSchema.parse(exchanged.json());
    expect(Object.keys(exchanged.json() as object).sort()).toEqual(["accessToken", "expiresIn", "refreshToken", "schemaVersion"]);
    // SR-22: os canários da resposta do GoTrue não saem.
    for (const canary of [GOTRUE_CANARIES.providerToken, GOTRUE_CANARIES.providerRefreshToken, GOTRUE_CANARIES.userId]) {
      expect(exchanged.body).not.toContain(canary);
    }

    const refreshed = await post(instance, "refresh", { schemaVersion: 1, refreshToken: session.refreshToken });
    expect(refreshed.statusCode).toBe(200);
    const renewed = AuthSessionResponseSchema.parse(refreshed.json());
    expect(renewed.refreshToken).not.toBe(session.refreshToken);
    expect(tokenCalls().map((request) => request.url)).toEqual([
      "/auth/v1/token?grant_type=pkce",
      "/auth/v1/token?grant_type=refresh_token",
    ]);
    // 0 comandos no Redis simulado antes do JWT: as duas públicas não tocam o Redis.
    expect(upstash.requests).toHaveLength(0);

    const ended = await post(instance, "logout", { schemaVersion: 1 }, { authorization: `Bearer ${renewed.accessToken}` });
    expect(ended.statusCode).toBe(204);
    expect(ended.headers["cache-control"]).toBe("no-store");
    expect(gotrue.requests.at(-1)?.url).toBe("/auth/v1/logout?scope=global");
    expect(gotrue.requests.at(-1)?.headers.authorization).toBe(`Bearer ${renewed.accessToken}`);
    // O logout é protegido: o rate limit da classe padrao conta no Redis depois do JWT.
    expect(upstash.requests.length).toBeGreaterThan(0);
  });

  test("07i: as 3 rotas contam na telemetria do processo, só com a operação e o resultado", async () => {
    const telemetry = new InMemoryTelemetry();
    const instance = bootAuth({}, undefined, telemetry);
    gotrue.addFlow(CODE, VERIFIER);
    const session = AuthSessionResponseSchema.parse((await post(instance, "exchange", exchangeBody())).json());
    // O código já foi usado: o GoTrue recusa, e a troca conta como recusada.
    expect((await post(instance, "exchange", exchangeBody())).statusCode).toBe(401);
    const renewed = AuthSessionResponseSchema.parse((await post(instance, "refresh", { schemaVersion: 1, refreshToken: session.refreshToken })).json());
    const forged = `r1.r1k1.${"A".repeat(16)}.${"B".repeat(40)}.${"C".repeat(22)}`;
    expect((await post(instance, "refresh", { schemaVersion: 1, refreshToken: forged })).statusCode).toBe(401);
    expect((await post(instance, "logout", { schemaVersion: 1 }, { authorization: `Bearer ${renewed.accessToken}` })).statusCode).toBe(204);
    gotrue.mode = { kind: "responde", status: 500, body: "{}" };
    expect((await post(instance, "logout", { schemaVersion: 1 }, { authorization: `Bearer ${renewed.accessToken}` })).statusCode).toBe(503);

    expect(telemetry.counter("auth_troca_total", { resultado: "ok" })).toBe(1);
    expect(telemetry.counter("auth_troca_total", { resultado: "recusado" })).toBe(1);
    expect(telemetry.counter("auth_renovacao_total", { resultado: "ok" })).toBe(1);
    expect(telemetry.counter("auth_renovacao_total", { resultado: "recusado" })).toBe(1);
    expect(telemetry.counter("auth_logout_total", { resultado: "ok" })).toBe(1);
    expect(telemetry.counter("auth_logout_total", { resultado: "indisponivel" })).toBe(1);
    expect(telemetry.droppedEvents).toBe(0);
    const series = telemetry.seriesKeys();
    expect(series).toHaveLength(6);
    for (const key of series) {
      expect(key.startsWith("auth_")).toBe(true);
      for (const secret of [CODE, VERIFIER, session.accessToken, session.refreshToken, renewed.refreshToken, GOTRUE_CANARIES.userId, EXTENSION, SID]) {
        expect(key).not.toContain(secret);
      }
    }
  });

  test("07j: o boot usa o teto de rajada: a 16ª chamada seguida ao /token leva 503 com Retry-After, sem chegar ao GoTrue", async () => {
    const instance = bootAuth();
    // Envelope genuíno que o GoTrue não conhece: cada renovação vai ao /token e volta 401.
    const refreshToken = sealedEnvelope(nowSeconds() - 60, nowSeconds() - 60);
    for (let i = 0; i < 15; i += 1) expect((await post(instance, "refresh", { schemaVersion: 1, refreshToken })).statusCode).toBe(401);
    const denied = await post(instance, "refresh", { schemaVersion: 1, refreshToken });
    expect(denied.statusCode).toBe(503);
    const retryAfter = ApiErrorSchema.parse(denied.json()).retryAfterSeconds;
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(4);
    expect(denied.headers["retry-after"]).toBe(String(retryAfter));
    expect(tokenCalls()).toHaveLength(15);
  });

  test("0 comandos no Redis com códigos falsos, envelopes forjados e o 429 do limitador local", async () => {
    const instance = bootAuth();
    for (let i = 0; i < 10; i += 1) expect((await post(instance, "exchange", exchangeBody())).statusCode).toBe(401);
    expect((await post(instance, "exchange", exchangeBody())).statusCode).toBe(429);
    const forged = `r1.r1k1.${"A".repeat(16)}.${"B".repeat(40)}.${"C".repeat(22)}`;
    for (let i = 0; i < 5; i += 1) {
      expect((await post(instance, "refresh", { schemaVersion: 1, refreshToken: forged })).statusCode).toBe(401);
    }
    expect(upstash.requests).toHaveLength(0);
    // Os forjados não chegaram ao GoTrue: só as 10 trocas recusadas.
    expect(tokenCalls()).toHaveLength(10);
  });

  test("as idades do ambiente chegam à renovação: inatividade e idade máxima dão 401 sem rede", async () => {
    const instance = bootAuth({ AUTH_SESSION_MAX_AGE_SECONDS: "3600", AUTH_SESSION_IDLE_SECONDS: "900" });
    const now = nowSeconds();
    for (const refreshToken of [sealedEnvelope(now - 1_000, now - 905), sealedEnvelope(now - 3_605, now - 60)]) {
      const res = await post(instance, "refresh", { schemaVersion: 1, refreshToken });
      expect(res.statusCode).toBe(401);
      expect(ApiErrorSchema.parse(res.json()).code).toBe("NAO_AUTENTICADO");
    }
    expect(gotrue.requests).toHaveLength(0);
    // Dentro das idades, o envelope genuíno chega ao GoTrue (que não conhece o refresh: 401 depois de 1 chamada).
    expect((await post(instance, "refresh", { schemaVersion: 1, refreshToken: sealedEnvelope(now - 1_000, now - 60) })).statusCode).toBe(401);
    expect(tokenCalls()).toHaveLength(1);
  });

  test("um só GotrueEgress por processo: 3 trocas e 1 renovação em voo enchem o bulkhead das duas rotas (503, retryAfterSeconds 5)", async () => {
    const instance = bootAuth();
    const refreshToken = sealedEnvelope(nowSeconds() - 60, nowSeconds() - 60);
    gotrue.mode = { kind: "lento", delayMs: 1_500 };
    const codes = ["a1b2c3d4-0001-4000-8000-000000000001", "a1b2c3d4-0002-4000-8000-000000000002", "a1b2c3d4-0003-4000-8000-000000000003", "a1b2c3d4-0004-4000-8000-000000000004"];
    for (const code of codes) gotrue.addFlow(code, VERIFIER);
    const waitTokenCalls = async (n: number): Promise<void> => {
      const deadline = Date.now() + HAPPY_PATH_TIMEOUT_MS;
      while (tokenCalls().length < n && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(tokenCalls()).toHaveLength(n);
    };
    const expectBusy = (res: Awaited<ReturnType<typeof post>>): void => {
      expect(res.statusCode).toBe(503);
      expect(ApiErrorSchema.parse(res.json()).retryAfterSeconds).toBe(5);
      expect(res.headers["retry-after"]).toBe("5");
    };
    const trocas = codes.slice(0, 3).map((code) => post(instance, "exchange", exchangeBody(code)));
    await waitTokenCalls(3);
    // A 4ª troca para no teto dela (A-03), e a vaga que sobra é da renovação.
    expectBusy(await post(instance, "exchange", exchangeBody(codes[3] ?? "")));
    const renovacao = post(instance, "refresh", { schemaVersion: 1, refreshToken });
    await waitTokenCalls(4);
    // A rota da renovação vê as trocas da outra rota: o bulkhead é um só.
    expectBusy(await post(instance, "refresh", { schemaVersion: 1, refreshToken }));
    expect(tokenCalls()).toHaveLength(4);
    await Promise.all([...trocas, renovacao]);
  });

  test("com TRUST_PROXY e API_BEHIND_PROXY=true, dois X-Forwarded-For do proxy caem em baldes distintos", async () => {
    const instance = bootAuth({ TRUST_PROXY: "127.0.0.1", API_BEHIND_PROXY: "true" });
    // Corpo fora do contrato: o limitador conta antes do Zod, e nada chega ao GoTrue nem ao orçamento de saída.
    for (const client of ["198.51.100.1", "198.51.100.2"]) {
      for (let i = 0; i < 10; i += 1) {
        expect((await post(instance, "exchange", { schemaVersion: 1 }, { "x-forwarded-for": client })).statusCode).toBe(400);
      }
      expect((await post(instance, "exchange", { schemaVersion: 1 }, { "x-forwarded-for": client })).statusCode).toBe(429);
    }
    expect(gotrue.requests).toHaveLength(0);
  });

  test("API_BEHIND_PROXY e API_CLIENT_IP_SOURCE vazios com NODE_ENV=test sobem (a pilha de teste não exige as variáveis)", async () => {
    const instance = bootAuth({ API_BEHIND_PROXY: undefined, API_CLIENT_IP_SOURCE: undefined, NODE_ENV: "test" });
    expect((await instance.app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
  });

  test("SR-12 com as peças reais: nada de código, verifier, tokens, envelope, canários do GoTrue ou IP nos caminhos 200, 401, 429 e 503", async () => {
    const lines: string[] = [];
    const instance = bootAuth({}, lines);
    gotrue.addFlow(CODE, VERIFIER);
    const ok = AuthSessionResponseSchema.parse((await post(instance, "exchange", exchangeBody())).json());
    const refreshed = AuthSessionResponseSchema.parse(
      (await post(instance, "refresh", { schemaVersion: 1, refreshToken: ok.refreshToken })).json(),
    );
    // 401: o refresh antigo já rotacionou, e o GoTrue o recusa.
    expect((await post(instance, "refresh", { schemaVersion: 1, refreshToken: ok.refreshToken })).statusCode).toBe(401);
    // 503: o GoTrue responde 500 (não recebeu).
    gotrue.mode = { kind: "responde", status: 500, body: "{}" };
    expect((await post(instance, "exchange", exchangeBody("ffffffff-0000-4000-8000-000000000000"))).statusCode).toBe(503);
    gotrue.mode = { kind: "normal" };
    // 429: o limitador local da troca (já foram 2 trocas no minuto).
    let limited = 0;
    for (let i = 0; i < 9; i += 1) limited += (await post(instance, "exchange", exchangeBody())).statusCode === 429 ? 1 : 0;
    expect(limited).toBeGreaterThan(0);
    const messages = lines.map((line) => String((JSON.parse(line) as Record<string, unknown>)["msg"]));
    expect(messages).toEqual(expect.arrayContaining(["auth_renovacao_recusada", "auth_provedor_indisponivel", "auth_limite_local"]));
    const secrets = [
      CODE,
      VERIFIER,
      ok.accessToken,
      ok.refreshToken,
      refreshed.accessToken,
      refreshed.refreshToken,
      ...gotrue.activeRefreshTokens,
      GOTRUE_CANARIES.email,
      GOTRUE_CANARIES.providerToken,
      GOTRUE_CANARIES.providerRefreshToken,
      GOTRUE_CANARIES.userId,
      "127.0.0.1",
      EXTENSION,
      REFRESH_KEY,
    ];
    for (const line of lines) for (const secret of secrets) expect(line).not.toContain(secret);
  });
});
