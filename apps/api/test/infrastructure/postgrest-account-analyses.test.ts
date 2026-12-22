// O histórico no portal no AccountStore do Supabase (ADR-031 §7.9 D9.3; condições H1, H3, H4, H7 e H9) contra o
// PostgREST simulado em socket real (127.0.0.1): a página pelas colunas da exportação, o filtro pelo dono, a ordem e o
// `or` de borda exata com o valor cru (empates de microssegundo na fronteira das páginas, sem repetição nem buraco), as
// avaliações só dos ids da página e do dono, e a falha de qualquer leitura derrubando a página inteira.
import { ACCOUNT_ANALYSES_PAGE_ROWS } from "@trampo/contracts/limits";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { AccountService, decodeAnalysesCursor, type AccountStore, type AnalysesCursor } from "../../src/application/index.js";
import {
  ANALYSES_SELECT,
  HISTORY_FEEDBACK_SELECT,
  createSupabaseAccountStore,
} from "../../src/infrastructure/persistence/supabase-account-store.js";
import { createPostgrestUserClient } from "../../src/infrastructure/supabase/postgrest-user-client.js";
import { systemClock } from "../../src/infrastructure/time/system-clock.js";
import { HAPPY_PATH_TIMEOUT_MS } from "../support/socket-deadlines.js";
import { startFakePostgrest, type FakePostgrest, type OwnedRow } from "./fakes/fake-postgrest.js";
import { NO_IDENTITY } from "../support/identity-fixtures.js";

const PUBLISHABLE = "sb_publishable_AbC123-teste_xyz";
const TOKEN = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJhIn0.c2lnbmF0dXJh";
const OTHER_TOKEN = [TOKEN.split(".")[0], "eyJzdWIiOiJiIn0", "b3V0cmE"].join(".");
const USER = "6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f";
const OTHER = "0f9e8d7c-6b5a-4c3d-8e2f-1a0b9c8d7e6f";
const SUBJECT = { userId: USER, accessToken: TOKEN };
const LIMIT = ACCOUNT_ANALYSES_PAGE_ROWS + 1;

const uuid = (index: number): string => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const analysisRow = (index: number, createdAt: string, owner = USER): OwnedRow => ({
  id: uuid(index),
  user_id: owner,
  created_at: createdAt,
  decision_path: "extracao_llm",
  verdict: "neutro",
  score: index % 101,
});
const feedbackRow = (index: number, owner = USER): OwnedRow => ({
  analysis_id: uuid(index),
  user_id: owner,
  agreement: "discordo",
  reason: "nota_alta_demais",
  updated_at: "2026-11-15T12:00:00+00:00",
});

let postgrest: FakePostgrest;
let store: AccountStore;
beforeEach(async () => {
  postgrest = await startFakePostgrest(PUBLISHABLE);
  postgrest.sessions.set(TOKEN, USER);
  postgrest.sessions.set(OTHER_TOKEN, OTHER);
  const client = createPostgrestUserClient({ url: postgrest.url, publishableKey: PUBLISHABLE, timeoutMs: HAPPY_PATH_TIMEOUT_MS, maxResponseBytes: 256 * 1024 });
  store = createSupabaseAccountStore({ client });
});
afterEach(async () => {
  await postgrest.close();
});

const query = (index: number): URLSearchParams => new URL(String(postgrest.requests[index]?.url), "http://x").searchParams;

describe("a página (H1, H3 e H4)", () => {
  test("o select das colunas, o dono, a ordem, o limit pedido e, sem cursor, nenhum or", async () => {
    postgrest.analyses.push(analysisRow(1, "2026-11-15T09:00:00.000001+00:00"));
    const read = await store.analysesPage(SUBJECT, null, LIMIT);
    expect(read.found).toBe(true);
    const page = query(0);
    expect(postgrest.requests[0]?.url.startsWith("/rest/v1/analyses?")).toBe(true);
    expect(Object.fromEntries(page)).toEqual({ select: ANALYSES_SELECT, user_id: `eq.${USER}`, order: "created_at.desc,id.desc", limit: String(LIMIT) });
    expect(postgrest.requests[0]?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  test("com cursor, o or de borda exata com o valor cru", async () => {
    const cursor: AnalysesCursor = { key: "2026-11-15T09:00:00.123456-03:00", id: uuid(9) };
    await store.analysesPage(SUBJECT, cursor, LIMIT);
    expect(query(0).get("or")).toBe(`(created_at.lt."${cursor.key}",and(created_at.eq."${cursor.key}",id.lt.${cursor.id}))`);
  });

  test("as linhas saem na forma do contrato, com o cursor cru de cada uma, e só as do dono (a RLS e o filtro)", async () => {
    postgrest.analyses.push(analysisRow(1, "2026-11-15T09:00:00.123456-03:00"), analysisRow(2, "2026-11-15T13:00:00.5+00:00", OTHER));
    const read = await store.analysesPage(SUBJECT, null, LIMIT);
    expect(read).toEqual({
      found: true,
      rows: [
        {
          analysis: { id: uuid(1), createdAt: "2026-11-15T12:00:00.123Z", decisionPath: "extracao_llm", verdict: "neutro", score: 1, ...NO_IDENTITY },
          feedback: null,
          cursor: { key: "2026-11-15T09:00:00.123456-03:00", id: uuid(1) },
        },
      ],
    });
  });

  test.each([0, LIMIT + 1, 1.5, -1, Number.NaN])("o limit %s fora da página: unavailable, sem rede", async (limit) => {
    expect(await store.analysesPage(SUBJECT, null, limit)).toEqual({ found: false, unavailable: true });
    expect(postgrest.requests).toHaveLength(0);
  });

  test("o limit de 1 e o da linha a mais valem", async () => {
    expect((await store.analysesPage(SUBJECT, null, 1)).found).toBe(true);
    expect((await store.analysesPage(SUBJECT, null, LIMIT)).found).toBe(true);
  });
});

describe("as avaliações da página (H9)", () => {
  test("só os ids da página e do dono, com as duas colunas; as de fora da página ou de outro dono não entram", async () => {
    for (let index = 1; index <= 3; index += 1) postgrest.analyses.push(analysisRow(index, `2026-11-15T09:00:0${index}.000001+00:00`));
    postgrest.feedback.push(feedbackRow(3), { ...feedbackRow(1), agreement: "concordo", reason: null }, feedbackRow(2, OTHER), feedbackRow(77));
    const read = await store.analysesPage(SUBJECT, null, 2);
    if (!read.found) throw new Error("esperava a página");
    expect(read.rows.map((row) => [row.analysis.id, row.feedback])).toEqual([
      [uuid(3), { agreement: "discordo", reason: "nota_alta_demais" }],
      [uuid(2), null],
    ]);
    const feedback = query(1);
    expect(postgrest.requests[1]?.url.startsWith("/rest/v1/analysis_feedback?")).toBe(true);
    expect(Object.fromEntries(feedback)).toEqual({ select: HISTORY_FEEDBACK_SELECT, user_id: `eq.${USER}`, analysis_id: `in.(${uuid(3)},${uuid(2)})` });
  });

  test("a página vazia não lê as avaliações", async () => {
    expect(await store.analysesPage(SUBJECT, null, LIMIT)).toEqual({ found: true, rows: [] });
    expect(postgrest.requests).toHaveLength(1);
  });
});

describe("empates de microssegundo na fronteira das páginas (H4)", () => {
  test("45 análises com datas repetidas, pelo serviço real: as páginas seguem sem repetição nem buraco", async () => {
    postgrest.settings.set(USER, true);
    // Grupos de 4 linhas com o mesmo instante (o mesmo microssegundo), e milissegundos iguais entre grupos vizinhos.
    for (let index = 1; index <= 45; index += 1) {
      const group = Math.ceil(index / 4);
      postgrest.analyses.push(analysisRow(index, `2026-11-15T09:00:00.123${String(group).padStart(3, "0")}+00:00`));
    }
    const service = new AccountService({ store, criteria: { load: () => Promise.reject(new Error("fora")) }, identity: { read: () => Promise.reject(new Error("fora")) }, clock: systemClock, now: () => 0 });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let pageIndex = 0; pageIndex < 5; pageIndex += 1) {
      const outcome = await service.analyses(SUBJECT, cursor);
      if (!outcome.ok) throw new Error("esperava a página");
      seen.push(...outcome.page.analyses.map((a) => a.id));
      if (outcome.page.nextCursor === null) break;
      expect(outcome.page.analyses).toHaveLength(ACCOUNT_ANALYSES_PAGE_ROWS);
      // O cursor leva o valor cru (microssegundos), nunca a data do contrato.
      expect(decodeAnalysesCursor(outcome.page.nextCursor)?.key).toMatch(/\.123\d{3}\+00:00$/);
      cursor = outcome.page.nextCursor;
    }
    expect(seen).toHaveLength(45);
    expect(new Set(seen).size).toBe(45);
    // Da mais nova para a mais velha: o grupo maior primeiro e, no empate, o id maior.
    const expected = Array.from({ length: 45 }, (_, i) => i + 1).sort((a, b) => Math.ceil(b / 4) - Math.ceil(a / 4) || b - a).map(uuid);
    expect(seen).toEqual(expected);
  });
});

describe("falha fechada (H7)", () => {
  test.each([
    ["a página com status 500", { kind: "status", status: 500 }],
    ["a página fora da forma", { kind: "corpo", body: '[{"id":"x"}]' }],
    ["o socket cortado", { kind: "corta" }],
  ] as const)("%s: unavailable", async (_caso, mode) => {
    postgrest.analyses.push(analysisRow(1, "2026-11-15T09:00:00.000001+00:00"));
    postgrest.mode = mode;
    expect(await store.analysesPage(SUBJECT, null, LIMIT)).toEqual({ found: false, unavailable: true });
  });

  test("a avaliação fora da forma derruba a página inteira", async () => {
    postgrest.analyses.push(analysisRow(1, "2026-11-15T09:00:00.000001+00:00"));
    postgrest.feedback.push({ ...feedbackRow(1), reason: "texto livre" });
    expect(await store.analysesPage(SUBJECT, null, LIMIT)).toEqual({ found: false, unavailable: true });
  });

  test("a leitura das avaliações que falha derruba a página inteira", async () => {
    postgrest.analyses.push(analysisRow(1, "2026-11-15T09:00:00.000001+00:00"));
    // O falso grava o pedido antes de ler o modo: o 1º pedido (a página) passa, e o 2º (as avaliações) cai no 503.
    const original = postgrest.requests.push.bind(postgrest.requests);
    postgrest.requests.push = (...items) => {
      const length = original(...items);
      if (length === 2) postgrest.mode = { kind: "status", status: 503 };
      return length;
    };
    expect(await store.analysesPage(SUBJECT, null, LIMIT)).toEqual({ found: false, unavailable: true });
    expect(postgrest.requests).toHaveLength(2);
  });
});
