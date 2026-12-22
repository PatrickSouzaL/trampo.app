// API do Trampo simulada em socket real (127.0.0.1) para o portal (ADR-028 §4.2): só o `GET` e o `PUT /v1/criteria`,
// com a borda que importa ao portal (ADR-021 D2, D7 e D8.1; ADR-007 D6). Reescrita aqui: o portal não importa a API.
//
// - Bearer conferido pelo `owner` dado pelo teste (os access emitidos pelo GoTrue simulado); sem ele, 401
//   `NAO_AUTENTICADO` com `WWW-Authenticate`, antes de ler o corpo (A3);
// - `GET`: 200 com a linha do dono, ou 409 `CRITERIOS_NAO_CONFIGURADOS`;
// - `PUT`: 415 sem `application/json`, 413 acima de 16.384 bytes, 400 fora do `UserCriteriaSchema` e 204 gravando;
// - toda resposta com `Cache-Control: no-store` e o corpo de erro do `ApiErrorSchema` (4 chaves, texto fixo);
// - a conta (ADR-029 D3 e D4): `GET /v1/account/export` monta o documento do contrato com a linha do dono e as listas
//   de `analyses` e `feedback`; `POST /v1/account/delete` exige `application/json`, até 256 bytes e o corpo exato do
//   contrato (senão 415, 413 ou 400), responde 403 `PROIBIDO` com `deleteResult` em `login_antigo` e, no 204, apaga a
//   linha do dono e registra o dono em `deletions`;
// - a opção do histórico (ADR-031 §7.2 D6.5): `GET /v1/account/settings` devolve as duas opções do dono (sem
//   valor = desligada); `PUT /v1/account/analysis-history` exige `application/json`, até 64 bytes e o
//   `AnalysisHistoryRequestSchema` (senão 415, 413 ou 400) e responde 204; desligar apaga as listas da exportação;
// - o histórico (ADR-031 §7.9): `GET /v1/account/analyses` com a query estrita (o `cursor`, o `verdict` e a busca `q`; outra chave, 400), o
//   cursor como a API real o escreve (o base64url canônico do par `[chave crua, id]`; fora da forma, 400), a opção
//   desligada com a lista vazia, e páginas de 20 da mais nova para a mais velha (a 21ª só diz que há próxima). A
//   chave crua de cada análise é `rawKeys` (o valor do Postgres, com microssegundos) ou, sem ela, o `createdAt`;
// - a avaliação (ADR-031 D4): `POST /v1/analyses/:analysisId/feedback` com o id pelo UUID (senão 400), 415, 413
//   acima de 256 bytes, 400 fora do `AnalysisFeedbackRequestSchema`, o mesmo 404 `PROIBIDO` para a análise que não
//   existe (sem oráculo) e 204 gravando (o upsert por análise);
// - os modos `responde`, `trava`, `lento`, `corta` e `redireciona` agem depois da borda, como os do GoTrue simulado;
// - cada pedido fica registrado com os cabeçalhos (a lista fechada do portal, condição 2).
import { randomUUID } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** O e-mail da identidade na exportação simulada (F1-PORTAL-05), montado em tempo de execução. */
export const FAKE_API_EMAIL = ["dono", "exemplo.invalid"].join("@");

import { AccountAnalysesPairQuerySchema, AccountAnalysesQuerySchema, AccountDeleteRequestSchema, AnalysisHistoryRequestSchema, JobIdentityConsentRequestSchema, type AccountAnalysesQuery, type ExportedAnalysis, type ExportedFeedback } from "@trampo/contracts/account";
import { AnalysisFeedbackParamsSchema, AnalysisFeedbackRequestSchema } from "@trampo/contracts/api";
import {
  ACCOUNT_ANALYSES_PAGE_ROWS,
  ACCOUNT_ANALYSIS_HISTORY_BODY_MAX_BYTES,
  ACCOUNT_DELETE_BODY_MAX_BYTES,
  ANALYSIS_FEEDBACK_BODY_MAX_BYTES,
  CRITERIA_BODY_MAX_BYTES,
} from "@trampo/contracts/limits";
import { UserCriteriaSchema } from "@trampo/contracts/user-criteria";

export type FakeApiMode =
  | { readonly kind: "normal" }
  /** Responde com o status e o `code` dados, no corpo do `ApiError`; `body` troca o corpo inteiro. */
  | {
      readonly kind: "responde";
      readonly status: number;
      readonly code?: string;
      readonly body?: string;
      readonly contentType?: string | null;
      readonly retryAfter?: number;
    }
  | { readonly kind: "trava" }
  /** Processa (grava, no `PUT`) e só responde depois do atraso. */
  | { readonly kind: "lento"; readonly delayMs: number }
  /** Processa e corta a resposta no meio do corpo. */
  | { readonly kind: "corta" }
  | { readonly kind: "redireciona"; readonly location: string };

export interface FakeApiRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

export interface FakeApiOptions {
  /** O dono do access (o `sub`), ou `null` para um Bearer que a API recusaria. */
  readonly owner: (accessToken: string) => string | null;
}

export interface FakeApi {
  readonly url: URL;
  readonly requests: FakeApiRequest[];
  mode: FakeApiMode;
  /** As linhas gravadas, por dono (o valor que o `GET` devolve, com a pretensão em claro). */
  readonly rows: Map<string, unknown>;
  /** As listas que a exportação devolve (as mesmas para todo dono: o simulado tem um usuário só). */
  readonly analyses: ExportedAnalysis[];
  readonly feedback: ExportedFeedback[];
  /** O que a função do banco diria: `login_antigo` vira o 403 `PROIBIDO`. */
  deleteResult: "excluida" | "login_antigo";
  /** O dono de cada exclusão aceita (204). */
  readonly deletions: string[];
  /** A opção do histórico, por dono (sem valor = desligada). */
  readonly history: Map<string, boolean>;
  /** O aceite do cargo, da empresa e do link (ADR-037), por dono (sem valor = desligado). */
  readonly identity: Map<string, boolean>;
  /** Análises que existem, mas de outra conta: a API as trata como inexistentes. */
  readonly foreign: Set<string>;
  /** A chave crua do Postgres de cada análise, pelo id (com microssegundos); sem ela, vale o `createdAt`. */
  readonly rawKeys: Map<string, string>;
  close(): Promise<void>;
}

/** O `timestamptz` como o PostgREST o escreve (a mesma forma que a API confere no cursor). */
const RAW_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?[+-]\d{2}:\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** O cursor como a API o escreve: o base64url, sem preenchimento, do JSON `[chave crua, id]`. */
export function historyCursor(key: string, id: string): string {
  return Buffer.from(JSON.stringify([key, id]), "utf8").toString("base64url");
}

/** O par de dentro, ou `null` fora da forma exata ou da codificação canônica (o 400 da API). */
function readHistoryCursor(text: string): readonly [string, string] | null {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(text)) return null;
  let pair: unknown;
  try {
    pair = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!Array.isArray(pair) || pair.length !== 2) return null;
  const [key, id] = pair as unknown[];
  if (typeof key !== "string" || typeof id !== "string" || !RAW_TIMESTAMP.test(key) || !UUID.test(id)) return null;
  return historyCursor(key, id) === text ? [key, id] : null;
}

/** O instante de uma chave crua em microssegundos (para a ordem; o Postgres compara o instante, não o texto). */
function microsOf(key: string): bigint {
  const match = /^(.{19})(?:\.(\d{1,6}))?([+-]\d{2}:\d{2}|Z)$/.exec(key) as RegExpExecArray;
  const millis = Date.parse(`${match[1] as string}${match[3] as string}`);
  return BigInt(millis) * 1000n + BigInt((match[2] ?? "").padEnd(6, "0"));
}

const MESSAGES: Readonly<Record<string, string>> = {
  NAO_AUTENTICADO: "Sessão expirada. Entre de novo para continuar.",
  PAYLOAD_INVALIDO: "Os dados enviados estão fora do formato esperado.",
  PAYLOAD_GRANDE_DEMAIS: "Os dados enviados passaram do tamanho máximo.",
  LIMITE_DE_TAXA: "Muitas análises seguidas. Tente de novo em instantes.",
  SERVICO_INDISPONIVEL: "Serviço indisponível. Tente de novo em instantes.",
  CRITERIOS_NAO_CONFIGURADOS: "Configure seus critérios no portal antes de analisar.",
  PROIBIDO: "Acesso proibido.",
  ERRO_INTERNO: "Erro interno.",
};

export function apiErrorBody(code: string, retryAfterSeconds: number | null = null): string {
  return JSON.stringify({ code, message: MESSAGES[code] ?? "Erro.", requestId: randomUUID(), retryAfterSeconds });
}

interface Reply {
  readonly status: number;
  readonly body: string;
  readonly contentType?: string | null;
  readonly headers?: Readonly<Record<string, string>>;
}

const BEARER = /^bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i;

export async function startFakeApi(options: FakeApiOptions): Promise<FakeApi> {
  const requests: FakeApiRequest[] = [];
  const rows = new Map<string, unknown>();
  const analyses: ExportedAnalysis[] = [];
  const feedback: ExportedFeedback[] = [];
  const deletions: string[] = [];
  const history = new Map<string, boolean>();
  const identity = new Map<string, boolean>();
  const rawKeys = new Map<string, string>();
  const foreign = new Set<string>();
  const state ={ mode: { kind: "normal" } as FakeApiMode, deleteResult: "excluida" as "excluida" | "login_antigo" };

  const error = (status: number, code: string, extra: Readonly<Record<string, string>> = {}): Reply => ({ status, body: apiErrorBody(code), headers: extra });

  /** A página do histórico do dono (as listas são de um usuário só), a partir do cursor já conferido. */
  const historyPage = (owner: string, after: readonly [string, string] | null, filter: AccountAnalysesQuery): Reply => {
    if (history.get(owner) !== true) return { status: 200, body: JSON.stringify({ schemaVersion: 1, analysisHistory: false, analyses: [], nextCursor: null }) };
    const keyOf = (row: ExportedAnalysis): string => rawKeys.get(row.id) ?? row.createdAt.replace(/Z$/, "+00:00");
    const newerFirst = (a: ExportedAnalysis, b: ExportedAnalysis): number => {
      const byKey = microsOf(keyOf(b)) - microsOf(keyOf(a));
      return byKey === 0n ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : byKey > 0n ? 1 : -1;
    };
    // O "contém" sem diferença de maiúsculas nem de acento (o escape de verdade se prova na API e no job `db`).
    const folded = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    const holds = (text: string | null): boolean => text !== null && filter.q !== undefined && folded(text).includes(folded(filter.q));
    const wanted = analyses.filter((row) => (filter.verdict === undefined || row.verdict === filter.verdict) && (filter.q === undefined || holds(row.jobTitle) || holds(row.jobCompany)));
    const ordered = [...wanted].sort(newerFirst);
    // A borda exata da chave composta: só o que vem depois do par, na mesma ordem (o `or` cru da API).
    const rest = after === null ? ordered : ordered.filter((row) => microsOf(keyOf(row)) < microsOf(after[0]) || (microsOf(keyOf(row)) === microsOf(after[0]) && row.id < after[1]));
    const page = rest.slice(0, ACCOUNT_ANALYSES_PAGE_ROWS);
    const last = page.at(-1);
    const items = page.map((row) => {
      const given = feedback.find((entry) => entry.analysisId === row.id);
      return { ...row, feedback: given === undefined ? null : { agreement: given.agreement, reason: given.reason } };
    });
    const nextCursor = rest.length > ACCOUNT_ANALYSES_PAGE_ROWS && last !== undefined ? historyCursor(keyOf(last), last.id) : null;
    return { status: 200, body: JSON.stringify({ schemaVersion: 1, analysisHistory: true, analyses: items, nextCursor }) };
  };

  const handle = (method: string, path: string, headers: IncomingHttpHeaders, body: Buffer, search: URLSearchParams): Reply => {
    const exporting = method === "GET" && path === "/v1/account/export";
    const deleting = method === "POST" && path === "/v1/account/delete";
    const reading = method === "GET" && path === "/v1/account/settings";
    const switching = method === "PUT" && path === "/v1/account/analysis-history";
    const identifying = method === "PUT" && path === "/v1/account/job-identity";
    const listing = method === "GET" && path === "/v1/account/analyses";
    const summing = method === "GET" && path === "/v1/account/analyses/summary";
    const pairing = method === "GET" && path === "/v1/account/analyses/pair";
    const rated = method === "POST" ? /^\/v1\/analyses\/([^/]+)\/feedback$/.exec(path)?.[1] : undefined;
    const known = exporting || deleting || reading || switching || identifying || listing || summing || pairing || rated !== undefined;
    if (!known && (path !== "/v1/criteria" || (method !== "GET" && method !== "PUT"))) return error(404, "PROIBIDO");
    const token = BEARER.exec(headers.authorization ?? "")?.[1];
    const owner = token === undefined ? null : options.owner(token);
    if (owner === null) return error(401, "NAO_AUTENTICADO", { "www-authenticate": "Bearer" });
    if (reading) return { status: 200, body: JSON.stringify({ analysisHistory: history.get(owner) ?? false, jobIdentity: identity.get(owner) ?? false }) };
    if (listing) {
      const filter = AccountAnalysesQuerySchema.safeParse(Object.fromEntries(search));
      if (!filter.success || new Set(search.keys()).size !== search.size) return error(400, "PAYLOAD_INVALIDO");
      const text = search.get("cursor");
      const after = text === null ? null : readHistoryCursor(text);
      if (text !== null && after === null) return error(400, "PAYLOAD_INVALIDO");
      return historyPage(owner, after, filter.data);
    }
    if (pairing) {
      const asked = AccountAnalysesPairQuerySchema.safeParse(Object.fromEntries(search));
      if (!asked.success || new Set(search.keys()).size !== search.size) return error(400, "PAYLOAD_INVALIDO");
      const on = history.get(owner) === true;
      const found = [asked.data.a, asked.data.b].map((id) => (foreign.has(id) ? undefined : analyses.find((row) => row.id === id)));
      const withFeedback = (row: ExportedAnalysis) => {
        const given = feedback.find((entry) => entry.analysisId === row.id);
        return { ...row, feedback: given === undefined ? null : { agreement: given.agreement, reason: given.reason } };
      };
      const pair = on && found.every((row) => row !== undefined) ? found.map(withFeedback) : null;
      return { status: 200, body: JSON.stringify({ schemaVersion: 1, analysisHistory: on, pair }) };
    }
    if (summing) {
      const on = history.get(owner) === true;
      const rows = on ? analyses : [];
      const verdicts = { altamente_recomendado: 0, recomendado: 0, neutro: 0, baixo_alinhamento: 0, foge: 0 };
      const dimensions = new Map<string, { missed: number; notInformed: number }>();
      for (const row of rows) {
        verdicts[row.verdict] += 1;
        for (const { dimension, outcome, importance } of row.scoreDetail ?? []) {
          if (importance === "ignorar" || (outcome !== "nao_atende" && outcome !== "nao_informado")) continue;
          const count = dimensions.get(dimension) ?? { missed: 0, notInformed: 0 };
          count[outcome === "nao_atende" ? "missed" : "notInformed"] += 1;
          dimensions.set(dimension, count);
        }
      }
      const averageScore = rows.length === 0 ? null : Math.round(rows.reduce((sum, row) => sum + row.score, 0) / rows.length);
      const summary = { schemaVersion: 1, analysisHistory: on, total: rows.length, truncated: false, averageScore, verdicts, dimensions: [...dimensions].map(([dimension, count]) => ({ dimension, ...count })) };
      return { status: 200, body: JSON.stringify(summary) };
    }
    if (rated !== undefined) {
      if (!AnalysisFeedbackParamsSchema.safeParse({ analysisId: rated }).success) return error(400, "PAYLOAD_INVALIDO");
      if (headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") return error(415, "PAYLOAD_INVALIDO");
      if (body.length > ANALYSIS_FEEDBACK_BODY_MAX_BYTES) return error(413, "PAYLOAD_GRANDE_DEMAIS");
      let sent: unknown;
      try {
        sent = JSON.parse(body.toString("utf8"));
      } catch {
        return error(400, "PAYLOAD_INVALIDO");
      }
      const parsed = AnalysisFeedbackRequestSchema.safeParse(sent);
      if (!parsed.success) return error(400, "PAYLOAD_INVALIDO");
      // A análise que não existe e a de outro dono dão o mesmo 404 da rota inexistente (sem oráculo, ADR-031 D4).
      if (!analyses.some((row) => row.id === rated)) return error(404, "PROIBIDO");
      const entry = { analysisId: rated, agreement: parsed.data.agreement, reason: parsed.data.reason, updatedAt: new Date().toISOString() };
      const index = feedback.findIndex((row) => row.analysisId === rated);
      if (index === -1) feedback.push(entry);
      else feedback[index] = entry;
      return { status: 204, body: "", contentType: null };
    }
    if (switching || identifying) {
      if (headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") return error(415, "PAYLOAD_INVALIDO");
      if (body.length > ACCOUNT_ANALYSIS_HISTORY_BODY_MAX_BYTES) return error(413, "PAYLOAD_GRANDE_DEMAIS");
      let sent: unknown;
      try {
        sent = JSON.parse(body.toString("utf8"));
      } catch {
        return error(400, "PAYLOAD_INVALIDO");
      }
      const parsed = (switching ? AnalysisHistoryRequestSchema : JobIdentityConsentRequestSchema).safeParse(sent);
      if (!parsed.success) return error(400, "PAYLOAD_INVALIDO");
      if (identifying) {
        // Sem o histórico, o banco recusa o aceite e a API não confirma; desligar apaga os três campos de todas as linhas.
        if (parsed.data.enabled && history.get(owner) !== true) return error(503, "SERVICO_INDISPONIVEL");
        identity.set(owner, parsed.data.enabled);
        if (!parsed.data.enabled) for (const row of analyses) Object.assign(row, { jobCompany: null, jobTitle: null, jobUrl: null });
        return { status: 204, body: "", contentType: null };
      }
      history.set(owner, parsed.data.enabled);
      // Desligar apaga o histórico (as listas da exportação: o simulado tem um usuário só).
      if (!parsed.data.enabled) {
        identity.set(owner, false);
        analyses.length = 0;
        feedback.length = 0;
      }
      return { status: 204, body: "", contentType: null };
    }
    if (exporting) {
      const document = {
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        // F1-PORTAL-05: a identidade que a API lê do GoTrue; o e-mail nasce em tempo de execução (cuidado 35).
        identity: { email: FAKE_API_EMAIL, providers: ["github"], createdAt: "2026-11-01T10:00:00.000Z" },
        criteria: rows.get(owner) ?? null,
        analyses,
        analysesTruncated: false,
        feedback,
        feedbackTruncated: false,
      };
      return { status: 200, body: JSON.stringify(document) };
    }
    if (deleting) {
      if (headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") return error(415, "PAYLOAD_INVALIDO");
      if (body.length > ACCOUNT_DELETE_BODY_MAX_BYTES) return error(413, "PAYLOAD_GRANDE_DEMAIS");
      let sent: unknown;
      try {
        sent = JSON.parse(body.toString("utf8"));
      } catch {
        return error(400, "PAYLOAD_INVALIDO");
      }
      if (!AccountDeleteRequestSchema.safeParse(sent).success) return error(400, "PAYLOAD_INVALIDO");
      if (state.deleteResult === "login_antigo") return error(403, "PROIBIDO");
      rows.delete(owner);
      deletions.push(owner);
      return { status: 204, body: "", contentType: null };
    }
    if (method === "GET") {
      const row = rows.get(owner);
      return row === undefined ? error(409, "CRITERIOS_NAO_CONFIGURADOS") : { status: 200, body: JSON.stringify(row) };
    }
    const type = headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
    if (type !== "application/json") return error(415, "PAYLOAD_INVALIDO");
    if (body.length > CRITERIA_BODY_MAX_BYTES) return error(413, "PAYLOAD_GRANDE_DEMAIS");
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.toString("utf8"));
    } catch {
      return error(400, "PAYLOAD_INVALIDO");
    }
    const criteria = UserCriteriaSchema.safeParse(parsed);
    if (!criteria.success) return error(400, "PAYLOAD_INVALIDO");
    rows.set(owner, criteria.data);
    return { status: 204, body: "", contentType: null };
  };

  const send = (response: ServerResponse, reply: Reply): void => {
    response.writeHead(reply.status, {
      "cache-control": "no-store",
      ...(reply.contentType === null ? {} : { "content-type": reply.contentType ?? "application/json; charset=utf-8" }),
      ...reply.headers,
    });
    response.end(reply.body);
  };

  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks);
      const method = request.method ?? "";
      const target = new URL(request.url ?? "/", "http://api.invalid");
      const path = target.pathname;
      requests.push({ method, url: request.url ?? "", headers: request.headers, body: body.toString("utf8") });
      const mode = state.mode;
      switch (mode.kind) {
        case "normal":
          send(response, handle(method, path, request.headers, body, target.searchParams));
          return;
        case "responde":
          send(response, {
            status: mode.status,
            body: mode.body ?? (mode.code === undefined ? "" : apiErrorBody(mode.code, mode.retryAfter ?? null)),
            contentType: mode.contentType === undefined ? "application/json; charset=utf-8" : mode.contentType,
            headers: mode.retryAfter === undefined ? {} : { "retry-after": String(mode.retryAfter) },
          });
          return;
        case "trava":
          return;
        case "lento": {
          const reply = handle(method, path, request.headers, body, target.searchParams);
          setTimeout(() => send(response, reply), mode.delayMs);
          return;
        }
        case "corta": {
          const reply = handle(method, path, request.headers, body, target.searchParams);
          const full = reply.body.length > 0 ? reply.body : "{}";
          response.writeHead(reply.status === 204 ? 200 : reply.status, { "content-type": "application/json", "content-length": String(full.length + 100) });
          response.write(full.slice(0, Math.max(1, Math.floor(full.length / 2))));
          setTimeout(() => response.socket?.destroy(), 20);
          return;
        }
        case "redireciona":
          response.writeHead(307, { location: mode.location });
          response.end();
          return;
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: new URL(`http://127.0.0.1:${port}`),
    requests,
    get mode() {
      return state.mode;
    },
    set mode(value: FakeApiMode) {
      state.mode = value;
    },
    rows,
    analyses,
    feedback,
    deletions,
    history,
    identity,
    rawKeys,
    foreign,
    get deleteResult() {
      return state.deleteResult;
    },
    set deleteResult(value: "excluida" | "login_antigo") {
      state.deleteResult = value;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
