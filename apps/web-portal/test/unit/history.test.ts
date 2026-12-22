// O histórico no portal (ADR-031 §7.10, condições PH1 a PH11): as duas chamadas novas do cliente da API e a DAL da
// página e da avaliação, contra o GoTrue e a API simulados, em socket real, com a sessão de verdade do portal. Prova a
// query fechada e o cursor conferido antes da rede, uma chamada por visita, o mapa de cada desfecho (a falha nunca vira
// lista vazia), o formulário exato da avaliação, o CSRF antes de tudo, "registrada" só com o 204 e o destino fixo.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { ACCOUNT_ANALYSES_PAGE_ROWS } from "@trampo/contracts/limits";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApiClient, type ApiClient } from "../../src/server/api-client";
import { parsePortalConfig, type PortalConfig } from "../../src/server/config";
import { COOKIE_NAMES, type CookieWrite } from "../../src/server/cookies";
import { createGotrueClient } from "../../src/server/gotrue";
import { HISTORY_POLICY, createHistoryDal, historyPath, safeJobHref, type HistoryDal, type HistoryPageView } from "../../src/server/history";
import { formatBrasilia } from "../../src/server/history-labels";
import { HISTORY_NOTICES, compareSummary, parseHistoryNotice } from "../../src/server/notices";
import { createPortalAuth, type PortalAuth, type Redirect } from "../../src/server/session";
import { createAccessTokenVerifier } from "../../src/server/verifier";
import { historyCursor, startFakeApi, type FakeApi, type FakeApiMode } from "../support/fake-api";
import { GOTRUE_CANARIES, startFakeGotrue, type FakeGotrue } from "../support/fake-gotrue";

const PUBLISHABLE = ["sb", "publishable", "h".repeat(24)].join("_");
const PORTAL = "http://127.0.0.1:3995";
const HISTORICO = `${PORTAL}/conta/analises`;
const URLENCODED = "application/x-www-form-urlencoded";
const OWNER = GOTRUE_CANARIES.userId;
const TOKEN = "aaa.bbb.ccc";
/** O esquema proibido, montado em tempo de execução (o lint barra o literal). */
const SCRIPT = ["java", "script"].join("");
const ID_A = "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b";
const ID_B = "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const KEY_A = "2026-11-15T14:00:00.123456+00:00";

let fake: FakeGotrue;
let api: FakeApi;
let config: PortalConfig;
let auth: PortalAuth;
let client: ApiClient;
let dal: HistoryDal;

beforeAll(async () => {
  fake = await startFakeGotrue({ publishableKey: PUBLISHABLE, allowedRedirects: [`${PORTAL}/auth/retorno`] });
  api = await startFakeApi({
    owner: (token) => (token === TOKEN || fake.issued.some((pair) => pair.accessToken === token) ? OWNER : null),
  });
  config = parsePortalConfig({
    PORTAL_ORIGIN: PORTAL,
    SUPABASE_URL: fake.url.origin,
    SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
    API_ORIGIN: api.url.origin,
    PORTAL_SEAL_KEYS: `h1:${randomBytes(32).toString("base64url")}`,
    PORTAL_SEAL_ACTIVE_KEY: "h1",
  });
});
afterAll(async () => {
  await fake.close();
  await api.close();
});
beforeEach(() => {
  fake.mode = { kind: "normal" };
  fake.hookRefuses = false;
  fake.claims = {};
  fake.expiresIn = 900;
  api.mode = { kind: "normal" };
  api.analyses.length = 0;
  api.feedback.length = 0;
  api.history.clear();
  api.identity.clear();
  api.rawKeys.clear();
  api.foreign.clear();
  api.requests.length = 0;
  fake.requests.length = 0;
  auth = createPortalAuth({
    config,
    gotrue: createGotrueClient({ supabaseUrl: config.supabaseUrl, publishableKey: PUBLISHABLE, timeoutMs: 500 }),
    verifier: createAccessTokenVerifier({ issuer: config.issuer, jwksUrl: config.jwksUrl }),
    now: Date.now,
    defer: () => undefined,
  });
  client = createApiClient({ apiOrigin: config.apiOrigin, timeoutMs: 400 });
  dal = createHistoryDal({ config, auth, api: client });
});

async function login(): Promise<string> {
  const start = await auth.startLogin({ provider: "github", secFetchSite: "same-origin" });
  const flow = start.cookies[0] as CookieWrite;
  const authorize = await fetch(start.location, { redirect: "manual" });
  const search = new URL(authorize.headers.get("location") as string).searchParams;
  const done = await auth.completeLogin({ search, flowCookie: flow.value });
  fake.requests.length = 0;
  api.requests.length = 0;
  return (done.cookies.find((cookie) => cookie.name === COOKIE_NAMES.sessao) as CookieWrite).value;
}

/** Uma análise do simulado, com a data e o id dados. */
const analysis = (id: string, createdAt: string, extra: Partial<{ verdict: string; decisionPath: string; score: number }> = {}) =>
  ({ id, createdAt, decisionPath: "extracao_llm", verdict: "recomendado", score: 72, scoreDetail: null, jobCompany: null, jobTitle: null, jobUrl: null, ...extra }) as (typeof api.analyses)[number];

/** `count` análises com ids crescentes e a mesma data crua a cada 4 (empates de microssegundo na fronteira). */
function plant(count: number): string[] {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    const second = String(Math.floor(index / 4)).padStart(2, "0");
    api.analyses.push(analysis(id, `2026-11-20T10:00:${second}.000Z`));
    api.rawKeys.set(id, `2026-11-20T10:00:${second}.654321+00:00`);
    ids.push(id);
  }
  return ids;
}

const listRequests = () => api.requests.filter((request) => request.method === "GET" && request.url.startsWith("/v1/account/analyses") && !request.url.endsWith("/summary"));
const feedbackPosts = () => api.requests.filter((request) => request.method === "POST" && request.url.endsWith("/feedback"));
const asList = (view: HistoryPageView) => {
  if (view.kind !== "lista") throw new Error(`esperava a lista, veio ${view.kind}`);
  return view;
};

describe("os rótulos e a data (D10.3)", () => {
  it("a data no fuso de Brasília (UTC−03:00 fixo), com o dia e a hora com dois dígitos", () => {
    expect(formatBrasilia("2026-11-15T14:05:00.000Z")).toBe("15/11/2026 às 11:05");
    // A virada do dia em UTC ainda é o dia anterior em Brasília.
    expect(formatBrasilia("2026-01-01T02:30:00.000Z")).toBe("31/12/2025 às 23:30");
    expect(formatBrasilia("2026-03-09T03:00:59.999Z")).toBe("09/03/2026 às 00:00");
  });

  it("os avisos dizem o efeito real (T30): só o registrado promete; o não confirmado nem promete nem nega", () => {
    expect(HISTORY_NOTICES.avaliacao_registrada).toBe("Avaliação registrada.");
    for (const word of ["registrada", "Nada mudou", "nada mudou", "não foi registrada"]) expect(HISTORY_NOTICES.avaliacao_nao_confirmada).not.toContain(word);
    for (const key of ["avaliacao_indisponivel", "avaliacao_recusada"] as const) expect(HISTORY_NOTICES[key]).toContain("Nada mudou.");
    expect(HISTORY_NOTICES.avaliacao_nao_encontrada).toContain("Nada foi registrado.");
  });

  it("o catálogo dos avisos só escolhe texto próprio", () => {
    expect(parseHistoryNotice("avaliacao_registrada")).toBe("avaliacao_registrada");
    for (const value of ["__proto__", "toString", "conta_excluida", "", 1, null, ["avaliacao_registrada"]]) expect(parseHistoryNotice(value)).toBeNull();
    expect(Object.keys(HISTORY_NOTICES).sort()).toEqual([
      "avaliacao_indisponivel",
      "avaliacao_nao_confirmada",
      "avaliacao_nao_encontrada",
      "avaliacao_recusada",
      "avaliacao_registrada",
      "planilha_indisponivel",
    ]);
  });
});

describe("readAnalyses (GET /v1/account/analyses, D10.6)", () => {
  it("200 com a opção ligada: a página revalidada, e o cursor vai na query", async () => {
    api.history.set(OWNER, true);
    plant(ACCOUNT_ANALYSES_PAGE_ROWS + 1);
    const first = await client.readAnalyses(TOKEN, null);
    if (!first.ok) throw new Error("esperava a página");
    expect(first.page.analyses).toHaveLength(ACCOUNT_ANALYSES_PAGE_ROWS);
    expect(first.page.nextCursor).not.toBeNull();
    const second = await client.readAnalyses(TOKEN, first.page.nextCursor);
    expect(second).toEqual({ ok: true, page: expect.objectContaining({ analysisHistory: true, nextCursor: null }) });
    expect(listRequests().map((request) => request.url)).toEqual(["/v1/account/analyses", `/v1/account/analyses?cursor=${first.page.nextCursor as string}`]);
    // A lista fechada de cabeçalhos: o Bearer e o accept, e nada mais do portal.
    const sent = listRequests()[0]?.headers ?? {};
    expect(sent.authorization).toBe(`Bearer ${TOKEN}`);
    expect(sent.accept).toBe("application/json");
    for (const name of ["cookie", "origin", "referer", "x-forwarded-for"]) expect(sent[name]).toBeUndefined();
  });

  it("200 com a opção desligada: a página vazia, como a API a manda", async () => {
    expect(await client.readAnalyses(TOKEN, null)).toEqual({ ok: true, page: { schemaVersion: 1, analysisHistory: false, analyses: [], nextCursor: null } });
  });

  it("o cursor fora da forma e o token fora da forma não saem do portal (PH3)", async () => {
    for (const cursor of ["", "a+b", "a/b", "a=b", "x".repeat(161), "../x", "a b"]) expect(await client.readAnalyses(TOKEN, cursor)).toEqual({ ok: false, reason: "cursor_recusado" });
    expect(await client.readAnalyses("nao-e-jwt", null)).toEqual({ ok: false, reason: "nao_recebido" });
    expect(api.requests).toHaveLength(0);
  });

  it("o 400 da API (o par de dentro fora da forma) é cursor_recusado", async () => {
    api.history.set(OWNER, true);
    expect(await client.readAnalyses(TOKEN, "abc")).toEqual({ ok: false, reason: "cursor_recusado" });
    expect(listRequests()).toHaveLength(1);
  });

  it("o mapa do resto: 401 recusado; 429, 503, 404, 400 sem o código, corpo fora do contrato, prazo, corte e 3xx não recebido", async () => {
    const cases: ReadonlyArray<readonly [FakeApiMode, string]> = [
      [{ kind: "responde", status: 401, code: "NAO_AUTENTICADO" }, "recusado"],
      [{ kind: "responde", status: 401, code: "PROIBIDO" }, "nao_recebido"],
      [{ kind: "responde", status: 400, code: "LIMITE_DE_TAXA" }, "nao_recebido"],
      [{ kind: "responde", status: 429, code: "LIMITE_DE_TAXA", retryAfter: 30 }, "nao_recebido"],
      [{ kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" }, "nao_recebido"],
      [{ kind: "responde", status: 404, code: "PROIBIDO" }, "nao_recebido"],
      [{ kind: "responde", status: 200, body: JSON.stringify({ schemaVersion: 1, analysisHistory: false, analyses: [], nextCursor: "abc" }) }, "nao_recebido"],
      [{ kind: "responde", status: 200, body: "não é json" }, "nao_recebido"],
      [{ kind: "trava" }, "nao_recebido"],
      [{ kind: "corta" }, "nao_recebido"],
      [{ kind: "redireciona", location: "http://127.0.0.1:1/v1/account/analyses" }, "nao_recebido"],
    ];
    for (const [mode, reason] of cases) {
      api.mode = mode;
      expect(await client.readAnalyses(TOKEN, null), JSON.stringify(mode)).toEqual({ ok: false, reason });
    }
  });
});

describe("sendFeedback (POST /v1/analyses/:analysisId/feedback, D10.6)", () => {
  it("204: o caminho pelo id, o corpo exato do contrato, sem Origin", async () => {
    api.analyses.push(analysis(ID_A, "2026-11-15T14:00:00.000Z"));
    expect(await client.sendFeedback(TOKEN, ID_A, { agreement: "discordo", reason: "nota_alta_demais" })).toEqual({ ok: true });
    const [sent] = feedbackPosts();
    expect(sent?.url).toBe(`/v1/analyses/${ID_A}/feedback`);
    expect(JSON.parse(sent?.body as string)).toEqual({ agreement: "discordo", reason: "nota_alta_demais" });
    expect(sent?.headers["content-type"]).toBe("application/json");
    for (const name of ["cookie", "origin", "referer", "x-forwarded-for"]) expect(sent?.headers[name]).toBeUndefined();
    expect(api.feedback).toEqual([expect.objectContaining({ analysisId: ID_A, agreement: "discordo", reason: "nota_alta_demais" })]);
  });

  it("o id fora do UUID, o pedido fora do contrato e o token fora da forma não saem do portal", async () => {
    for (const id of ["", "x", `${ID_A}/../x`, `${ID_A}%2F`, ID_A.slice(1)]) expect(await client.sendFeedback(TOKEN, id, { agreement: "concordo", reason: null })).toEqual({ ok: false, reason: "nao_recebido" });
    const hostile = { agreement: "talvez", reason: null } as unknown as Parameters<ApiClient["sendFeedback"]>[2];
    expect(await client.sendFeedback(TOKEN, ID_A, hostile)).toEqual({ ok: false, reason: "nao_recebido" });
    expect(await client.sendFeedback("nao-e-jwt", ID_A, { agreement: "concordo", reason: null })).toEqual({ ok: false, reason: "nao_recebido" });
    expect(api.requests).toHaveLength(0);
  });

  it("o 404 PROIBIDO é nao_encontrada; o mapa do resto pelo código do corpo (T30)", async () => {
    expect(await client.sendFeedback(TOKEN, ID_B, { agreement: "concordo", reason: null })).toEqual({ ok: false, reason: "nao_encontrada" });
    const cases: ReadonlyArray<readonly [FakeApiMode, string]> = [
      [{ kind: "responde", status: 401, code: "NAO_AUTENTICADO" }, "recusado"],
      [{ kind: "responde", status: 400, code: "PAYLOAD_INVALIDO" }, "nao_recebido"],
      [{ kind: "responde", status: 415, code: "PAYLOAD_INVALIDO" }, "nao_recebido"],
      [{ kind: "responde", status: 413, code: "PAYLOAD_GRANDE_DEMAIS" }, "nao_recebido"],
      [{ kind: "responde", status: 429, code: "LIMITE_DE_TAXA" }, "nao_recebido"],
      [{ kind: "responde", status: 404, code: "SERVICO_INDISPONIVEL" }, "nao_confirmado"],
      [{ kind: "responde", status: 401, code: "PROIBIDO" }, "nao_confirmado"],
      [{ kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" }, "nao_confirmado"],
      [{ kind: "responde", status: 200, body: "{}" }, "nao_confirmado"],
      [{ kind: "trava" }, "nao_confirmado"],
      [{ kind: "corta" }, "nao_confirmado"],
      [{ kind: "redireciona", location: "http://127.0.0.1:1/x" }, "nao_recebido"],
    ];
    for (const [mode, reason] of cases) {
      api.mode = mode;
      expect(await client.sendFeedback(TOKEN, ID_A, { agreement: "concordo", reason: null }), JSON.stringify(mode)).toEqual({ ok: false, reason });
    }
  });

  it("a conexão recusada e o sinal já abortado são nao_recebido", async () => {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const { port } = probe.address() as AddressInfo;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const closed = createApiClient({ apiOrigin: `http://127.0.0.1:${port}`, timeoutMs: 400 });
    expect(await closed.sendFeedback(TOKEN, ID_A, { agreement: "concordo", reason: null })).toEqual({ ok: false, reason: "nao_recebido" });
    expect(await closed.readAnalyses(TOKEN, null)).toEqual({ ok: false, reason: "nao_recebido" });
    expect(await client.sendFeedback(TOKEN, ID_A, { agreement: "concordo", reason: null }, AbortSignal.abort())).toEqual({ ok: false, reason: "nao_recebido" });
    expect(api.requests).toHaveLength(0);
  });
});

describe("a página (D10.2; PH1 a PH6)", () => {
  it("sem sessão: nenhuma chamada à API (PH1)", async () => {
    expect(await dal.page({ sessionCookie: undefined, query: {} })).toEqual({ kind: "sem_sessao" });
    expect(await dal.page({ sessionCookie: "lixo", query: { cursor: "abc" } })).toEqual({ kind: "sem_sessao" });
    expect(api.requests).toHaveLength(0);
  });

  it("a query fechada: outra chave, chave repetida ou cursor fora da forma dão link_invalido, sem rede (PH2, PH3)", async () => {
    const cookie = await login();
    const hostile: ReadonlyArray<Record<string, string | string[] | undefined>> = [
      { pagina: "2" },
      { cursor: "abc", destino: "https://evil.invalid" },
      { cursor: ["abc", "def"] },
      { aviso: ["avaliacao_registrada", "avaliacao_registrada"] },
      { cursor: "a/b" },
      { cursor: "" },
      { cursor: "x".repeat(161) },
    ];
    for (const query of hostile) expect(await dal.page({ sessionCookie: cookie, query }), JSON.stringify(query)).toEqual({ kind: "link_invalido" });
    expect(api.requests).toHaveLength(0);
  });

  it("a DAL confere o cursor sozinha (a 1ª barreira): um cliente que aceitaria tudo nem é chamado", async () => {
    const cookie = await login();
    let calls = 0;
    const lenient = { ...client, readAnalyses: async () => ((calls += 1), { ok: false as const, reason: "nao_recebido" as const }) };
    const strict = createHistoryDal({ config, auth, api: lenient });
    for (const cursor of ["a/b", "", "x".repeat(161)]) expect(await strict.page({ sessionCookie: cookie, query: { cursor } })).toEqual({ kind: "link_invalido" });
    expect(calls).toBe(0);
  });

  it("a opção desligada: só o convite, com o aviso do catálogo", async () => {
    const cookie = await login();
    expect(await dal.page({ sessionCookie: cookie, query: { aviso: "avaliacao_nao_encontrada", cursor: undefined } })).toEqual({ kind: "desligada", notice: "avaliacao_nao_encontrada" });
    expect(listRequests().map((request) => request.url)).toEqual(["/v1/account/analyses"]);
  });

  it("a avaliação dada vira texto: concordo, e discordo sem motivo", async () => {
    const cookie = await login();
    api.history.set(OWNER, true);
    api.analyses.push(analysis(ID_A, "2026-11-15T14:00:00.000Z"), analysis(ID_B, "2026-11-14T14:00:00.000Z"));
    api.feedback.push(
      { analysisId: ID_A, agreement: "concordo", reason: null, updatedAt: "2026-11-15T15:00:00.000Z" },
      { analysisId: ID_B, agreement: "discordo", reason: null, updatedAt: "2026-11-14T15:00:00.000Z" },
    );
    const view = asList(await dal.page({ sessionCookie: cookie, query: {} }));
    expect(view.rows.map((row) => row.avaliacao)).toEqual([
      { acordo: "concordo", texto: "Você concordou com a nota" },
      { acordo: "discordo", texto: "Você discordou da nota" },
    ]);
  });

  it("a lista: a data em Brasília, os rótulos, a avaliação dada e o código; uma chamada por visita (PH4, PH6)", async () => {
    const cookie = await login();
    api.history.set(OWNER, true);
    api.analyses.push(
      analysis(ID_A, "2026-11-15T14:00:00.123Z", { verdict: "altamente_recomendado", decisionPath: "triagem_deterministica", score: 91 }),
      analysis(ID_B, "2026-11-14T02:30:00.000Z", { verdict: "foge", decisionPath: "fallback_deterministico", score: 12 }),
    );
    api.rawKeys.set(ID_A, KEY_A);
    api.feedback.push({ analysisId: ID_B, agreement: "discordo", reason: "veredito_errado", updatedAt: "2026-11-14T03:00:00.000Z" });
    const view = asList(await dal.page({ sessionCookie: cookie, query: { aviso: "desconhecido" } }));
    expect(view).toEqual({
      kind: "lista",
      notice: null,
      cursor: null,
      nextCursor: null,
      filter: { verdict: null, search: null },
      rows: [
        {
          id: ID_A,
          quando: "15/11/2026 às 11:00",
          nota: 91,
          faixa: "altamente_recomendado",
          veredito: "Altamente recomendada",
          caminho: "Pelos seus critérios eliminatórios, sem IA",
          cargo: null,
          empresa: null,
          link: null,
          detalhe: [],
          avaliacao: null,
        },
        {
          id: ID_B,
          quando: "13/11/2026 às 23:30",
          nota: 12,
          faixa: "foge",
          veredito: "Foge dos seus critérios",
          caminho: "Só com a leitura automática (a IA não estava disponível)",
          cargo: null,
          empresa: null,
          link: null,
          detalhe: [],
          avaliacao: { acordo: "discordo", texto: "Você discordou da nota: O veredito não combina com a vaga" },
        },
      ],
    });
    expect(listRequests()).toHaveLength(1);
  });

  it("a identificação e o detalhe da nota (ADR-037): o que veio do contrato, com os rótulos do catálogo", async () => {
    const cookie = await login();
    api.history.set(OWNER, true);
    api.analyses.push({
      ...analysis(ID_A, "2026-11-15T14:00:00.000Z"),
      jobTitle: "Pessoa Desenvolvedora",
      jobCompany: "Acme & Filhos",
      jobUrl: "https://www.linkedin.com/jobs/view/4012345678/",
      scoreDetail: [
        { dimension: "stack", outcome: "atende_parcialmente", importance: "ponderado" },
        { dimension: "salario", outcome: "nao_informado", importance: "obrigatorio" },
      ],
    });
    const [row] = asList(await dal.page({ sessionCookie: cookie, query: {} })).rows;
    expect([row?.cargo, row?.empresa, row?.link]).toEqual(["Pessoa Desenvolvedora", "Acme & Filhos", "https://www.linkedin.com/jobs/view/4012345678/"]);
    expect(row?.detalhe).toEqual([
      { dimensao: "Tecnologias", resultado: "Atende em parte", peso: "conta na nota", tom: "atende_parcialmente" },
      { dimensao: "Salário", resultado: "Não informado", peso: "obrigatório", tom: "nao_informado" },
    ]);
  });

  it("uma URL fora da forma na resposta derruba a leitura no contrato; a DAL ainda confere sozinha antes do href (T73)", async () => {
    const cookie = await login();
    api.history.set(OWNER, true);
    api.analyses.push({ ...analysis(ID_A, "2026-11-15T14:00:00.000Z"), jobUrl: `${SCRIPT}:alert(1)` });
    expect(await dal.page({ sessionCookie: cookie, query: {} })).toEqual({ kind: "indisponivel", notice: null });
    const item = { ...analysis(ID_A, "2026-11-15T14:00:00.000Z"), feedback: null, jobTitle: "Dev", jobUrl: `${SCRIPT}:alert(1)` };
    const open = createHistoryDal({ config, auth, api: { ...client, readAnalyses: async () => ({ ok: true, page: { schemaVersion: 1, analysisHistory: true, analyses: [item], nextCursor: null } }) } });
    const [row] = asList(await open.page({ sessionCookie: cookie, query: {} })).rows;
    expect([row?.cargo, row?.link]).toEqual(["Dev", null]);
  });

  it("safeJobHref: só o https sem usuário, porta, query nem fragmento", () => {
    for (const url of ["https://www.linkedin.com/jobs/view/1/", "https://acme.gupy.io/jobs/1", "https://vagas.solides.com.br/vaga/1"]) expect(safeJobHref(url)).toBe(url);
    const at = "@";
    for (const url of [
      null, "", "/conta", "//evil.example/x", "http://acme.gupy.io/jobs/1", `${SCRIPT}:alert(1)`, "data:text/html,x", `https://u${at}acme.gupy.io/jobs/1`,
      "https://acme.gupy.io:8443/jobs/1", "https://acme.gupy.io/jobs/1?x=1", "https://acme.gupy.io/jobs/1#x", " https://acme.gupy.io/jobs/1", "https://acme.gupy.io/a/../jobs/1", "HTTPS://acme.gupy.io/jobs/1",
    ]) expect(safeJobHref(url), String(url)).toBeNull();
  });

  it("a página cheia no pior caso do contrato cabe no teto da leitura", async () => {
    const cookie = await login();
    api.history.set(OWNER, true);
    const dimensions = ["stack", "modelo_trabalho", "senioridade", "contrato", "salario", "localizacao", "idiomas", "beneficios", "red_flags"] as const;
    for (const id of plant(ACCOUNT_ANALYSES_PAGE_ROWS + 1)) {
      const row = api.analyses.find((entry) => entry.id === id) as (typeof api.analyses)[number];
      Object.assign(row, {
        jobTitle: "\u{1F600}".repeat(160),
        jobCompany: "\u{1F600}".repeat(120),
        jobUrl: `https://${"a".repeat(63)}.vagas.solides.com.br/vaga/${"1".repeat(20)}`,
        scoreDetail: dimensions.map((dimension) => ({ dimension, outcome: "atende_parcialmente", importance: "eliminatorio" })),
      });
    }
    expect(asList(await dal.page({ sessionCookie: cookie, query: {} })).rows).toHaveLength(ACCOUNT_ANALYSES_PAGE_ROWS);
  });

  it("a paginação: a próxima pelo cursor da resposta, e a última sem próxima; o cursor da página fica na vista", async () => {
    const cookie = await login();
    api.history.set(OWNER, true);
    const ids = plant(ACCOUNT_ANALYSES_PAGE_ROWS * 2 + 3);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let index = 0; index < 3; index += 1) {
      const view = asList(await dal.page({ sessionCookie: cookie, query: cursor === null ? {} : { cursor } }));
      expect(view.cursor).toBe(cursor);
      seen.push(...view.rows.map((row) => row.id));
      cursor = view.nextCursor;
    }
    expect(cursor).toBeNull();
    // Sem repetição nem buraco, na ordem do banco (a data crua e, no empate, o id), com empates na fronteira.
    expect(seen).toEqual([...ids].reverse());
    expect(listRequests()).toHaveLength(3);
  });

  it("o 400 da API (o par de dentro) é link_invalido; 401, 429, 503, prazo e corpo fora do contrato são indisponível (PH5)", async () => {
    const cookie = await login();
    api.history.set(OWNER, true);
    const forged = Buffer.from(JSON.stringify(["2026-11-20T10:00:00+00:00", "nao-e-uuid"])).toString("base64url");
    expect(await dal.page({ sessionCookie: cookie, query: { cursor: forged } })).toEqual({ kind: "link_invalido" });
    const modes: FakeApiMode[] = [
      { kind: "responde", status: 401, code: "NAO_AUTENTICADO" },
      { kind: "responde", status: 429, code: "LIMITE_DE_TAXA" },
      { kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" },
      { kind: "responde", status: 200, body: JSON.stringify({ schemaVersion: 1, analysisHistory: true, analyses: [{}], nextCursor: null }) },
      { kind: "trava" },
    ];
    for (const mode of modes) {
      api.mode = mode;
      expect(await dal.page({ sessionCookie: cookie, query: { aviso: "avaliacao_registrada" } }), JSON.stringify(mode)).toEqual({ kind: "indisponivel", notice: "avaliacao_registrada" });
    }
    // Nenhum pedido a mais: a página nunca tenta de novo, nem renova a sessão.
    expect(listRequests()).toHaveLength(modes.length + 1);
    expect(fake.requests.filter((request) => request.url.startsWith("/auth/v1/token"))).toHaveLength(0);
  });
});

const stream = (text: string): ReadableStream<Uint8Array> => new Response(text).body as ReadableStream<Uint8Array>;
const form = (pairs: ReadonlyArray<readonly [string, string]>): ReadableStream<Uint8Array> => stream(new URLSearchParams(pairs.map(([key, value]) => [key, value])).toString());
const allowed = { origin: PORTAL as string | null, secFetchSite: "same-origin" as string | null };
const rate = (sessionCookie: string | undefined, pairs: ReadonlyArray<readonly [string, string]>, over: Partial<typeof allowed & { contentType: string | null }> = {}) =>
  dal.rate({ ...allowed, contentType: URLENCODED, ...over, body: form(pairs), sessionCookie });
const asRedirect = (result: Awaited<ReturnType<HistoryDal["rate"]>>): Redirect => {
  if (result.kind !== "redirect") throw new Error(`esperava um redirecionamento, veio ${result.kind}`);
  return result;
};
const CURSOR = historyCursor(KEY_A, ID_A);

describe("a avaliação (D10.5; PH7 a PH11)", () => {
  it("o CSRF antes de tudo: sem o Origin exato ou sem same-origin, 403 sem ler o corpo e sem rede (PH7)", async () => {
    const cookie = await login();
    const cases: ReadonlyArray<typeof allowed> = [
      { origin: null, secFetchSite: "same-origin" },
      { origin: "https://evil.invalid", secFetchSite: "same-origin" },
      { origin: "null", secFetchSite: "same-origin" },
      { origin: `${PORTAL}/`, secFetchSite: "same-origin" },
      { origin: PORTAL, secFetchSite: null },
      { origin: PORTAL, secFetchSite: "same-site" },
      { origin: PORTAL, secFetchSite: "cross-site" },
      { origin: PORTAL, secFetchSite: "none" },
    ];
    for (const csrf of cases) {
      const body = form([["analise", ID_A], ["acordo", "concordo"]]);
      expect(await dal.rate({ ...csrf, contentType: URLENCODED, body, sessionCookie: cookie }), JSON.stringify(csrf)).toEqual({ kind: "forbidden" });
      // O corpo nem foi lido.
      expect(body.locked).toBe(false);
    }
    expect(api.requests).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
  });

  it("concordo: um POST na API com o corpo exato, e a volta à mesma página com o aviso (PH10, PH11)", async () => {
    const cookie = await login();
    api.analyses.push(analysis(ID_A, "2026-11-15T14:00:00.000Z"));
    const done = asRedirect(await rate(cookie, [["analise", ID_A], ["acordo", "concordo"], ["cursor", CURSOR]]));
    expect(done.location).toBe(`${HISTORICO}?aviso=avaliacao_registrada&cursor=${CURSOR}`);
    expect(feedbackPosts().map((request) => [request.url, request.body])).toEqual([[`/v1/analyses/${ID_A}/feedback`, JSON.stringify({ agreement: "concordo", reason: null })]]);
  });

  it("discordo: com o motivo da lista, ou sem motivo (nenhum vira null); a volta sem cursor na 1ª página", async () => {
    const cookie = await login();
    api.analyses.push(analysis(ID_A, "2026-11-15T14:00:00.000Z"));
    expect(asRedirect(await rate(cookie, [["analise", ID_A], ["acordo", "discordo"], ["motivo", "fato_extraido_errado"]])).location).toBe(`${HISTORICO}?aviso=avaliacao_registrada`);
    expect(asRedirect(await rate(cookie, [["analise", ID_A], ["acordo", "discordo"], ["motivo", HISTORY_POLICY.noReason]])).location).toBe(`${HISTORICO}?aviso=avaliacao_registrada`);
    expect(feedbackPosts().map((request) => JSON.parse(request.body) as unknown)).toEqual([
      { agreement: "discordo", reason: "fato_extraido_errado" },
      { agreement: "discordo", reason: null },
    ]);
  });

  it("o formulário fora do exato volta ao começo com avaliacao_recusada, sem rede e sem sessão (PH8)", async () => {
    const cookie = await login();
    const refused: ReadonlyArray<ReadonlyArray<readonly [string, string]>> = [
      [],
      [["analise", ID_A]],
      [["acordo", "concordo"]],
      [["analise", ID_A], ["acordo", "talvez"]],
      [["analise", ID_A], ["acordo", "concordo"], ["motivo", "nota_alta_demais"]],
      [["analise", ID_A], ["acordo", "concordo"], ["motivo", HISTORY_POLICY.noReason]],
      [["analise", ID_A], ["acordo", "discordo"]],
      [["analise", ID_A], ["acordo", "discordo"], ["motivo", "porque sim"]],
      [["analise", ID_A], ["acordo", "discordo"], ["motivo", "__proto__"]],
      [["analise", ID_A], ["acordo", "concordo"], ["acordo", "concordo"]],
      [["analise", ID_A], ["analise", ID_B], ["acordo", "concordo"]],
      [["analise", ID_A], ["acordo", "concordo"], ["usuario", OWNER]],
      [["analise", ID_A], ["acordo", "concordo"], ["cursor", "a/b"]],
      [["analise", ID_A], ["acordo", "concordo"], ["cursor", CURSOR], ["cursor", CURSOR]],
      [["analise", "nao-e-uuid"], ["acordo", "concordo"]],
      [["analise", `${ID_A}/../x`], ["acordo", "concordo"]],
      [["analise", ID_A], ["acordo", "concordo"], ["destino", "https://evil.invalid"]],
    ];
    for (const pairs of refused) {
      expect(asRedirect(await rate(cookie, pairs)).location, JSON.stringify(pairs)).toBe(`${HISTORICO}?aviso=avaliacao_recusada`);
    }
    // Outro tipo de corpo e o corpo acima do teto.
    expect(asRedirect(await rate(cookie, [["analise", ID_A], ["acordo", "concordo"]], { contentType: "application/json" })).location).toBe(`${HISTORICO}?aviso=avaliacao_recusada`);
    const big: Array<readonly [string, string]> = [["analise", ID_A], ["acordo", "concordo"], ["cursor", "x".repeat(HISTORY_POLICY.rateBodyMaxBytes)]];
    expect(asRedirect(await rate(cookie, big)).location).toBe(`${HISTORICO}?aviso=avaliacao_recusada`);
    expect(api.requests).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
  });

  it("sem sessão: a página inicial, sem rede", async () => {
    expect(asRedirect(await rate(undefined, [["analise", ID_A], ["acordo", "concordo"]])).location).toBe(`${PORTAL}/`);
    expect(api.requests).toHaveLength(0);
  });

  it("a análise que não está mais guardada: aviso próprio, e o mapa do resto (PH10)", async () => {
    const cookie = await login();
    expect(asRedirect(await rate(cookie, [["analise", ID_B], ["acordo", "concordo"]])).location).toBe(`${HISTORICO}?aviso=avaliacao_nao_encontrada`);
    const cases: ReadonlyArray<readonly [FakeApiMode, string]> = [
      [{ kind: "responde", status: 429, code: "LIMITE_DE_TAXA" }, "avaliacao_indisponivel"],
      [{ kind: "responde", status: 400, code: "PAYLOAD_INVALIDO" }, "avaliacao_indisponivel"],
      [{ kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" }, "avaliacao_nao_confirmada"],
      [{ kind: "trava" }, "avaliacao_nao_confirmada"],
    ];
    for (const [mode, notice] of cases) {
      api.mode = mode;
      expect(asRedirect(await rate(cookie, [["analise", ID_A], ["acordo", "concordo"], ["cursor", CURSOR]])).location, JSON.stringify(mode)).toBe(`${HISTORICO}?aviso=${notice}&cursor=${CURSOR}`);
    }
    // Um POST por clique, nunca uma nova tentativa.
    expect(feedbackPosts()).toHaveLength(cases.length + 1);
  });

  it("o 401 da API: a renovação forçada decide, e o pedido não se repete (PH10)", async () => {
    const cookie = await login();
    api.mode = { kind: "responde", status: 401, code: "NAO_AUTENTICADO" };
    const renewed = asRedirect(await rate(cookie, [["analise", ID_A], ["acordo", "concordo"]]));
    expect(renewed.location).toBe(`${HISTORICO}?aviso=avaliacao_indisponivel`);
    expect(renewed.cookies.map((written) => written.name)).toEqual([COOKIE_NAMES.sessao]);
    expect(feedbackPosts()).toHaveLength(1);
    fake.hookRefuses = true;
    const refused = asRedirect(await rate(renewed.cookies[0]?.value, [["analise", ID_A], ["acordo", "concordo"]]));
    expect(refused.location).toBe(`${PORTAL}/?aviso=sessao_expirada`);
    expect(refused.cookies).toEqual([{ name: COOKIE_NAMES.sessao, value: "", maxAge: 0 }]);
    expect(feedbackPosts()).toHaveLength(2);
  });

  it("o 401 da API e o GoTrue fora na renovação forçada: indisponível, com o cookie de antes (T30)", async () => {
    const cookie = await login();
    api.mode = { kind: "responde", status: 401, code: "NAO_AUTENTICADO" };
    fake.mode = { kind: "responde", status: 503, body: "" };
    expect(await rate(cookie, [["analise", ID_A], ["acordo", "concordo"], ["cursor", CURSOR]])).toEqual({
      kind: "redirect",
      location: `${HISTORICO}?aviso=avaliacao_indisponivel&cursor=${CURSOR}`,
      cookies: [],
    });
    expect(feedbackPosts()).toHaveLength(1);
  });

  it("o GoTrue fora na renovação da gravação: avaliacao_indisponivel, sem chamar a API", async () => {
    fake.expiresIn = 30;
    const short = await login();
    fake.mode = { kind: "responde", status: 503, body: "" };
    expect(asRedirect(await rate(short, [["analise", ID_A], ["acordo", "concordo"]])).location).toBe(`${HISTORICO}?aviso=avaliacao_indisponivel`);
    expect(feedbackPosts()).toHaveLength(0);
  });
});

describe("os filtros (ADR-040 D1)", () => {
  const NONE = { verdict: null, search: null };
  const plantJobs = () => {
    api.history.set(OWNER, true);
    api.analyses.push(
      { ...analysis(ID_A, "2026-11-15T14:00:00.000Z", { verdict: "foge" }), jobTitle: "Dev Python", jobCompany: "Acme" },
      { ...analysis(ID_B, "2026-11-15T15:00:00.000Z"), jobTitle: "Suporte N2", jobCompany: "Beta" },
    );
  };

  it("o veredito e a busca normalizada vão à API, e a vista os devolve para a tela e os links", async () => {
    const cookie = await login();
    plantJobs();
    const view = asList(await dal.page({ sessionCookie: cookie, query: { veredito: "foge", busca: "  dev \t PYTHON " } }));
    expect(view.rows.map((row) => row.id)).toEqual([ID_A]);
    expect(view.filter).toEqual({ verdict: "foge", search: "dev PYTHON" });
    expect(listRequests().map((request) => request.url)).toEqual(["/v1/account/analyses?verdict=foge&q=dev+PYTHON"]);
  });

  it("os campos vazios do formulário são sem filtro", async () => {
    const cookie = await login();
    plantJobs();
    const view = asList(await dal.page({ sessionCookie: cookie, query: { veredito: "", busca: "   " } }));
    expect([view.rows.length, view.filter]).toEqual([2, NONE]);
    expect(listRequests().map((request) => request.url)).toEqual(["/v1/account/analyses"]);
  });

  it("o veredito fora do enum ou repetido é link_invalido; a busca que não serve é busca_invalida; nada vai à rede", async () => {
    const cookie = await login();
    for (const query of [{ veredito: "otimo" }, { veredito: "constructor" }, { veredito: ["foge", "foge"] }, { busca: ["ab", "cd"] }, { q: "dev" }]) {
      expect(await dal.page({ sessionCookie: cookie, query })).toEqual({ kind: "link_invalido" });
    }
    for (const busca of ["a", "a".repeat(61), "a\u200Bb"]) {
      expect(await dal.page({ sessionCookie: cookie, query: { busca, veredito: "foge" } })).toEqual({ kind: "busca_invalida", notice: null, filter: { verdict: "foge", search: null } });
    }
    expect(api.requests).toHaveLength(0);
  });

  it("historyPath: na ordem fixa e com tudo codificado", () => {
    expect(historyPath({})).toBe("/conta/analises");
    expect(historyPath({ notice: "avaliacao_registrada", cursor: "abc", filter: { verdict: "foge", search: 'a&b="c"#' } })).toBe("/conta/analises?aviso=avaliacao_registrada&cursor=abc&veredito=foge&busca=a%26b%3D%22c%22%23");
  });

  it("a avaliação volta à mesma página com os mesmos filtros; um filtro adulterado recusa o formulário", async () => {
    const cookie = await login();
    plantJobs();
    const rate = (extra: Record<string, string>) =>
      dal.rate({
        origin: PORTAL,
        secFetchSite: "same-origin",
        contentType: URLENCODED,
        body: new Blob([new URLSearchParams({ analise: ID_A, acordo: "concordo", ...extra }).toString()]).stream(),
        sessionCookie: cookie,
      });
    expect(await rate({ veredito: "foge", busca: "é".repeat(60) })).toMatchObject({ location: `${HISTORICO}?aviso=avaliacao_registrada&veredito=foge&busca=${"%C3%A9".repeat(60)}` });
    // O pior caso da busca (4 bytes por caractere, codificados) cabe no teto do corpo.
    expect(await rate({ veredito: "altamente_recomendado", busca: "😀".repeat(60), cursor: "a".repeat(160) })).toMatchObject({ location: expect.stringContaining("aviso=avaliacao_registrada") });
    api.requests.length = 0;
    for (const bad of [{ veredito: "otimo" }, { busca: "a" }]) expect(await rate(bad)).toMatchObject({ location: `${HISTORICO}?aviso=avaliacao_recusada` });
    expect(api.requests).toHaveLength(0);
  });
});

describe("o painel (ADR-040 D2)", () => {
  type Detail = NonNullable<(typeof api.analyses)[number]["scoreDetail"]>;
  const detail = (...rows: Array<[Detail[number]["dimension"], Detail[number]["outcome"]]>): Detail => rows.map(([dimension, outcome]) => ({ dimension, outcome, importance: "ponderado" }));

  it("os números e os três critérios de cada lista, com o empate na ordem do catálogo; uma chamada", async () => {
    const cookie = await login();
    api.history.set(OWNER, true);
    api.analyses.push(
      { ...analysis(ID_A, "2026-11-15T14:00:00.000Z", { verdict: "altamente_recomendado", score: 90 }), scoreDetail: detail(["beneficios", "nao_atende"], ["salario", "nao_atende"], ["stack", "nao_atende"], ["idiomas", "nao_informado"]) },
      { ...analysis(ID_B, "2026-11-15T15:00:00.000Z", { score: 71 }), scoreDetail: detail(["contrato", "nao_atende"], ["salario", "nao_atende"], ["stack", "atende"]) },
    );
    expect(await dal.overview(cookie)).toEqual({
      kind: "resumo",
      total: 2,
      cortado: false,
      media: 81,
      altamente: 1,
      recomendadas: 1,
      faltaram: [{ dimensao: "Salário", vezes: 2 }, { dimensao: "Tecnologias", vezes: 1 }, { dimensao: "Contrato", vezes: 1 }],
      naoInformados: [{ dimensao: "Idiomas", vezes: 1 }],
    });
    expect(api.requests.map((request) => `${request.method} ${request.url}`)).toEqual(["GET /v1/account/analyses/summary"]);
  });

  it("desligado, vazio e sem sessão", async () => {
    const cookie = await login();
    expect(await dal.overview(cookie)).toEqual({ kind: "desligado" });
    api.history.set(OWNER, true);
    expect(await dal.overview(cookie)).toEqual({ kind: "vazio" });
    api.requests.length = 0;
    expect(await dal.overview(undefined)).toEqual({ kind: "sem_sessao" });
    expect(api.requests).toHaveLength(0);
  });

  it("a falha é indisponível, nunca zero: o mapa do cliente", async () => {
    const cookie = await login();
    const empty = { schemaVersion: 1, analysisHistory: true, total: 0, truncated: false, averageScore: null, verdicts: { altamente_recomendado: 0, recomendado: 0, neutro: 0, baixo_alinhamento: 0, foge: 0 }, dimensions: [] };
    const reply = async (status: number, body: string, type = "application/json") => {
      const server = createServer((_request, response) => {
        response.writeHead(status, { "content-type": type });
        response.end(body);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const at = createApiClient({ apiOrigin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, timeoutMs: 1_000 });
      const read = await at.readSummary(TOKEN);
      const view = await createHistoryDal({ config, auth, api: at }).overview(cookie);
      await new Promise((resolve) => server.close(resolve));
      return [read, view.kind];
    };
    expect(await reply(200, JSON.stringify(empty))).toEqual([{ ok: true, summary: empty }, "vazio"]);
    const lost = [{ ok: false, reason: "nao_recebido" }, "indisponivel"];
    expect(await reply(200, JSON.stringify({ ...empty, total: 3 }))).toEqual(lost);
    expect(await reply(200, "{")).toEqual(lost);
    expect(await reply(404, JSON.stringify({ code: "PROIBIDO" }))).toEqual(lost);
    expect(await reply(503, "")).toEqual(lost);
    expect(await client.readSummary("fora da forma")).toEqual(lost[0]);
    // A resposta 200 que cai no meio do corpo também é "não recebido".
    const cut = new ReadableStream({ pull: (controller) => controller.error(new Error("corte")) });
    const real = globalThis.fetch;
    globalThis.fetch = () => Promise.resolve(new Response(cut, { status: 200, headers: { "content-type": "application/json" } }));
    try {
      expect(await client.readSummary(TOKEN)).toEqual(lost[0]);
    } finally {
      globalThis.fetch = real;
    }
    expect(await createApiClient({ apiOrigin: "http://127.0.0.1:1", timeoutMs: 1_000 }).readSummary(TOKEN)).toEqual(lost[0]);
    expect(await client.readSummary("xxx.yyy.zzz")).toEqual({ ok: false, reason: "recusado" });
  });
});

describe("comparar duas análises (ADR-040 D6)", () => {
  const COMPARE = "/v1/account/analyses/pair";
  const DETAIL_A = [
    { dimension: "stack", outcome: "atende", importance: "ponderado" },
    { dimension: "salario", outcome: "nao_atende", importance: "ponderado" },
    { dimension: "contrato", outcome: "atende", importance: "ponderado" },
  ] as const;
  const DETAIL_B = [
    { dimension: "stack", outcome: "atende", importance: "obrigatorio" },
    { dimension: "salario", outcome: "atende", importance: "ponderado" },
    { dimension: "contrato", outcome: "atende", importance: "ponderado" },
    { dimension: "idiomas", outcome: "nao_informado", importance: "ignorar" },
  ] as const;
  const plantPair = () =>
    api.analyses.push(
      { ...analysis(ID_A, "2026-11-15T14:00:00.000Z", { score: 61, verdict: "neutro" }), jobTitle: "Dev", scoreDetail: [...DETAIL_A] },
      { ...analysis(ID_B, "2026-11-16T14:00:00.000Z", { score: 84 }), scoreDetail: [...DETAIL_B] },
    );
  const compare = (cookie: string | undefined, analise?: string | string[]) => dal.compare({ sessionCookie: cookie, query: { analise } });

  it("as duas na ordem escolhida, a diferença da nota e cada critério na ordem do catálogo; uma chamada", async () => {
    const cookie = await login();
    api.history.set(OWNER, true);
    plantPair();
    const view = await compare(cookie, [ID_A, ID_B]);
    if (view.kind !== "comparacao") throw new Error(view.kind);
    expect([view.vagas.map((row) => row.id), view.vagas[0].cargo, view.diferenca]).toEqual([[ID_A, ID_B], "Dev", -23]);
    expect(view.criterios.map((line) => [line.dimensao, line.lados.map((value) => value?.resultado ?? null), line.difere])).toEqual([
      ["Tecnologias", ["Atende", "Atende"], true],
      ["Contrato", ["Atende", "Atende"], false],
      ["Salário", ["Não atende", "Atende"], true],
      ["Idiomas", [null, "Não informado"], false],
    ]);
    expect(view.criterios[0]?.lados.map((value) => value?.peso)).toEqual(["conta na nota", "obrigatório"]);
    expect(api.requests.map((request) => request.url)).toEqual([`${COMPARE}?a=${ID_A}&b=${ID_B}`]);
    const swapped = await compare(cookie, [ID_B, ID_A]);
    expect(swapped).toMatchObject({ kind: "comparacao", diferenca: 23 });
  });

  it("0, 1 ou 3 vagas: a orientação, sem chamar a API; a repetida conta uma vez", async () => {
    const cookie = await login();
    const cases: ReadonlyArray<readonly [string | string[] | undefined, number]> = [
      [undefined, 0], ["", 0], [ID_A, 1], [[ID_A, ID_A.toUpperCase()], 1], [[ID_A, ""], 1], [[ID_A, ID_B, "11111111-2222-4333-8444-555555555555"], 3],
    ];
    for (const [analise, quantas] of cases) expect(await compare(cookie, analise), JSON.stringify(analise)).toEqual({ kind: "escolha", quantas });
    expect(api.requests).toHaveLength(0);
  });

  it("o de outra conta, o apagado, o inventado e o fora da forma: a mesma vista, sem dizer qual", async () => {
    const cookie = await login();
    api.history.set(OWNER, true);
    plantPair();
    api.foreign.add(ID_B);
    const missing = "11111111-2222-4333-8444-555555555555";
    for (const pair of [[ID_A, ID_B], [ID_B, ID_A], [ID_A, missing], [missing, ID_B], [ID_A, "x"], [ID_A, `${ID_B})`]]) expect(await compare(cookie, pair), pair.join()).toEqual({ kind: "nao_encontrada" });
    expect(api.requests).toHaveLength(4);
  });

  it("sem sessão, desligado e a API fora: cada um o seu; a falha nunca vira \"não encontrada\"", async () => {
    expect(await compare(undefined, [ID_A, ID_B])).toEqual({ kind: "sem_sessao" });
    const cookie = await login();
    expect(await compare(cookie, [ID_A, ID_B])).toEqual({ kind: "desligada" });
    api.mode = { kind: "responde", status: 503, code: "SERVICO_INDISPONIVEL" };
    expect(await compare(cookie, [ID_A, ID_B])).toEqual({ kind: "indisponivel" });
  });

  it("readPair: só dois UUID diferentes saem do portal, e o mapa das falhas", async () => {
    for (const ids of [[ID_A, ID_A], [ID_A, "x"], ["", ID_B]] as const) expect(await client.readPair(TOKEN, ids)).toEqual({ ok: false, reason: "nao_recebido" });
    expect(await client.readPair("nao-e-jwt", [ID_A, ID_B])).toEqual({ ok: false, reason: "nao_recebido" });
    expect(api.requests).toHaveLength(0);
    const cases: ReadonlyArray<readonly [FakeApiMode, string]> = [
      [{ kind: "responde", status: 401, code: "NAO_AUTENTICADO" }, "recusado"],
      [{ kind: "responde", status: 401, code: "PROIBIDO" }, "nao_recebido"],
      [{ kind: "responde", status: 404, code: "PROIBIDO" }, "nao_recebido"],
      [{ kind: "responde", status: 200, body: JSON.stringify({ schemaVersion: 1, analysisHistory: true, pair: [null, null] }) }, "nao_recebido"],
      [{ kind: "corta" }, "nao_recebido"],
      [{ kind: "redireciona", location: "http://127.0.0.1:1/x" }, "nao_recebido"],
    ];
    for (const [mode, reason] of cases) {
      api.mode = mode;
      expect(await client.readPair(TOKEN, [ID_A, ID_B]), JSON.stringify(mode)).toEqual({ ok: false, reason });
    }
  });

  it("a frase da diferença", () => {
    expect([0, 1, -1, 23].map(compareSummary)).toEqual(["As duas têm a mesma nota.", "A Vaga 1 tem 1 ponto a mais.", "A Vaga 2 tem 1 ponto a mais.", "A Vaga 1 tem 23 pontos a mais."]);
  });
});
