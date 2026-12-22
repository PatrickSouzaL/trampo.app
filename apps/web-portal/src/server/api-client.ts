// Cliente da API do Trampo no servidor do portal (ADR-028 D2; a conta, ADR-029 D9): o `GET` e o `PUT /v1/criteria`, o
// `GET /v1/account/export` e o `POST /v1/account/delete`, servidor a servidor, com o Bearer do access da sessão. Molde do `gotrue.ts` (ADR-027 D1), sem SDK e sem importar a API.
//
// - Destino fixo: `API_ORIGIN` (validado no boot) mais o caminho constante. Nada do pedido vira URL (sem SSRF).
// - Lista fechada de cabeçalhos: `authorization` e `accept`, e o `content-type` no `PUT`. Nunca o cookie do navegador,
//   `origin`, `referer` ou `x-forwarded-for`: a interface nem recebe cabeçalho. Sem `Origin`, a borda da API deixa
//   passar sem CORS, e o JWT protege (ADR-007 D6).
// - `redirect: "error"` (o Bearer nunca segue um 3xx), prazo de 5 s, teto de 32 KiB, UTF-8 estrito, JSON sem chave de
//   protótipo e `cache: "no-store"`. A exportação tem 15 s e 4 MiB próprios (ADR-031 D5).
// - Classificação pelo `code` do corpo da API (ADR-021 D2), nunca pelo status sozinho (T30). No `PUT`, o que não prova
//   que nada foi gravado é `pode_ter_gravado` (o 503 do guarda pode vir depois da escrita, ADR-021 D5). Sem nova
//   tentativa. Nunca rejeita, e nada do token, do corpo ou da resposta sai daqui.
// - Conta: a exportação só sai revalidada pelo `AccountExportSchema`. Na exclusão, só o 204 é sucesso; o 403 `PROIBIDO`
//   é o login antigo (nada foi apagado), e o que não prova que nada foi apagado é `pode_ter_excluido`.
// - A opção do histórico (ADR-031 §7.2 D6.5): a leitura só sai revalidada pelo `AccountSettingsSchema` (a falha nunca
//   vira "desligada"); no `PUT`, só o 204 é sucesso, só o booleano exato sai, e o que não prova que nada mudou (prazo,
//   5xx, resposta cortada ou fora da tabela) é `nao_confirmado`: desligar pode ter apagado.
// - O histórico (ADR-031 §7.10 D10.6): a página só sai revalidada pelo `AccountAnalysesPageSchema`, e o cursor fora da
//   forma não sai daqui (`cursor_recusado`, sem rede; o 400 da API também). A avaliação vai pelo `analysisFeedbackPath`
//   (o id fora do UUID não vira caminho) com o corpo do `AnalysisFeedbackRequestSchema`; só o 204 é sucesso, o 404
//   `PROIBIDO` é `nao_encontrada` (a análise que não está guardada, sem oráculo), e o que não prova que nada foi gravado
//   é `nao_confirmado` (o upsert é idempotente).
import {
  ACCOUNT_DELETE_CONFIRMATION,
  ACCOUNT_ROUTES,
  ACCOUNT_SCHEMA_VERSION,
  AccountAnalysesCursorSchema,
  AccountAnalysesPageSchema,
  AccountAnalysesPairQuerySchema,
  AccountAnalysesPairSchema,
  AccountAnalysesSummarySchema,
  AccountExportSchema,
  AccountSettingsSchema,
  type AccountAnalysesPage,
  type AccountAnalysesPair,
  type AccountAnalysesQuery,
  type AccountAnalysesSummary,
  type AccountExport,
  type AccountSettings,
} from "@trampo/contracts/account";
import { AnalysisFeedbackRequestSchema, ApiErrorSchema, analysisFeedbackPath, type AnalysisFeedbackRequest } from "@trampo/contracts/api";
import { ACCESS_TOKEN_MAX_CHARS, CRITERIA_BODY_MAX_BYTES } from "@trampo/contracts/limits";
import { UserCriteriaSchema, type UserCriteria } from "@trampo/contracts/user-criteria";

import { isExactOrigin } from "./config";
import { discard, fetchFailure, readJson } from "./http";

export type CriteriaReadResult =
  | { readonly ok: true; readonly criteria: UserCriteria | null }
  | { readonly ok: false; readonly reason: "recusado" | "nao_recebido" };

export type CriteriaWriteFailure = "recusado" | "invalido" | "nao_recebido" | "pode_ter_gravado";
export type CriteriaWriteResult = { readonly ok: true } | { readonly ok: false; readonly reason: CriteriaWriteFailure };

export type AccountExportResult =
  | { readonly ok: true; readonly document: AccountExport }
  | { readonly ok: false; readonly reason: "recusado" | "nao_recebido" };

/**
 * - `recusado`: 401 da API (a sessão decide pela renovação forçada);
 * - `login_antigo`: 403 `PROIBIDO`, a sessão tem mais de 10 minutos e nada foi apagado;
 * - `nao_recebido`: a API não chegou a tentar (conexão recusada, redirecionamento, 429, corpo recusado);
 * - `pode_ter_excluido`: prazo, 5xx, resposta cortada ou fora da tabela. Não prova nada.
 */
export type AccountDeleteFailure = "recusado" | "login_antigo" | "nao_recebido" | "pode_ter_excluido";
export type AccountDeleteResult = { readonly ok: true } | { readonly ok: false; readonly reason: AccountDeleteFailure };

export type AccountSettingsResult =
  | { readonly ok: true; readonly settings: AccountSettings }
  | { readonly ok: false; readonly reason: "recusado" | "nao_recebido" };

/**
 * - `recusado`: 401 da API (a sessão decide pela renovação forçada; nada mudou);
 * - `nao_recebido`: a API não chegou a tentar (conexão recusada, redirecionamento, 429, corpo recusado);
 * - `nao_confirmado`: prazo, 5xx, resposta cortada ou fora da tabela. Não prova nada.
 */
export type AnalysisHistoryFailure = "recusado" | "nao_recebido" | "nao_confirmado";
export type AnalysisHistoryResult = { readonly ok: true } | { readonly ok: false; readonly reason: AnalysisHistoryFailure };

/** `cursor_recusado`: o cursor fora da forma (sem rede) ou o 400 da API; `recusado`: o 401; o resto, `nao_recebido`. */
export type AnalysesReadResult =
  | { readonly ok: true; readonly page: AccountAnalysesPage }
  | { readonly ok: false; readonly reason: "cursor_recusado" | "recusado" | "nao_recebido" };

/**
 * - `recusado`: 401 da API (a sessão decide pela renovação forçada; nada foi gravado);
 * - `nao_encontrada`: 404 `PROIBIDO`, a análise não está guardada (ou não é do dono: a API não distingue);
 * - `nao_recebido`: a API não chegou a tentar (conexão recusada, redirecionamento, 429, corpo recusado);
 * - `nao_confirmado`: prazo, 5xx, resposta cortada ou fora da tabela. Não prova nada.
 */
export type FeedbackFailure = "recusado" | "nao_encontrada" | "nao_recebido" | "nao_confirmado";
export type FeedbackResult = { readonly ok: true } | { readonly ok: false; readonly reason: FeedbackFailure };

/** Os filtros da página (ADR-040 D1), já conferidos pela DAL; `null` é sem filtro. */
export interface AnalysesReadFilter {
  readonly verdict: NonNullable<AccountAnalysesQuery["verdict"]> | null;
  readonly search: string | null;
}

export type PairReadResult =
  | { readonly ok: true; readonly result: AccountAnalysesPair }
  | { readonly ok: false; readonly reason: "recusado" | "nao_recebido" };

export type SummaryReadResult =
  | { readonly ok: true; readonly summary: AccountAnalysesSummary }
  | { readonly ok: false; readonly reason: "recusado" | "nao_recebido" };

export interface ApiClient {
  /** `criteria: null` quando o usuário nunca salvou (409 `CRITERIOS_NAO_CONFIGURADOS`). */
  readCriteria(accessToken: string, signal?: AbortSignal): Promise<CriteriaReadResult>;
  /** Uma chamada só: o documento inteiro, que a API substitui (ADR-021 D7). */
  writeCriteria(accessToken: string, criteria: UserCriteria, signal?: AbortSignal): Promise<CriteriaWriteResult>;
  /** Os dados do dono do token, já revalidados pelo contrato. Uma chamada só. */
  exportAccount(accessToken: string, signal?: AbortSignal): Promise<AccountExportResult>;
  /** Apaga a conta do dono do token. Uma chamada só, com o corpo fixo do contrato. */
  deleteAccount(accessToken: string, signal?: AbortSignal): Promise<AccountDeleteResult>;
  /** A opção do histórico do dono do token, revalidada pelo contrato. Uma chamada só. */
  readSettings(accessToken: string, signal?: AbortSignal): Promise<AccountSettingsResult>;
  /** Liga (`true`) ou desliga e apaga (`false`) o histórico. Uma chamada só, só com o booleano exato. */
  setAnalysisHistory(accessToken: string, enabled: boolean, signal?: AbortSignal): Promise<AnalysisHistoryResult>;
  /**
   * Liga (`true`) ou desliga e apaga (`false`) a guarda do cargo, da empresa e do link (ADR-037, o aceite novo). As mesmas
   * regras do `setAnalysisHistory`; com o histórico desligado, a API não confirma.
   */
  setJobIdentity(accessToken: string, enabled: boolean, signal?: AbortSignal): Promise<AnalysisHistoryResult>;
  /** Uma página do histórico (a primeira com `cursor: null`), revalidada pelo contrato. Uma chamada só. */
  readAnalyses(accessToken: string, cursor: string | null, signal?: AbortSignal, filter?: AnalysesReadFilter): Promise<AnalysesReadResult>;
  /** As duas análises da comparação (ADR-040 D6), revalidadas pelo contrato. Uma chamada só; a falha nunca vira "não encontrada". */
  readPair(accessToken: string, ids: readonly [string, string], signal?: AbortSignal): Promise<PairReadResult>;
  /** O resumo do painel (ADR-040 D2), revalidado pelo contrato. Uma chamada só; a falha nunca vira zero. */
  readSummary(accessToken: string, signal?: AbortSignal): Promise<SummaryReadResult>;
  /** A avaliação de uma análise do dono do token. Uma chamada só, com o corpo do contrato. */
  sendFeedback(accessToken: string, analysisId: string, request: AnalysisFeedbackRequest, signal?: AbortSignal): Promise<FeedbackResult>;
}

export const API_CLIENT_POLICY = Object.freeze({
  timeoutMs: 5_000,
  maxResponseBytes: 32 * 1024,
  /** A página do histórico: 20 análises com o resumo da nota, o cargo, a empresa e o link (ADR-037), cerca de 46 KiB no pior caso. */
  analysesMaxResponseBytes: 64 * 1024,
  /** A exportação: os critérios e duas listas de até 10.000 linhas (ADR-029 D4; ADR-031 D5), com os campos do ADR-037. */
  exportMaxResponseBytes: 24 * 1024 * 1024,
  /** A API lê as duas listas em até 10 páginas cada, com 10 s de prazo próprio (ADR-031 D5): a exportação espera mais. */
  exportTimeoutMs: 15_000,
});

export interface ApiClientConfig {
  readonly apiOrigin: string;
  /** Só para os testes encurtarem o prazo. */
  readonly timeoutMs?: number;
  /** Só para os testes encurtarem o prazo da exportação. */
  readonly exportTimeoutMs?: number;
}

const ACCESS_TOKEN = /^[\w-]+\.[\w-]+\.[\w-]+$/;
const CRITERIA_PATH = "/v1/criteria";

const READ_REFUSED = Object.freeze({ ok: false, reason: "recusado" } as const);
const READ_NOT_RECEIVED = Object.freeze({ ok: false, reason: "nao_recebido" } as const);
const NOT_CONFIGURED = Object.freeze({ ok: true, criteria: null } as const);
const WRITTEN = Object.freeze({ ok: true } as const);
const writeFailure = (reason: CriteriaWriteFailure): CriteriaWriteResult => ({ ok: false, reason });
const DELETED = Object.freeze({ ok: true } as const);
const SWITCHED = Object.freeze({ ok: true } as const);
const historyFailure = (reason: AnalysisHistoryFailure): AnalysisHistoryResult => ({ ok: false, reason });
const CURSOR_REFUSED = Object.freeze({ ok: false, reason: "cursor_recusado" } as const);
const RATED = Object.freeze({ ok: true } as const);
const feedbackFailure = (reason: FeedbackFailure): FeedbackResult => ({ ok: false, reason });
const deleteFailure = (reason: AccountDeleteFailure): AccountDeleteResult => ({ ok: false, reason });
/** O corpo fixo da exclusão: quem conferiu a frase digitada foi a DAL; nada do pedido do navegador entra aqui. */
const DELETE_BODY = JSON.stringify({ schemaVersion: ACCOUNT_SCHEMA_VERSION, confirmation: ACCOUNT_DELETE_CONFIRMATION });

const validToken = (token: string): boolean => token.length <= ACCESS_TOKEN_MAX_CHARS && ACCESS_TOKEN.test(token);

export function createApiClient(config: ApiClientConfig): ApiClient {
  if (!isExactOrigin(config.apiOrigin)) throw new Error("API_ORIGIN precisa ser uma origem exata");
  const endpoint = new URL(CRITERIA_PATH, config.apiOrigin);
  const exportEndpoint = new URL(ACCOUNT_ROUTES.export, config.apiOrigin);
  const deleteEndpoint = new URL(ACCOUNT_ROUTES.delete, config.apiOrigin);
  const settingsEndpoint = new URL(ACCOUNT_ROUTES.settings, config.apiOrigin);
  const historyEndpoint = new URL(ACCOUNT_ROUTES.analysisHistory, config.apiOrigin);
  const identityEndpoint = new URL(ACCOUNT_ROUTES.jobIdentity, config.apiOrigin);
  const analysesEndpoint = new URL(ACCOUNT_ROUTES.analyses, config.apiOrigin);
  const pairEndpoint = new URL(ACCOUNT_ROUTES.analysesPair, config.apiOrigin);
  const summaryEndpoint = new URL(ACCOUNT_ROUTES.analysesSummary, config.apiOrigin);
  const timeoutMs = config.timeoutMs ?? API_CLIENT_POLICY.timeoutMs;
  const exportTimeoutMs = config.exportTimeoutMs ?? API_CLIENT_POLICY.exportTimeoutMs;

  const call = async (
    method: "GET" | "PUT" | "POST",
    headers: Readonly<Record<string, string>>,
    body: string | null,
    signal: AbortSignal | undefined,
    target: URL = endpoint,
    deadlineMs: number = timeoutMs,
  ): Promise<Response | "nao_conectou" | "talvez"> => {
    if (signal?.aborted === true) return "nao_conectou";
    const timeout = AbortSignal.timeout(deadlineMs);
    try {
      return await fetch(target, {
        method,
        headers,
        body,
        // Seguir um redirecionamento levaria o Bearer para outro host.
        redirect: "error",
        cache: "no-store",
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      });
    } catch (error) {
      return fetchFailure(error);
    }
  };

  /** O `code` do `ApiError` da API, ou `undefined` sem esse corpo. Nunca sai daqui. */
  const apiErrorCode = async (response: Response): Promise<string | undefined> => {
    try {
      const parsed = ApiErrorSchema.safeParse(await readJson(response, API_CLIENT_POLICY.maxResponseBytes));
      return parsed.success ? parsed.data.code : undefined;
    } catch {
      return undefined;
    }
  };

  /** O `PUT` de uma das duas opções da conta: uma chamada só, só com o booleano exato. */
  const putOption = async (target: URL, accessToken: string, enabled: boolean, signal: AbortSignal | undefined): Promise<AnalysisHistoryResult> => {
    if (typeof enabled !== "boolean" || !validToken(accessToken)) return historyFailure("nao_recebido");
    const headers = { authorization: `Bearer ${accessToken}`, accept: "application/json", "content-type": "application/json" } as const;
    const response = await call("PUT", headers, JSON.stringify({ enabled }), signal, target);
    if (!(response instanceof Response)) return historyFailure(response === "nao_conectou" ? "nao_recebido" : "nao_confirmado");
    if (response.status === 204) {
      await discard(response);
      return SWITCHED;
    }
    const code = await apiErrorCode(response);
    // A borda da API responde estes antes de chegar ao banco: nada mudou.
    if (response.status === 401 && code === "NAO_AUTENTICADO") return historyFailure("recusado");
    if ((response.status === 400 || response.status === 415) && code === "PAYLOAD_INVALIDO") return historyFailure("nao_recebido");
    if (response.status === 413 && code === "PAYLOAD_GRANDE_DEMAIS") return historyFailure("nao_recebido");
    if (response.status === 429 && code === "LIMITE_DE_TAXA") return historyFailure("nao_recebido");
    return historyFailure("nao_confirmado");
  };

  return {
    async readCriteria(accessToken, signal) {
      if (!validToken(accessToken)) return READ_NOT_RECEIVED;
      const response = await call("GET", { authorization: `Bearer ${accessToken}`, accept: "application/json" }, null, signal);
      // A leitura não tem efeito: prazo, aborto e socket cortado são só "não recebido".
      if (!(response instanceof Response)) return READ_NOT_RECEIVED;
      if (response.status === 200) {
        try {
          const parsed = UserCriteriaSchema.safeParse(await readJson(response, API_CLIENT_POLICY.maxResponseBytes));
          return parsed.success ? { ok: true, criteria: parsed.data } : READ_NOT_RECEIVED;
        } catch {
          return READ_NOT_RECEIVED;
        }
      }
      const code = await apiErrorCode(response);
      if (response.status === 409 && code === "CRITERIOS_NAO_CONFIGURADOS") return NOT_CONFIGURED;
      if (response.status === 401 && code === "NAO_AUTENTICADO") return READ_REFUSED;
      return READ_NOT_RECEIVED;
    },

    async writeCriteria(accessToken, criteria, signal) {
      if (!validToken(accessToken)) return writeFailure("nao_recebido");
      const body = JSON.stringify(criteria);
      if (Buffer.byteLength(body, "utf8") > CRITERIA_BODY_MAX_BYTES) return writeFailure("invalido");
      const headers = { authorization: `Bearer ${accessToken}`, accept: "application/json", "content-type": "application/json" } as const;
      const response = await call("PUT", headers, body, signal);
      if (!(response instanceof Response)) return writeFailure(response === "nao_conectou" ? "nao_recebido" : "pode_ter_gravado");
      if (response.status === 204) {
        await discard(response);
        return WRITTEN;
      }
      const code = await apiErrorCode(response);
      // A borda da API responde estes antes de ler o corpo ou de gravar (ADR-021 D8.1): nada foi gravado.
      if (response.status === 401 && code === "NAO_AUTENTICADO") return writeFailure("recusado");
      if ((response.status === 400 || response.status === 415) && code === "PAYLOAD_INVALIDO") return writeFailure("invalido");
      if (response.status === 413 && code === "PAYLOAD_GRANDE_DEMAIS") return writeFailure("invalido");
      if (response.status === 429 && code === "LIMITE_DE_TAXA") return writeFailure("nao_recebido");
      return writeFailure("pode_ter_gravado");
    },

    async exportAccount(accessToken, signal) {
      if (!validToken(accessToken)) return READ_NOT_RECEIVED;
      const response = await call("GET", { authorization: `Bearer ${accessToken}`, accept: "application/json" }, null, signal, exportEndpoint, exportTimeoutMs);
      // A leitura não tem efeito: prazo, aborto e socket cortado são só "não recebido".
      if (!(response instanceof Response)) return READ_NOT_RECEIVED;
      if (response.status === 200) {
        try {
          const parsed = AccountExportSchema.safeParse(await readJson(response, API_CLIENT_POLICY.exportMaxResponseBytes));
          return parsed.success ? { ok: true, document: parsed.data } : READ_NOT_RECEIVED;
        } catch {
          return READ_NOT_RECEIVED;
        }
      }
      return response.status === 401 && (await apiErrorCode(response)) === "NAO_AUTENTICADO" ? READ_REFUSED : READ_NOT_RECEIVED;
    },

    async deleteAccount(accessToken, signal) {
      if (!validToken(accessToken)) return deleteFailure("nao_recebido");
      const headers = { authorization: `Bearer ${accessToken}`, accept: "application/json", "content-type": "application/json" } as const;
      const response = await call("POST", headers, DELETE_BODY, signal, deleteEndpoint);
      if (!(response instanceof Response)) return deleteFailure(response === "nao_conectou" ? "nao_recebido" : "pode_ter_excluido");
      if (response.status === 204) {
        await discard(response);
        return DELETED;
      }
      const code = await apiErrorCode(response);
      // A borda da API responde estes antes de chegar ao banco, e o 403 é a função dizendo que não apagou (ADR-029 D3).
      if (response.status === 401 && code === "NAO_AUTENTICADO") return deleteFailure("recusado");
      if (response.status === 403 && code === "PROIBIDO") return deleteFailure("login_antigo");
      if ((response.status === 400 || response.status === 415) && code === "PAYLOAD_INVALIDO") return deleteFailure("nao_recebido");
      if (response.status === 413 && code === "PAYLOAD_GRANDE_DEMAIS") return deleteFailure("nao_recebido");
      if (response.status === 429 && code === "LIMITE_DE_TAXA") return deleteFailure("nao_recebido");
      return deleteFailure("pode_ter_excluido");
    },

    async readSettings(accessToken, signal) {
      if (!validToken(accessToken)) return READ_NOT_RECEIVED;
      const response = await call("GET", { authorization: `Bearer ${accessToken}`, accept: "application/json" }, null, signal, settingsEndpoint);
      // A leitura não tem efeito: prazo, aborto e socket cortado são só "não recebido".
      if (!(response instanceof Response)) return READ_NOT_RECEIVED;
      if (response.status === 200) {
        try {
          const parsed = AccountSettingsSchema.safeParse(await readJson(response, API_CLIENT_POLICY.maxResponseBytes));
          return parsed.success ? { ok: true, settings: parsed.data } : READ_NOT_RECEIVED;
        } catch {
          return READ_NOT_RECEIVED;
        }
      }
      return response.status === 401 && (await apiErrorCode(response)) === "NAO_AUTENTICADO" ? READ_REFUSED : READ_NOT_RECEIVED;
    },

    setAnalysisHistory: (accessToken, enabled, signal) => putOption(historyEndpoint, accessToken, enabled, signal),

    setJobIdentity: (accessToken, enabled, signal) => putOption(identityEndpoint, accessToken, enabled, signal),

    async readPair(accessToken, [a, b], signal) {
      // Só dois UUID diferentes saem do portal.
      if (!validToken(accessToken) || !AccountAnalysesPairQuerySchema.safeParse({ a, b }).success) return READ_NOT_RECEIVED;
      const target = new URL(pairEndpoint);
      target.searchParams.set("a", a);
      target.searchParams.set("b", b);
      const response = await call("GET", { authorization: `Bearer ${accessToken}`, accept: "application/json" }, null, signal, target);
      if (!(response instanceof Response)) return READ_NOT_RECEIVED;
      if (response.status === 200) {
        try {
          const parsed = AccountAnalysesPairSchema.safeParse(await readJson(response, API_CLIENT_POLICY.maxResponseBytes));
          return parsed.success ? { ok: true, result: parsed.data } : READ_NOT_RECEIVED;
        } catch {
          return READ_NOT_RECEIVED;
        }
      }
      return (await apiErrorCode(response)) === "NAO_AUTENTICADO" && response.status === 401 ? READ_REFUSED : READ_NOT_RECEIVED;
    },

    async readSummary(accessToken, signal) {
      if (!validToken(accessToken)) return READ_NOT_RECEIVED;
      const response = await call("GET", { authorization: `Bearer ${accessToken}`, accept: "application/json" }, null, signal, summaryEndpoint);
      if (!(response instanceof Response)) return READ_NOT_RECEIVED;
      if (response.status === 200) {
        try {
          const parsed = AccountAnalysesSummarySchema.safeParse(await readJson(response, API_CLIENT_POLICY.maxResponseBytes));
          return parsed.success ? { ok: true, summary: parsed.data } : READ_NOT_RECEIVED;
        } catch {
          return READ_NOT_RECEIVED;
        }
      }
      return (await apiErrorCode(response)) === "NAO_AUTENTICADO" && response.status === 401 ? READ_REFUSED : READ_NOT_RECEIVED;
    },

    async readAnalyses(accessToken, cursor, signal, filter) {
      // O cursor adulterado nunca sai do portal (PH3).
      if (cursor !== null && !AccountAnalysesCursorSchema.safeParse(cursor).success) return CURSOR_REFUSED;
      if (!validToken(accessToken)) return READ_NOT_RECEIVED;
      const target = new URL(analysesEndpoint);
      if (cursor !== null) target.searchParams.set("cursor", cursor);
      if (filter !== undefined && filter.verdict !== null) target.searchParams.set("verdict", filter.verdict);
      if (filter !== undefined && filter.search !== null) target.searchParams.set("q", filter.search);
      const response = await call("GET", { authorization: `Bearer ${accessToken}`, accept: "application/json" }, null, signal, target);
      // A leitura não tem efeito: prazo, aborto e socket cortado são só "não recebido".
      if (!(response instanceof Response)) return READ_NOT_RECEIVED;
      if (response.status === 200) {
        try {
          const parsed = AccountAnalysesPageSchema.safeParse(await readJson(response, API_CLIENT_POLICY.analysesMaxResponseBytes));
          return parsed.success ? { ok: true, page: parsed.data } : READ_NOT_RECEIVED;
        } catch {
          return READ_NOT_RECEIVED;
        }
      }
      const code = await apiErrorCode(response);
      if (response.status === 400 && code === "PAYLOAD_INVALIDO") return CURSOR_REFUSED;
      return response.status === 401 && code === "NAO_AUTENTICADO" ? READ_REFUSED : READ_NOT_RECEIVED;
    },

    async sendFeedback(accessToken, analysisId, request, signal) {
      const sent = AnalysisFeedbackRequestSchema.safeParse(request);
      if (!sent.success || !validToken(accessToken)) return feedbackFailure("nao_recebido");
      let path: string;
      try {
        // Só o UUID vira caminho: nada do formulário escolhe a rota.
        path = analysisFeedbackPath(analysisId);
      } catch {
        return feedbackFailure("nao_recebido");
      }
      const headers = { authorization: `Bearer ${accessToken}`, accept: "application/json", "content-type": "application/json" } as const;
      const response = await call("POST", headers, JSON.stringify(sent.data), signal, new URL(path, config.apiOrigin));
      if (!(response instanceof Response)) return feedbackFailure(response === "nao_conectou" ? "nao_recebido" : "nao_confirmado");
      if (response.status === 204) {
        await discard(response);
        return RATED;
      }
      const code = await apiErrorCode(response);
      // A análise que não está guardada e a de outro dono dão o mesmo 404 (ADR-031 D4).
      if (response.status === 404 && code === "PROIBIDO") return feedbackFailure("nao_encontrada");
      // A borda da API responde estes antes de chegar ao banco: nada foi gravado.
      if (response.status === 401 && code === "NAO_AUTENTICADO") return feedbackFailure("recusado");
      if ((response.status === 400 || response.status === 415) && code === "PAYLOAD_INVALIDO") return feedbackFailure("nao_recebido");
      if (response.status === 413 && code === "PAYLOAD_GRANDE_DEMAIS") return feedbackFailure("nao_recebido");
      if (response.status === 429 && code === "LIMITE_DE_TAXA") return feedbackFailure("nao_recebido");
      return feedbackFailure("nao_confirmado");
    },
  };
}
