// O histórico no portal no AccountStore do Supabase (ADR-031 §7.9 D9.3; condições H1, H3, H4, H7 e H9) contra o
// PostgREST simulado em socket real (127.0.0.1): a página pelas colunas da exportação, o filtro pelo dono, a ordem e o
// `or` de borda exata com o valor cru (empates de microssegundo na fronteira das páginas, sem repetição nem buraco), as
// avaliações só dos ids da página e do dono, e a falha de qualquer leitura derrubando a página inteira.
import { ACCOUNT_ANALYSES_PAGE_ROWS, ACCOUNT_SUMMARY_MAX_ROWS } from "@trampo/contracts/limits";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { AccountService, decodeAnalysesCursor, type AccountStore, type AnalysesCursor } from "../../src/application/index.js";
import {
  ANALYSES_SELECT,
  HISTORY_FEEDBACK_SELECT,
  SCORES_SELECT,
  searchPattern,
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

describe("os filtros (ADR-040 D1)", () => {
  const CURSOR: AnalysesCursor = { key: "2026-11-15T09:00:00.123456-03:00", id: uuid(9) };
  const EDGE = `(created_at.lt."${CURSOR.key}",and(created_at.eq."${CURSOR.key}",id.lt.${CURSOR.id}))`;

  test.each([
    ["dev", '"d[eéê]v"'],
    ["Dev", '"D[eéê]v"'],
    ["100%", '"100%"'],
    ["x_b", '"x_b"'],
    [String.raw`x\b`, String.raw`"x\\\\b"`],
    ['"x"', String.raw`"\"x\""`],
    ["C*", String.raw`"[cç]\\*"`],
    ["x),b.gt.(0", String.raw`"x\\),b\\.gt\\.\\(0"`],
    [String.raw`\"),b`, String.raw`"\\\\\"\\),b"`],
    ["(?=x){2}|[^x]$+", String.raw`"\\(\\?=x\\)\\{2\\}\\|\\[\\^x\\]\\$\\+"`],
  ])("o texto %s vira o padrão literal %s", (text, pattern) => {
    expect(searchPattern(text)).toBe(pattern);
  });

  test.each(["analise", "análise", "ANALISE", "ANÁLISE", "Anàlisê"])("%s: com ou sem acento, em maiúscula ou não, o padrão é o mesmo", (text) => {
    expect(searchPattern(text).toLowerCase()).toBe('"[aáàâã]n[aáàâã]l[ií]s[eéê]"');
  });

  /**
   * Lê o padrão de volta, camada por camada: só a aspa sem barra antes fecha a citação, e na regex só existem as classes da
   * lista fechada, um caractere comum ou um metacaractere com a barra. Nenhum quantificador, grupo nem alternativa sobra.
   */
  test("nenhum texto fecha a citação nem deixa um metacaractere vivo (todo trio de caracteres especiais)", () => {
    const special = [..."\"\\%_*,().[]{}^$|?+-:", "a", "ç", "1"];
    const token = /\[(?:aáàâã|eéê|ií|oóôõ|uúü|cç)\]|\\([\\^$.|?*+()[\]{}])|([^\\^$.|?*+()[\]{}])/gu;
    for (const first of special) for (const second of special) for (const third of special) {
      const text = first + second + third;
      const quoted = searchPattern(text);
      expect(/^"(?:[^"\\]|\\.)*"$/u.test(quoted), text).toBe(true);
      const regex = quoted.slice(1, -1).replace(/\\(.)/gu, "$1");
      const tokens = [...regex.matchAll(token)];
      expect(tokens.map(([whole]) => whole).join(""), text).toBe(regex);
      expect(tokens, text).toHaveLength(3);
      expect(tokens.map(([whole, escaped, plain]) => escaped ?? plain ?? whole).map((one, index) => one === text[index] || one.includes(text[index] as string)), text).toEqual([true, true, true]);
    }
  });

  test("a busca mais longa que o contrato aceita cabe na linha do pedido (8 KiB)", async () => {
    for (const letter of ["a", "õ", "\\", "ß"]) {
      await store.analysesPage(SUBJECT, CURSOR, LIMIT, undefined, { verdict: "altamente_recomendado", search: letter.repeat(60) });
      expect(query(postgrest.requests.length - 1).toString().length).toBeLessThan(6_144);
    }
  });

  test("a busca sozinha vai no `or`; o veredito, no `eq.`; o dono continua no filtro", async () => {
    await store.analysesPage(SUBJECT, null, LIMIT, undefined, { verdict: "foge", search: "dev" });
    expect(Object.fromEntries(query(0))).toEqual({
      select: ANALYSES_SELECT,
      user_id: `eq.${USER}`,
      order: "created_at.desc,id.desc",
      limit: String(LIMIT),
      verdict: "eq.foge",
      or: '(job_title.imatch."d[eéê]v",job_company.imatch."d[eéê]v")',
    });
  });

  test("a busca com o cursor: as duas condições num `and`, sem um `or` solto", async () => {
    await store.analysesPage(SUBJECT, CURSOR, LIMIT, undefined, { verdict: null, search: "dev" });
    const sent = query(0);
    expect(sent.get("and")).toBe(`(or${EDGE},or(job_title.imatch."d[eéê]v",job_company.imatch."d[eéê]v"))`);
    expect([sent.has("or"), sent.has("verdict"), sent.get("user_id")]).toEqual([false, false, `eq.${USER}`]);
  });
});

describe("as notas do painel (ADR-040 D2)", () => {
  test("uma leitura, só com a nota e os enums, do dono, da mais nova para a mais velha", async () => {
    postgrest.analyses.push(analysisRow(1, "2026-11-15T09:00:00.000001+00:00"), analysisRow(2, "2026-11-15T09:00:00.000002+00:00", OTHER));
    await store.analysisScores(SUBJECT);
    expect(postgrest.requests).toHaveLength(1);
    expect(Object.fromEntries(query(0))).toEqual({ select: SCORES_SELECT, user_id: `eq.${USER}`, order: "created_at.desc,id.desc", limit: String(ACCOUNT_SUMMARY_MAX_ROWS) });
    expect(SCORES_SELECT).toBe("verdict,score,score_detail");
  });

  const reading = (value: unknown) =>
    createSupabaseAccountStore({ client: { select: async () => (value === undefined ? { ok: false } : { ok: true, value }) } as never }).analysisScores(SUBJECT);
  const scoreRow = { verdict: "foge", score: 3, score_detail: null };

  test("o resumo que o contrato recusa vira nulo, sem derrubar o painel", async () => {
    expect(await reading([scoreRow, { ...scoreRow, score_detail: [{ dimension: "x" }] }])).toEqual({
      found: true,
      rows: [{ verdict: "foge", score: 3, scoreDetail: null }, { verdict: "foge", score: 3, scoreDetail: null }],
      truncated: false,
    });
  });

  test("o teto cheio diz que pode haver mais; acima dele, ou fora da forma, indisponível", async () => {
    const many = (n: number) => Array.from({ length: n }, () => scoreRow);
    expect(await reading(many(ACCOUNT_SUMMARY_MAX_ROWS))).toMatchObject({ found: true, truncated: true });
    expect(await reading(many(ACCOUNT_SUMMARY_MAX_ROWS - 1))).toMatchObject({ found: true, truncated: false });
    for (const bad of [many(ACCOUNT_SUMMARY_MAX_ROWS + 1), [{ ...scoreRow, score: 101 }], [{ ...scoreRow, id: uuid(1) }], {}, undefined]) {
      expect(await reading(bad)).toEqual({ found: false, unavailable: true });
    }
  });
});

describe("as duas análises da comparação (ADR-040 D6)", () => {
  const at = "2026-11-15T09:00:00.000001+00:00";

  test("uma leitura pelos dois códigos e pelo dono, e outra só das avaliações do que veio", async () => {
    postgrest.analyses.push(analysisRow(1, at), analysisRow(2, at), analysisRow(3, at));
    postgrest.feedback.push(feedbackRow(2), feedbackRow(1));
    const read = await store.analysesByIds(SUBJECT, [uuid(3), uuid(2)]);
    expect(Object.fromEntries(query(0))).toEqual({ select: ANALYSES_SELECT, user_id: `eq.${USER}`, id: `in.(${uuid(3)},${uuid(2)})`, limit: "2" });
    expect(Object.fromEntries(query(1))).toMatchObject({ user_id: `eq.${USER}` });
    expect(postgrest.requests.map((request) => request.authorization)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);
    expect(read.found && read.rows.map((row) => [row.analysis.id, row.feedback?.agreement ?? null]).sort()).toEqual([[uuid(2), "discordo"], [uuid(3), null]]);
  });

  test("a de outra conta e a inexistente só não vêm, do mesmo jeito", async () => {
    postgrest.analyses.push(analysisRow(1, at), analysisRow(2, at, OTHER));
    const [foreign, missing] = [await store.analysesByIds(SUBJECT, [uuid(1), uuid(2)]), await store.analysesByIds(SUBJECT, [uuid(1), uuid(9)])];
    expect(foreign).toEqual(missing);
    expect(foreign.found && foreign.rows.map((row) => row.analysis.id)).toEqual([uuid(1)]);
  });

  test("o código fora do UUID não vira filtro; a falha e a linha fora da forma derrubam a leitura", async () => {
    expect(await store.analysesByIds(SUBJECT, [uuid(1), `${uuid(2)}),id.gt.(0`])).toEqual({ found: false, unavailable: true });
    expect(postgrest.requests).toHaveLength(0);
    postgrest.analyses.push({ ...analysisRow(1, at), score: 101 });
    expect(await store.analysesByIds(SUBJECT, [uuid(1), uuid(2)])).toEqual({ found: false, unavailable: true });
    expect(await store.analysesByIds({ userId: USER, accessToken: [TOKEN, "x"].join("") }, [uuid(1), uuid(2)])).toEqual({ found: false, unavailable: true });
  });
});
