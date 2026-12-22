// F1-API-06 fatia 3 (ADR-031 D1): o SupabaseAnalysisLog grava a linha mínima pelo `insert` do cliente de usuário,
// contra o PostgREST simulado em socket real. O dono vem só do sujeito, o id é o da análise, e as colunas são as 5
// da lista fechada; o resultado do cliente volta sem mudança.
// Fatia 6b (ADR-031 §7.2 D6.4): a leitura da opção do dono (`user_settings`, só a coluna `analysis_history`, o filtro
// pelo dono do sujeito e o Bearer dele): sem linha ou `false` é `desligado`; qualquer desvio é `indisponivel`.
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import type { AnalysisLogEntry } from "../../src/application/index.js";
import { ANALYSES_INSERT_COLUMNS, createSupabaseAnalysisLog } from "../../src/infrastructure/persistence/supabase-analysis-log.js";
import { createPostgrestUserClient } from "../../src/infrastructure/supabase/postgrest-user-client.js";
import { HAPPY_PATH_TIMEOUT_MS } from "../support/socket-deadlines.js";
import { startFakePostgrest, type FakePostgrest } from "./fakes/fake-postgrest.js";
import { IDENTITY, IDENTITY_COLUMNS } from "../support/identity-fixtures.js";

const PUBLISHABLE = "sb_publishable_AbC123-teste_xyz";
const TOKEN = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJhIn0.c2lnbmF0dXJh";
const USER = "6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f";
const SUBJECT = { userId: USER, accessToken: TOKEN } as const;
const ENTRY: AnalysisLogEntry = {
  analysisId: "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d",
  decisionPath: "fallback_deterministico",
  verdict: "neutro",
  score: 55,
  ...IDENTITY,
};

let postgrest: FakePostgrest;
beforeEach(async () => {
  postgrest = await startFakePostgrest(PUBLISHABLE);
  postgrest.sessions.set(TOKEN, USER);
  postgrest.settings.set(USER, true);
});
afterEach(async () => {
  await postgrest.close();
});

const log = () =>
  createSupabaseAnalysisLog({ client: createPostgrestUserClient({ url: postgrest.url, publishableKey: PUBLISHABLE, timeoutMs: HAPPY_PATH_TIMEOUT_MS }) });

describe("SupabaseAnalysisLog (ADR-031 D1)", () => {
  test("as colunas são as 5 da linha mínima e as 4 do ADR-037, congeladas", () => {
    expect(ANALYSES_INSERT_COLUMNS).toEqual(["id", "user_id", "decision_path", "verdict", "score", "score_detail", "job_company", "job_title", "job_url"]);
    expect(Object.isFrozen(ANALYSES_INSERT_COLUMNS)).toBe(true);
  });

  test("grava a linha com o id da análise e o dono do sujeito, pelo Bearer dele", async () => {
    await expect(log().append(SUBJECT, ENTRY)).resolves.toBe("gravada");
    expect(postgrest.analyses).toEqual([
      expect.objectContaining({ id: ENTRY.analysisId, user_id: USER, decision_path: "fallback_deterministico", verdict: "neutro", score: 55 }),
    ]);
    const [sent] = postgrest.requests;
    expect(sent?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(sent?.body ?? "{}")).toStrictEqual({
      id: ENTRY.analysisId,
      user_id: USER,
      decision_path: "fallback_deterministico",
      verdict: "neutro",
      score: 55,
      ...IDENTITY_COLUMNS,
    });
  });

  test("a entrada com chave a mais não leva nada além das 9 colunas", async () => {
    const entry = { ...ENTRY, requestId: "CANARIO-REQUEST", text: "CANARIO-TEXTO" } as AnalysisLogEntry;
    await log().append(SUBJECT, entry);
    expect(postgrest.requests[0]?.body).not.toContain("CANARIO");
  });

  test("o mesmo id outra vez: `recusada`, e a 1ª linha fica", async () => {
    await log().append(SUBJECT, ENTRY);
    await expect(log().append(SUBJECT, { ...ENTRY, verdict: "foge", score: 1 })).resolves.toBe("recusada");
    expect(postgrest.analyses).toEqual([expect.objectContaining({ verdict: "neutro", score: 55 })]);
  });

  test("o teto do banco: `limite`", async () => {
    postgrest.analysesCap = 0;
    await expect(log().append(SUBJECT, ENTRY)).resolves.toBe("limite");
  });

  test("banco fora do ar: `indisponivel`", async () => {
    postgrest.mode = { kind: "status", status: 503 };
    await expect(log().append(SUBJECT, ENTRY)).resolves.toBe("indisponivel");
  });

  test("o signal do chamador chega ao cliente", async () => {
    postgrest.mode = { kind: "trava" };
    const controller = new AbortController();
    const pending = log().append(SUBJECT, ENTRY, controller.signal);
    setTimeout(() => controller.abort(), 20);
    await expect(pending).resolves.toBe("indisponivel");
  });
});

describe("a leitura da opção do histórico (ADR-031 §7.2 D6.4)", () => {
  test("ligada: `ligado`, por um GET só da coluna, filtrado pelo dono do sujeito, com o Bearer dele", async () => {
    await expect(log().consent(SUBJECT)).resolves.toBe("ligado");
    expect(postgrest.requests).toHaveLength(1);
    const [sent] = postgrest.requests;
    const url = new URL(sent?.url ?? "", "http://x");
    expect(sent?.method).toBe("GET");
    expect(url.pathname).toBe("/rest/v1/user_settings");
    expect(Object.fromEntries(url.searchParams)).toEqual({ select: "analysis_history", user_id: `eq.${USER}` });
    expect(sent?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  test("sem linha (quem nunca ligou) e com `false`: `desligado`", async () => {
    postgrest.settings.delete(USER);
    await expect(log().consent(SUBJECT)).resolves.toBe("desligado");
    postgrest.settings.set(USER, false);
    await expect(log().consent(SUBJECT)).resolves.toBe("desligado");
  });

  test.each([
    ["texto no lugar do booleano", '[{"analysis_history":"true"}]'],
    ["número no lugar do booleano", '[{"analysis_history":1}]'],
    ["nulo", '[{"analysis_history":null}]'],
    ["linha sem a coluna", "[{}]"],
    ["coluna a mais", '[{"analysis_history":true,"user_id":"x"}]'],
    ["duas linhas", '[{"analysis_history":true},{"analysis_history":true}]'],
    ["objeto no lugar da lista", '{"analysis_history":true}'],
    ["JSON inválido", "[{"],
  ])("resposta fora da forma (%s): `indisponivel`", async (_name, body) => {
    postgrest.mode = { kind: "corpo", body };
    await expect(log().consent(SUBJECT)).resolves.toBe("indisponivel");
  });

  test.each([[401], [404], [500], [503]])("status %i: `indisponivel` (a tabela inexistente num projeto sem a migration é o 404)", async (status) => {
    postgrest.mode = { kind: "status", status };
    await expect(log().consent(SUBJECT)).resolves.toBe("indisponivel");
  });

  test("token fora da forma: `indisponivel`, sem requisição", async () => {
    await expect(log().consent({ ...SUBJECT, accessToken: "nao-e-jwt" })).resolves.toBe("indisponivel");
    expect(postgrest.requests).toHaveLength(0);
  });

  test("o signal do chamador chega ao cliente", async () => {
    postgrest.mode = { kind: "trava" };
    const controller = new AbortController();
    const pending = log().consent(SUBJECT, controller.signal);
    setTimeout(() => controller.abort(), 20);
    await expect(pending).resolves.toBe("indisponivel");
  });
});
