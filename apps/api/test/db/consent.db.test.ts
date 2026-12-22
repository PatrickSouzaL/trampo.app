// F1-API-06 fatia 6a contra o Supabase local do runner (ADR-031 §7.2 D6.1 a D6.3; condições 16 a 19; T55). Roda só
// no job db do CI, pelo `pnpm --filter @trampo/api test:db`. A migration entra pelo próprio `supabase start`. Prova,
// pelo PostgREST e pelo Postgres reais: sem a opção ligada nenhuma análise é gravada (nem direto, nem como
// `postgres`); a opção só muda pelas duas funções do próprio usuário; desligar apaga as análises e o feedback antes
// de responder; repetir é seguro; o gatilho recusa antes de tomar o advisory lock, confere de novo depois dele, e o
// desligar espera as gravações em voo. A condição 22 (o cascade da exclusão da conta) fica no `account.db.test.ts`.
// Os testes de cada describe dependem da ordem (o arquivo roda em série).
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";

import { ACCOUNT_POSTGREST_CLIENT } from "../../src/composition/compose-app.js";
import { createSupabaseAccountStore } from "../../src/infrastructure/persistence/supabase-account-store.js";
import { createSupabaseAnalysisLog } from "../../src/infrastructure/persistence/supabase-analysis-log.js";
import { createPostgrestUserClient } from "../../src/infrastructure/supabase/postgrest-user-client.js";

import { sqlStateAsRoleSql } from "./support/catalog-sql.js";
import {
  ADVISORY_WAITERS_SQL,
  AGE_SETTINGS_SQL,
  ANALYSES_LOCK_TAKEN_SQL,
  CONSENT_ACL_SQL,
  CONSENT_DEFINITIONS_SQL,
  CONSENT_FUNCTIONS,
  CONSENT_FUNCTIONS_SQL,
  EXPECTED_CONSENT_ACL,
  EXPECTED_CONSENT_FUNCTIONS,
  EXPECTED_SETTINGS_TABLE,
  HISTORY_ROWS_SQL,
  HOLD_ANALYSES_LOCK_SQL,
  SET_CONSENT_SQL,
  SETTINGS_ROW_SQL,
  SETTINGS_TABLE_SQL,
  SETTINGS_TRIGGERS_SQL,
} from "./support/consent-sql.js";
import { parseLocalStackEnv, type LocalStack } from "./support/local-stack-env.js";
import {
  PostgrestErrorSchema,
  enableAnalysisHistory,
  psqlInBackground,
  psqlJson,
  rest,
  signUp,
  upsert,
  type RestResponse,
  type StackUser,
} from "./support/local-stack.js";
import { NO_IDENTITY } from "../support/identity-fixtures.js";

const stack: LocalStack = parseLocalStackEnv(process.env);
const LOCK_SECONDS = 4;

const analysisRow = (owner: StackUser): Record<string, unknown> => ({
  id: randomUUID(),
  user_id: owner.userId,
  decision_path: "cache_jobfacts",
  verdict: "recomendado",
  score: 70,
});
const insertAnalysis = (author: StackUser, row: Record<string, unknown> = analysisRow(author)): Promise<RestResponse> =>
  rest(stack, "POST", "analyses", author, row);
const disable = (user: StackUser | null): Promise<RestResponse> => rest(stack, "POST", "rpc/disable_analysis_history", user, {});
const historyOf = (user: StackUser): unknown => psqlJson(stack, HISTORY_ROWS_SQL, { uid: user.userId });
const settingsOf = (user: StackUser): unknown => psqlJson(stack, SETTINGS_ROW_SQL, { uid: user.userId });
const SettingsRowSchema = z.object({ analysis_history: z.boolean(), recente: z.boolean(), updated_at: z.string() });

function expectPgError(response: RestResponse, status: number, code: string): void {
  expect(response.status).toBe(status);
  expect(PostgrestErrorSchema.parse(response.body).code).toBe(code);
}

function expectNoConsent(response: RestResponse): void {
  expectPgError(response, 412, "PT412");
  expect(PostgrestErrorSchema.parse(response.body).message).toBe("analises_sem_consentimento");
}

/** Segura o lock de gravação do usuário numa sessão própria e só volta quando ele já está tomado. */
async function holdLock(user: StackUser): Promise<{ readonly released: Promise<number | null> }> {
  const released = psqlInBackground(stack, HOLD_ANALYSES_LOCK_SQL, { uid: user.userId, segundos: String(LOCK_SECONDS) });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (z.object({ tomado: z.boolean() }).parse(psqlJson(stack, ANALYSES_LOCK_TAKEN_SQL, { uid: user.userId })).tomado) return { released };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("o lock de teste não foi tomado em 5 s");
}

/** Espera até haver um pedido parado num advisory lock (o insert ou o desligar presos no lock de teste). */
async function waitForWaiter(): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (z.object({ esperando: z.number() }).parse(psqlJson(stack, ADVISORY_WAITERS_SQL)).esperando > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("nenhum pedido esperou o lock em 5 s");
}

describe("catálogo: a tabela, as funções, a ACL e os gatilhos (D6.1 e D6.2; condição 18)", () => {
  test("user_settings: as três colunas, desligada por padrão, RLS ligada e forçada, e o cascade do auth.users", () => {
    expect(psqlJson(stack, SETTINGS_TABLE_SQL)).toEqual(EXPECTED_SETTINGS_TABLE);
  });

  test("as duas funções: definer, volatile, search_path vazio, dono postgres, sem parâmetro, devolvendo texto", () => {
    expect(CONSENT_FUNCTIONS).toEqual(["disable_analysis_history", "enable_analysis_history"]);
    expect(psqlJson(stack, CONSENT_FUNCTIONS_SQL)).toEqual(EXPECTED_CONSENT_FUNCTIONS);
  });

  test("só authenticated executa as duas; anon e service_role recebem 42501", () => {
    expect(psqlJson(stack, CONSENT_ACL_SQL)).toEqual(EXPECTED_CONSENT_ACL);
    for (const name of CONSENT_FUNCTIONS) {
      for (const papel of ["anon", "service_role"]) {
        expect(psqlJson(stack, sqlStateAsRoleSql(`select public.${name}();`), { papel })).toEqual({ sqlstate: "42501", papel });
      }
    }
  });

  test("authenticated sem usuário no JWT: 28000 nas duas, sem linha nova", () => {
    for (const name of CONSENT_FUNCTIONS) {
      expect(psqlJson(stack, sqlStateAsRoleSql(`select public.${name}();`), { papel: "authenticated" })).toEqual({
        sqlstate: "28000",
        papel: "authenticated",
      });
    }
  });

  test("o relógio da opção é do banco: um gatilho BEFORE por linha no insert e no update", () => {
    expect(psqlJson(stack, SETTINGS_TRIGGERS_SQL)).toEqual([
      { name: "user_settings_touch", event: "INSERT", timing: "BEFORE", orientation: "ROW" },
      { name: "user_settings_touch", event: "UPDATE", timing: "BEFORE", orientation: "ROW" },
    ]);
  });

  test("a conferência da opção vem antes do relógio, do lock e do teto, e de novo depois do lock; o desligar toma o mesmo lock", () => {
    const definitions = z.object({ enable: z.string(), disable: z.string(), insert: z.string() }).parse(psqlJson(stack, CONSENT_DEFINITIONS_SQL));
    const at = (needle: string): number => definitions.insert.indexOf(needle);
    const checks = [...definitions.insert.matchAll(/s\.analysis_history/g)].map((match) => match.index);
    expect(checks).toHaveLength(2);
    expect(checks[0]).toBeLessThan(at("new.created_at := now()"));
    expect(at("new.created_at := now()")).toBeLessThan(at("pg_advisory_xact_lock"));
    expect(at("pg_advisory_xact_lock")).toBeLessThan(checks[1] ?? -1);
    expect(checks[1]).toBeLessThan(at("v_count >= v_cap"));
    // O corpo do plpgsql é guardado como foi escrito: a chave do lock é a mesma nos dois lados.
    expect(definitions.disable).toContain("pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('trampo.analyses:' || v_uid::text, 0));");
    expect(definitions.insert).toContain("pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('trampo.analyses:' || new.user_id::text, 0));");
    expect(definitions.disable.indexOf("pg_advisory_xact_lock")).toBeLessThan(definitions.disable.indexOf("delete from public.analyses"));
  });
});

describe("desligado por padrão (condição 16)", () => {
  let owner: StackUser;

  beforeAll(async () => {
    owner = await signUp(stack);
  });

  test("sem linha em user_settings, o insert direto pelo PostgREST dá 412 PT412 e nada grava", async () => {
    expect(settingsOf(owner)).toBeNull();
    expectNoConsent(await insertAnalysis(owner));
    expect(historyOf(owner)).toEqual({ analises: 0, feedback: 0 });
  });

  test("também como postgres (o plantio dos testes): PT412", () => {
    const insert = `insert into public.analyses (id, user_id, decision_path, verdict, score) values (gen_random_uuid(), '${owner.userId}', 'cache_jobfacts', 'neutro', 50);`;
    expect(psqlJson(stack, sqlStateAsRoleSql(insert), { papel: "postgres" })).toEqual({ sqlstate: "PT412", papel: "postgres" });
  });

  test("com a linha em false, a recusa é a mesma", async () => {
    expect(psqlJson(stack, SET_CONSENT_SQL, { uid: owner.userId, ligado: "false" })).toEqual({ analysis_history: false });
    expectNoConsent(await insertAnalysis(owner));
    expect(historyOf(owner)).toEqual({ analises: 0, feedback: 0 });
  });
});

describe("ligar e desligar só pelas funções do próprio usuário (condições 17 e 18)", () => {
  let owner: StackUser;
  let other: StackUser;
  let firstConsent = "";
  let analysisWithFeedback = "";

  beforeAll(async () => {
    owner = await signUp(stack);
    other = await signUp(stack);
    expect(await enableAnalysisHistory(stack, other)).toEqual({ status: 200, body: "ligado" });
    expect((await insertAnalysis(other)).status).toBe(201);
  });

  test("ligar devolve 'ligado', a linha fica true com o relógio do banco, e a análise grava", async () => {
    expect(await enableAnalysisHistory(stack, owner)).toEqual({ status: 200, body: "ligado" });
    const row = SettingsRowSchema.parse(settingsOf(owner));
    expect(row).toMatchObject({ analysis_history: true, recente: true });
    firstConsent = row.updated_at;
    const analysis = analysisRow(owner);
    expect((await insertAnalysis(owner, analysis)).status).toBe(201);
    analysisWithFeedback = String(analysis["id"]);
    const feedback = { analysis_id: analysisWithFeedback, user_id: owner.userId, agreement: "discordo", reason: "outro" };
    expect((await upsert(stack, "analysis_feedback?on_conflict=analysis_id", owner, feedback)).status).toBe(201);
    expect((await insertAnalysis(owner)).status).toBe(201);
    expect(historyOf(owner)).toEqual({ analises: 2, feedback: 1 });
  });

  test("ligar de novo é seguro: 'ligado', uma linha só, e a data do consentimento não muda", async () => {
    expect(await enableAnalysisHistory(stack, owner)).toEqual({ status: 200, body: "ligado" });
    expect(SettingsRowSchema.parse(settingsOf(owner))).toMatchObject({ analysis_history: true, updated_at: firstConsent });
  });

  test("o dono lê a própria opção e só ela; anon não lê", async () => {
    expect(await rest(stack, "GET", "user_settings?select=analysis_history", owner)).toEqual({ status: 200, body: [{ analysis_history: true }] });
    expect(await rest(stack, "GET", `user_settings?select=analysis_history&user_id=eq.${other.userId}`, owner)).toEqual({ status: 200, body: [] });
    expectPgError(await rest(stack, "GET", "user_settings?select=analysis_history", null), 401, "42501");
  });

  test("ninguém grava a opção direto: insert, update e delete com o JWT do dono dão 42501, e a linha não muda", async () => {
    expectPgError(await rest(stack, "POST", "user_settings", other, { user_id: other.userId, analysis_history: false }), 403, "42501");
    expectPgError(await rest(stack, "PATCH", `user_settings?user_id=eq.${owner.userId}`, owner, { analysis_history: false }), 403, "42501");
    expectPgError(await rest(stack, "DELETE", `user_settings?user_id=eq.${owner.userId}`, owner), 403, "42501");
    expect(SettingsRowSchema.parse(settingsOf(owner))).toMatchObject({ analysis_history: true, updated_at: firstConsent });
  });

  test("anon não chama as funções (401 42501), e por GET elas não rodam (405 25006)", async () => {
    expectPgError(await disable(null), 401, "42501");
    expectPgError(await rest(stack, "POST", "rpc/enable_analysis_history", null, {}), 401, "42501");
    expectPgError(await rest(stack, "GET", "rpc/disable_analysis_history", owner), 405, "25006");
    expect(historyOf(owner)).toEqual({ analises: 2, feedback: 1 });
  });

  test.each([
    ["o id de outro usuário", (): unknown => ({ uid: "00000000-0000-4000-8000-000000000000" })],
    ["user_id", (): unknown => ({ user_id: "00000000-0000-4000-8000-000000000000" })],
    ["um argumento posicional", (): unknown => ({ "": "00000000-0000-4000-8000-000000000000" })],
  ])("nenhum parâmetro escolhe o alvo (%s): 404 PGRST202, e nada some", async (_caso, body) => {
    expectPgError(await rest(stack, "POST", "rpc/disable_analysis_history", other, body()), 404, "PGRST202");
    expect(historyOf(owner)).toEqual({ analises: 2, feedback: 1 });
  });

  test("desligar devolve 'desligado' só depois de apagar as análises e o feedback do dono; o outro fica intacto", async () => {
    // A data da opção envelhecida: o desligar a renova (o updated_at é a data da revogação, e é do banco).
    expect(psqlJson(stack, AGE_SETTINGS_SQL, { uid: owner.userId })).toEqual({ recente: false });
    expect(await disable(owner)).toEqual({ status: 200, body: "desligado" });
    expect(historyOf(owner)).toEqual({ analises: 0, feedback: 0 });
    expect(SettingsRowSchema.parse(settingsOf(owner))).toMatchObject({ analysis_history: false, recente: true });
    expect(historyOf(other)).toEqual({ analises: 1, feedback: 0 });
  });

  test("depois de desligar, a gravação direta volta a dar 412", async () => {
    expectNoConsent(await insertAnalysis(owner));
    expect(historyOf(owner)).toEqual({ analises: 0, feedback: 0 });
  });

  test("desligar de novo é seguro: 'desligado', e nada de ninguém muda", async () => {
    expect(await disable(owner)).toEqual({ status: 200, body: "desligado" });
    expect(historyOf(owner)).toEqual({ analises: 0, feedback: 0 });
    expect(historyOf(other)).toEqual({ analises: 1, feedback: 0 });
  });

  test("desligar quem nunca ligou grava a recusa (false) e não apaga nada de ninguém", async () => {
    const stranger = await signUp(stack);
    expect(await disable(stranger)).toEqual({ status: 200, body: "desligado" });
    expect(SettingsRowSchema.parse(settingsOf(stranger))).toMatchObject({ analysis_history: false });
    expect(historyOf(other)).toEqual({ analises: 1, feedback: 0 });
  });

  test("gravar com o user_id de outro dá o mesmo 412, com ou sem a opção dele (a opção alheia não aparece)", async () => {
    expectNoConsent(await insertAnalysis(owner, analysisRow(other)));
    expect(await enableAnalysisHistory(stack, owner)).toEqual({ status: 200, body: "ligado" });
    expectNoConsent(await insertAnalysis(owner, analysisRow(other)));
    expect(historyOf(other)).toEqual({ analises: 1, feedback: 0 });
  });

  afterAll(async () => {
    expect(await disable(other)).toEqual({ status: 200, body: "desligado" });
  });
});

describe("o gatilho e o lock de gravação do dono (condição 19; a corrida com o desligar)", () => {
  test("sem a opção, a recusa sai na hora: o gatilho não espera o lock do dono", async () => {
    const owner = await signUp(stack);
    const { released } = await holdLock(owner);
    const started = Date.now();
    expectNoConsent(await insertAnalysis(owner));
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(await released).toBe(0);
  });

  test("com a opção, a gravação espera o lock (o controle: o gatilho o toma de fato)", async () => {
    const owner = await signUp(stack);
    expect(await enableAnalysisHistory(stack, owner)).toEqual({ status: 200, body: "ligado" });
    const { released } = await holdLock(owner);
    const started = Date.now();
    expect((await insertAnalysis(owner)).status).toBe(201);
    expect(Date.now() - started).toBeGreaterThanOrEqual(2_000);
    expect(await released).toBe(0);
    expect(await disable(owner)).toEqual({ status: 200, body: "desligado" });
  });

  test("a opção desligada enquanto a gravação esperava o lock: 412 depois dele, e nada gravado", async () => {
    const owner = await signUp(stack);
    expect(await enableAnalysisHistory(stack, owner)).toEqual({ status: 200, body: "ligado" });
    const { released } = await holdLock(owner);
    const pending = insertAnalysis(owner);
    await waitForWaiter();
    expect(psqlJson(stack, SET_CONSENT_SQL, { uid: owner.userId, ligado: "false" })).toEqual({ analysis_history: false });
    expectNoConsent(await pending);
    expect(await released).toBe(0);
    expect(historyOf(owner)).toEqual({ analises: 0, feedback: 0 });
  });

  test("o desligar espera o lock: a gravação em voo termina antes, e o delete a leva junto", async () => {
    const owner = await signUp(stack);
    expect(await enableAnalysisHistory(stack, owner)).toEqual({ status: 200, body: "ligado" });
    expect((await insertAnalysis(owner)).status).toBe(201);
    const { released } = await holdLock(owner);
    const started = Date.now();
    expect(await disable(owner)).toEqual({ status: 200, body: "desligado" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(2_000);
    expect(await released).toBe(0);
    expect(historyOf(owner)).toEqual({ analises: 0, feedback: 0 });
  });
});

describe("o adapter da API contra o PostgREST real (ADR-031 §7.2 D6.4 e D6.5; fatia 6b)", () => {
  const client = () => createPostgrestUserClient({ url: new URL("/", stack.apiUrl), publishableKey: stack.publishableKey, timeoutMs: 5_000 });
  const accountStore = () => createSupabaseAccountStore({ client: createPostgrestUserClient({ url: new URL("/", stack.apiUrl), publishableKey: stack.publishableKey, ...ACCOUNT_POSTGREST_CLIENT }) });
  const subjectOf = (user: StackUser) => ({ userId: user.userId, accessToken: user.accessToken });
  const entry = () => ({ analysisId: randomUUID(), decisionPath: "cache_jobfacts", verdict: "neutro", score: 40, ...NO_IDENTITY }) as const;

  test("sem linha: o gravador lê `desligado`, e o insert direto volta como `sem_consentimento` (o 412 do gatilho)", async () => {
    const owner = await signUp(stack);
    const log = createSupabaseAnalysisLog({ client: client() });
    await expect(log.consent(subjectOf(owner))).resolves.toBe("desligado");
    await expect(log.append(subjectOf(owner), entry())).resolves.toBe("sem_consentimento");
    await expect(accountStore().settings(subjectOf(owner))).resolves.toEqual({ found: true, settings: { analysisHistory: false, jobIdentity: false } });
    expect(historyOf(owner)).toEqual({ analises: 0, feedback: 0 });
  });

  test("ligar pelo store: `ligado`; o gravador lê `ligado` e grava; desligar pelo store apaga e responde `desligado`", async () => {
    const owner = await signUp(stack);
    const store = accountStore();
    const log = createSupabaseAnalysisLog({ client: client() });
    await expect(store.setAnalysisHistory(subjectOf(owner), true)).resolves.toEqual({ done: true, result: "ligado" });
    await expect(store.settings(subjectOf(owner))).resolves.toEqual({ found: true, settings: { analysisHistory: true, jobIdentity: false } });
    await expect(log.consent(subjectOf(owner))).resolves.toBe("ligado");
    await expect(log.append(subjectOf(owner), entry())).resolves.toBe("gravada");
    expect(historyOf(owner)).toEqual({ analises: 1, feedback: 0 });
    await expect(store.setAnalysisHistory(subjectOf(owner), false)).resolves.toEqual({ done: true, result: "desligado" });
    expect(historyOf(owner)).toEqual({ analises: 0, feedback: 0 });
    await expect(log.consent(subjectOf(owner))).resolves.toBe("desligado");
  });

  test("a opção de outro dono não aparece pelo adapter: com o token de A e o id de B, desligada (a RLS)", async () => {
    const a = await signUp(stack);
    const b = await signUp(stack);
    expect(await enableAnalysisHistory(stack, b)).toEqual({ status: 200, body: "ligado" });
    await expect(accountStore().settings({ userId: b.userId, accessToken: a.accessToken })).resolves.toEqual({ found: true, settings: { analysisHistory: false, jobIdentity: false } });
    await expect(createSupabaseAnalysisLog({ client: client() }).consent({ userId: b.userId, accessToken: a.accessToken })).resolves.toBe("desligado");
    expect(await disable(b)).toEqual({ status: 200, body: "desligado" });
  });
});
