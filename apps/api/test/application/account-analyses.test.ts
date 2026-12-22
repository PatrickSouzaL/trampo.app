// O histórico no portal, no AccountService (ADR-031 §7.9 D9.2 e D9.3; condições H2, H4, H6 e H7). O cursor é conferido
// antes de qualquer leitura; a opção desligada dá a lista vazia sem ler as análises; a página pede 21 linhas e devolve
// 20 com o cursor cru da 20ª; qualquer falha, demora ou linha fora da forma dá `indisponivel`, nunca uma página parcial.
import { AccountAnalysesPageSchema, AccountAnalysesPairSchema, AccountAnalysesSummarySchema } from "@trampo/contracts/account";
import { ACCOUNT_ANALYSES_PAGE_ROWS } from "@trampo/contracts/limits";
import { describe, expect, test } from "vitest";

import {
  ACCOUNT_SERVICE_POLICY,
  AccountService,
  decodeAnalysesCursor,
  encodeAnalysesCursor,
  summarizeAnalyses,
  type AnalysesCursor,
  type AnalysisHistoryRow,
  type AnalysisScoreRow,
  type AccountStore,
  type AccountSubject,
} from "../../src/application/index.js";
import { TEST_TOKEN } from "../auth-fakes.js";
import { FakeClock } from "./fakes/fake-clock.js";
import { NO_IDENTITY } from "../support/identity-fixtures.js";

const USER = "6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f";
const SUBJECT: AccountSubject = { userId: USER, accessToken: TEST_TOKEN };
const uuid = (index: number): string => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const RAW = "2026-11-15T09:00:00.123456-03:00";
const CURSOR: AnalysesCursor = { key: RAW, id: uuid(7) };

const row = (index: number, feedback: AnalysisHistoryRow["feedback"] = null): AnalysisHistoryRow => ({
  analysis: { id: uuid(index), createdAt: "2026-11-15T12:00:00.123Z", decisionPath: "extracao_llm", verdict: "neutro", score: 50, ...NO_IDENTITY },
  feedback,
  cursor: { key: RAW, id: uuid(index) },
});
const rows = (n: number) => Array.from({ length: n }, (_, i) => row(i + 1));

type Behavior = { readonly kind: "valor"; readonly value: unknown; readonly latencyMs?: number } | { readonly kind: "lanca" | "rejeita" | "trava" };

function harness(options: { readonly settings?: Behavior; readonly page?: Behavior; readonly scores?: Behavior; readonly pair?: Behavior } = {}) {
  const clock = new FakeClock();
  const calls: { readonly op: string; readonly cursor?: AnalysesCursor | null; readonly limit?: number; readonly ids?: readonly string[]; readonly signal: AbortSignal | undefined }[] = [];
  const respond = (behavior: Behavior, signal: AbortSignal | undefined): Promise<never> => {
    switch (behavior.kind) {
      case "lanca":
        throw new Error("banco fora do ar");
      case "rejeita":
        return Promise.reject(new Error("banco fora do ar"));
      case "trava":
        return new Promise<never>(() => undefined);
      default:
        return clock.sleep(behavior.latencyMs ?? 0, signal).then(() => behavior.value as never);
    }
  };
  const unused = (): never => {
    throw new Error("fora do histórico");
  };
  const store: AccountStore = {
    deleteOwn: unused,
    records: unused,
    setAnalysisHistory: unused,
    setJobIdentity: unused,
    settings: (_subject, signal) => {
      calls.push({ op: "settings", signal });
      return respond(options.settings ?? { kind: "valor", value: { found: true, settings: { analysisHistory: true, jobIdentity: false } } }, signal);
    },
    analysisScores: (_subject, signal) => {
      calls.push({ op: "analysisScores", signal });
      return respond(options.scores ?? { kind: "valor", value: { found: true, rows: [], truncated: false } }, signal);
    },
    analysesByIds: (_subject, ids, signal) => {
      calls.push({ op: "analysesByIds", ids, signal });
      return respond(options.pair ?? { kind: "valor", value: { found: true, rows: rows(2) } }, signal);
    },
    analysesPage: (_subject, cursor, limit, signal) => {
      calls.push({ op: "analysesPage", cursor, limit, signal });
      return respond(options.page ?? { kind: "valor", value: { found: true, rows: rows(2) } }, signal);
    },
  };
  const service = new AccountService({ store, criteria: { load: unused }, identity: { read: unused }, clock, now: () => 0 });
  const analyses = (subject: AccountSubject, cursor: string | undefined) => clock.run(service.analyses(subject, cursor));
  return { clock, calls, service, analyses };
}

describe("o codec do cursor (D9.2, H2)", () => {
  test("ida e volta: o par cru e o UUID", () => {
    const text = encodeAnalysesCursor(CURSOR);
    expect(text).toMatch(/^[A-Za-z0-9_-]{1,160}$/);
    expect(decodeAnalysesCursor(text)).toEqual(CURSOR);
  });

  test("a data com fuso positivo, sem fração e com 1 a 6 casas", () => {
    for (const key of ["2026-11-15T12:00:00+00:00", "2026-11-15T12:00:00.1+00:00", "2026-11-15T12:00:00.999999-03:00"]) {
      expect(decodeAnalysesCursor(encodeAnalysesCursor({ key, id: uuid(1) }))).toEqual({ key, id: uuid(1) });
    }
  });

  const b64 = (text: string): string => btoa(text).replaceAll("+", "-").replaceAll("/", "_").replace(/={1,2}$/, "");
  test.each<[string, string]>([
    ["fora do base64url", "a/b"],
    ["vazio", ""],
    ["que não é JSON", b64("não é json")],
    ["um objeto, não o par", b64(JSON.stringify({ key: RAW, id: uuid(1) }))],
    ["o par com 3 itens", b64(JSON.stringify([RAW, uuid(1), "x"]))],
    ["a data com aspas (injeção no filtro)", b64(JSON.stringify(['2026-11-15T09:00:00"),id.gt.0', uuid(1)]))],
    ["a data com vírgula e parênteses", b64(JSON.stringify(["2026-11-15T09:00:00+00:00,and(x)", uuid(1)]))],
    ["a data em milissegundos do contrato (Z)", b64(JSON.stringify(["2026-11-15T12:00:00.123Z", uuid(1)]))],
    ["7 casas", b64(JSON.stringify(["2026-11-15T12:00:00.1234567+00:00", uuid(1)]))],
    ["o id fora do UUID", b64(JSON.stringify([RAW, "1"]))],
    ["o id com filtro", b64(JSON.stringify([RAW, `${uuid(1)})`]))],
    ["com preenchimento", `${b64(JSON.stringify([RAW, uuid(1)]))}==`],
    ["acima de 160", "a".repeat(161)],
  ])("%s: null", (_caso, text) => {
    expect(decodeAnalysesCursor(text)).toBeNull();
  });

  test("a codificação não canônica do mesmo par é recusada (um par, um cursor)", () => {
    const text = encodeAnalysesCursor(CURSOR);
    const spaced = btoa(JSON.stringify([CURSOR.key, CURSOR.id], null, 1)).replaceAll("+", "-").replaceAll("/", "_").replace(/={1,2}$/, "");
    expect(spaced).not.toBe(text);
    expect(decodeAnalysesCursor(spaced)).toBeNull();
  });
});

describe("AccountService.analyses (D9.3)", () => {
  test("a política: 5 s para a página", () => {
    expect(ACCOUNT_SERVICE_POLICY.analysesTimeoutMs).toBe(5_000);
  });

  test("sem cursor: a opção, depois a página de 21, e a lista de 2 sem próxima", async () => {
    const { analyses, calls } = harness();
    const outcome = await analyses(SUBJECT, undefined);
    expect(calls.map((c) => [c.op, c.cursor, c.limit])).toEqual([
      ["settings", undefined, undefined],
      ["analysesPage", null, ACCOUNT_ANALYSES_PAGE_ROWS + 1],
    ]);
    expect(outcome).toEqual({ ok: true, page: { schemaVersion: 1, analysisHistory: true, analyses: rows(2).map((r) => ({ ...r.analysis, feedback: null })), nextCursor: null } });
    expect(outcome.ok && AccountAnalysesPageSchema.safeParse(outcome.page).success).toBe(true);
  });

  test("com cursor: o par decodificado chega à porta", async () => {
    const { analyses, calls } = harness();
    await analyses(SUBJECT, encodeAnalysesCursor(CURSOR));
    expect(calls.at(-1)?.cursor).toEqual(CURSOR);
  });

  test("21 linhas: 20 na página e o cursor cru da 20ª", async () => {
    const page = rows(ACCOUNT_ANALYSES_PAGE_ROWS + 1);
    const { analyses } = harness({ page: { kind: "valor", value: { found: true, rows: page } } });
    const outcome = await analyses(SUBJECT, undefined);
    if (!outcome.ok) throw new Error("esperava a página");
    expect(outcome.page.analyses).toHaveLength(ACCOUNT_ANALYSES_PAGE_ROWS);
    expect(outcome.page.analyses.at(-1)?.id).toBe(uuid(ACCOUNT_ANALYSES_PAGE_ROWS));
    expect(decodeAnalysesCursor(String(outcome.page.nextCursor))).toEqual(page[ACCOUNT_ANALYSES_PAGE_ROWS - 1]?.cursor);
  });

  test("20 linhas exatas: a última página, sem próxima", async () => {
    const { analyses } = harness({ page: { kind: "valor", value: { found: true, rows: rows(ACCOUNT_ANALYSES_PAGE_ROWS) } } });
    const outcome = await analyses(SUBJECT, undefined);
    expect(outcome.ok && outcome.page.nextCursor).toBeNull();
    expect(outcome.ok && outcome.page.analyses).toHaveLength(ACCOUNT_ANALYSES_PAGE_ROWS);
  });

  test("a avaliação dada sai no item", async () => {
    const { analyses } = harness({ page: { kind: "valor", value: { found: true, rows: [row(1, { agreement: "discordo", reason: "outro" })] } } });
    const outcome = await analyses(SUBJECT, undefined);
    expect(outcome.ok && outcome.page.analyses[0]?.feedback).toEqual({ agreement: "discordo", reason: "outro" });
  });

  test("a opção desligada: a lista vazia, sem ler as análises (H6)", async () => {
    const { analyses, calls } = harness({ settings: { kind: "valor", value: { found: true, settings: { analysisHistory: false, jobIdentity: false } } } });
    expect(await analyses(SUBJECT, undefined)).toEqual({ ok: true, page: { schemaVersion: 1, analysisHistory: false, analyses: [], nextCursor: null } });
    expect(calls.map((c) => c.op)).toEqual(["settings"]);
  });

  test("o cursor fora da forma: cursor_invalido, sem tocar na porta (H2)", async () => {
    const { analyses, calls } = harness();
    for (const text of ["a/b", "", "AAAA", "a".repeat(161)]) expect(await analyses(SUBJECT, text)).toEqual({ ok: false, reason: "cursor_invalido" });
    expect(calls).toEqual([]);
  });

  test("o dono fora da forma: indisponivel, sem tocar na porta", async () => {
    const { analyses, calls } = harness();
    for (const subject of [{ userId: "x", accessToken: TEST_TOKEN }, { ...SUBJECT, alvo: "outro" }, null]) {
      expect(await analyses(subject as AccountSubject, undefined)).toEqual({ ok: false, reason: "indisponivel" });
    }
    expect(calls).toEqual([]);
  });

  test.each<[string, Behavior]>([
    ["a opção indisponível", { kind: "valor", value: { found: false, unavailable: true } }],
    ["a opção fora da forma", { kind: "valor", value: { found: true, settings: { analysisHistory: "sim" } } }],
    ["a opção que lança", { kind: "lanca" }],
    ["a opção que rejeita", { kind: "rejeita" }],
  ])("%s: indisponivel, sem ler as análises (H7)", async (_caso, settings) => {
    const { analyses, calls } = harness({ settings });
    expect(await analyses(SUBJECT, undefined)).toEqual({ ok: false, reason: "indisponivel" });
    expect(calls.map((c) => c.op)).toEqual(["settings"]);
  });

  test.each<[string, Behavior]>([
    ["a página indisponível", { kind: "valor", value: { found: false, unavailable: true } }],
    ["a página que lança", { kind: "lanca" }],
    ["a página que rejeita", { kind: "rejeita" }],
    ["22 linhas (mais que o pedido)", { kind: "valor", value: { found: true, rows: rows(ACCOUNT_ANALYSES_PAGE_ROWS + 2) } }],
    ["uma linha com o texto da vaga", { kind: "valor", value: { found: true, rows: [{ ...row(1), analysis: { ...row(1).analysis, text: "vaga" } }] } }],
    ["o cursor da linha de outro id", { kind: "valor", value: { found: true, rows: [{ ...row(1), cursor: { key: RAW, id: uuid(2) } }] } }],
    ["o cursor da linha fora da forma", { kind: "valor", value: { found: true, rows: [{ ...row(1), cursor: { key: "2026-11-15T12:00:00Z", id: uuid(1) } }] } }],
    ["a avaliação com texto livre", { kind: "valor", value: { found: true, rows: [row(1, { agreement: "discordo", reason: "texto" } as never)] } }],
  ])("%s: indisponivel, nunca uma página parcial (H7)", async (_caso, page) => {
    const { analyses } = harness({ page });
    expect(await analyses(SUBJECT, undefined)).toEqual({ ok: false, reason: "indisponivel" });
  });

  test("a página que trava: indisponivel no prazo de 5 s, com o sinal abortado", async () => {
    const { analyses, clock, calls } = harness({ page: { kind: "trava" } });
    const start = clock.nowMs();
    expect(await analyses(SUBJECT, undefined)).toEqual({ ok: false, reason: "indisponivel" });
    expect(clock.nowMs() - start).toBe(ACCOUNT_SERVICE_POLICY.analysesTimeoutMs);
    expect(calls.at(-1)?.signal?.aborted).toBe(true);
  });

  test("a página que demora menos que o prazo responde", async () => {
    const latencyMs = ACCOUNT_SERVICE_POLICY.analysesTimeoutMs - 1;
    const { analyses } = harness({ page: { kind: "valor", value: { found: true, rows: rows(1) }, latencyMs } });
    expect((await analyses(SUBJECT, undefined)).ok).toBe(true);
  });

  test("a opção que trava: indisponivel no prazo da opção (2 s)", async () => {
    const { analyses, clock, calls } = harness({ settings: { kind: "trava" } });
    const start = clock.nowMs();
    expect(await analyses(SUBJECT, undefined)).toEqual({ ok: false, reason: "indisponivel" });
    expect(clock.nowMs() - start).toBe(ACCOUNT_SERVICE_POLICY.settingsTimeoutMs);
    expect(calls.map((c) => c.op)).toEqual(["settings"]);
  });
});

describe("o painel (ADR-040 D2)", () => {
  const ROWS: readonly AnalysisScoreRow[] = [
    { verdict: "altamente_recomendado", score: 91, scoreDetail: [{ dimension: "stack", outcome: "atende", importance: "obrigatorio" }] },
    {
      verdict: "foge",
      score: 0,
      scoreDetail: [
        { dimension: "salario", outcome: "nao_informado", importance: "ponderado" },
        { dimension: "modelo_trabalho", outcome: "nao_atende", importance: "eliminatorio" },
        { dimension: "idiomas", outcome: "nao_atende", importance: "ignorar" },
      ],
    },
    {
      verdict: "foge",
      score: 10,
      scoreDetail: [
        { dimension: "modelo_trabalho", outcome: "nao_atende", importance: "obrigatorio" },
        { dimension: "salario", outcome: "nao_atende", importance: "ponderado" },
        { dimension: "beneficios", outcome: "conflito", importance: "ponderado" },
      ],
    },
    { verdict: "recomendado", score: 70, scoreDetail: null },
  ];

  test("conta por veredito, arredonda a média e soma os critérios que faltaram, sem os ignorados", () => {
    const summary = summarizeAnalyses(true, ROWS, true);
    expect(summary).toEqual({
      schemaVersion: 1,
      analysisHistory: true,
      total: 4,
      truncated: true,
      averageScore: 43,
      verdicts: { altamente_recomendado: 1, recomendado: 1, neutro: 0, baixo_alinhamento: 0, foge: 2 },
      dimensions: [
        { dimension: "salario", missed: 1, notInformed: 1 },
        { dimension: "modelo_trabalho", missed: 2, notInformed: 0 },
      ],
    });
    expect(AccountAnalysesSummarySchema.safeParse(summary).success).toBe(true);
  });

  test("ligado e sem análises: zero e sem média; desligado, nem lê", async () => {
    const on = harness();
    expect(await on.clock.run(on.service.summary(SUBJECT))).toEqual({ ok: true, summary: summarizeAnalyses(true, [], false) });
    expect(summarizeAnalyses(true, [], false).averageScore).toBeNull();
    const off = harness({ settings: { kind: "valor", value: { found: true, settings: { analysisHistory: false, jobIdentity: false } } } });
    expect(await off.clock.run(off.service.summary(SUBJECT))).toEqual({ ok: true, summary: summarizeAnalyses(false, [], false) });
    expect(off.calls.map((call) => call.op)).toEqual(["settings"]);
  });

  test.each<[string, Parameters<typeof harness>[0]]>([
    ["a opção não lida", { settings: { kind: "rejeita" } }],
    ["a leitura que rejeita", { scores: { kind: "rejeita" } }],
    ["a leitura que lança", { scores: { kind: "lanca" } }],
    ["a leitura presa", { scores: { kind: "trava" } }],
    ["a linha com campo a mais", { scores: { kind: "valor", value: { found: true, rows: [{ ...ROWS[0], jobTitle: "x" }], truncated: false } } }],
    ["a nota fora da faixa", { scores: { kind: "valor", value: { found: true, rows: [{ ...ROWS[0], score: 101 }], truncated: false } } }],
  ])("%s: indisponível, nunca zero", async (_caso, options) => {
    const { clock, service } = harness(options);
    expect(await clock.run(service.summary(SUBJECT))).toEqual({ ok: false });
  });

  test("o dono fora da forma: nada é lido", async () => {
    const { service, calls } = harness();
    expect(await service.summary({ userId: "x", accessToken: TEST_TOKEN })).toEqual({ ok: false });
    expect(calls).toEqual([]);
  });
});

describe("AccountService.pair (ADR-040 D6)", () => {
  const ask = (h: ReturnType<typeof harness>, a = uuid(1), b = uuid(2), subject = SUBJECT) => h.clock.run(h.service.pair(subject, a, b));
  const found = (list: readonly AnalysisHistoryRow[]): Behavior => ({ kind: "valor", value: { found: true, rows: list } });
  const nothing = { ok: true, result: { schemaVersion: 1, analysisHistory: true, pair: null } };

  test("as duas na ordem do pedido, qualquer que seja a do banco, com a avaliação; o código em maiúsculas vale", async () => {
    const h = harness({ pair: found([row(1, { agreement: "concordo", reason: null }), row(2)]) });
    const letters = "abcdefab-0000-4000-8000-000000000002";
    const outcome = await ask(h, uuid(2), uuid(1));
    expect(outcome.ok && outcome.result.pair?.map((item) => [item.id, item.feedback])).toEqual([[uuid(2), null], [uuid(1), { agreement: "concordo", reason: null }]]);
    expect(outcome.ok && AccountAnalysesPairSchema.safeParse(outcome.result).success).toBe(true);
    expect(h.calls.map((call) => [call.op, call.ids])).toEqual([["settings", undefined], ["analysesByIds", [uuid(2), uuid(1)]]]);
    await ask(h, letters.toUpperCase(), uuid(1));
    expect(h.calls.at(-1)?.ids).toEqual([letters, uuid(1)]);
  });

  test.each([
    ["nenhuma veio", []],
    ["só a primeira", [row(1)]],
    ["só a segunda", [row(2)]],
    ["veio outra no lugar", [row(1), row(3)]],
  ])("%s: a mesma resposta, sem dizer qual faltou", async (_caso, list) => {
    expect(await ask(harness({ pair: found(list) }))).toEqual(nothing);
  });

  test("desligado: sem par, e nada das análises é lido", async () => {
    const h = harness({ settings: { kind: "valor", value: { found: true, settings: { analysisHistory: false, jobIdentity: false } } } });
    expect(await ask(h)).toEqual({ ok: true, result: { schemaVersion: 1, analysisHistory: false, pair: null } });
    expect(h.calls.map((call) => call.op)).toEqual(["settings"]);
  });

  test("a falha nunca vira \"não encontrada\": a opção, o banco, a demora, a linha fora da forma e o dono inválido", async () => {
    const down: Behavior = { kind: "valor", value: { found: false, unavailable: true } };
    const late: Behavior = { kind: "valor", value: { found: true, rows: rows(2) }, latencyMs: ACCOUNT_SERVICE_POLICY.pairTimeoutMs + 1 };
    for (const options of [{ settings: down }, { pair: down }, { pair: { kind: "rejeita" } }, { pair: { kind: "lanca" } }, { pair: late }, { pair: { kind: "valor", value: { found: true, rows: [{ ...row(1), texto: "x" }] } } }] as const) {
      expect(await ask(harness(options))).toEqual({ ok: false });
    }
    const h = harness();
    expect(await ask(h, uuid(1), uuid(2), { userId: "x", accessToken: TEST_TOKEN })).toEqual({ ok: false });
    expect(h.calls).toHaveLength(0);
  });
});
