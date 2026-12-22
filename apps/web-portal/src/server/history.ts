// A DAL do histórico no portal (ADR-031 §7.10, F1-PORTAL-06), sem Next.js. Recebe o que o pedido traz (cookies, os
// parâmetros da URL, `Origin`, `Sec-Fetch-Site`, o corpo) e devolve a vista da página ou a intenção HTTP, que a página
// e a rota só traduzem.
//
// - A página: a query fechada (só `cursor` e `aviso`, uma vez cada) e o cursor conferido pelo contrato antes da rede
//   (PH2, PH3); uma chamada à API por visita (PH4); a falha nunca vira lista vazia nem "desligada" (PH5); só textos dos
//   catálogos (PH6).
// - A avaliação: o `Origin` exato e o `Sec-Fetch-Site` antes de ler o corpo (PH7); o formulário exato, com o id pelo
//   UUID do contrato e o cursor pelo schema, antes da rede (PH8); o dono só do JWT (PH9); "registrada" só com o 204, e
//   o 401 com uma renovação forçada, sem repetir o pedido (PH10); o destino só do `PORTAL_ORIGIN`, de um aviso do
//   catálogo e do cursor conferido (PH11).
import { AccountAnalysesCursorSchema, type AccountAnalysisItem } from "@trampo/contracts/account";
import { AnalysisFeedbackParamsSchema, type AnalysisFeedbackRequest } from "@trampo/contracts/api";

import type { ApiClient } from "./api-client";
import type { PortalConfig } from "./config";
import { readFormBody } from "./criteria-form";
import { DECISION_PATH_LABELS, DIMENSION_LABELS, FEEDBACK_REASON_LABELS, IMPORTANCE_LABELS, OUTCOME_LABELS, VERDICT_LABELS, formatBrasilia, type FeedbackReason } from "./history-labels";
import { HISTORY_PAGE_TEXTS, parseHistoryNotice, type HistoryNotice } from "./notices";
import type { ApiAccess, Forbidden, PortalAuth, Redirect } from "./session";

export const HISTORY_POLICY = Object.freeze({
  /** O formulário da avaliação: quatro campos curtos (o cursor tem até 160 caracteres). */
  rateBodyMaxBytes: 512,
  /** Os nomes dos campos do formulário. */
  fields: Object.freeze({ analysis: "analise", agreement: "acordo", reason: "motivo", cursor: "cursor" }),
  /** O valor do motivo que vira `null` (o "sem motivo" do painel da extensão). */
  noReason: "nenhum",
  path: "/conta/analises",
});

/** Uma linha da tabela, já em texto de tela. */
export interface HistoryRow {
  readonly id: string;
  readonly quando: string;
  readonly nota: number;
  /** O valor do enum do veredito, só para a cor da faixa na tela (`data-faixa`); o texto é o `veredito`. */
  readonly faixa: AccountAnalysisItem["verdict"];
  readonly veredito: string;
  readonly caminho: string;
  /** A identificação da vaga (ADR-037): cada campo é `null` sem o aceite, ou quando não deu para ler. */
  readonly cargo: string | null;
  readonly empresa: string | null;
  /** Só a URL `https:` que `safeJobHref` aceitou; a página nunca põe outra coisa num `href`. */
  readonly link: string | null;
  /** O resumo da nota, uma linha por dimensão; vazio nas análises de antes do ADR-037. */
  readonly detalhe: ReadonlyArray<{ readonly dimensao: string; readonly resultado: string; readonly peso: string; readonly tom: string }>;
  readonly avaliacao: { readonly acordo: "concordo" | "discordo"; readonly texto: string } | null;
}

export type HistoryPageView =
  | { readonly kind: "sem_sessao" }
  /** A query fora da forma, ou o cursor que a API recusou: só o "Voltar ao começo". */
  | { readonly kind: "link_invalido" }
  | { readonly kind: "indisponivel"; readonly notice: HistoryNotice | null }
  | { readonly kind: "desligada"; readonly notice: HistoryNotice | null }
  | {
      readonly kind: "lista";
      readonly notice: HistoryNotice | null;
      readonly rows: readonly HistoryRow[];
      /** O cursor desta página (`null` na primeira): vai nos formulários, para a pessoa voltar à mesma página. */
      readonly cursor: string | null;
      readonly nextCursor: string | null;
    };

export interface HistoryPageInput {
  readonly sessionCookie: string | undefined;
  /** Os parâmetros da URL como o Next os entrega. */
  readonly query: Readonly<Record<string, string | readonly string[] | undefined>>;
}

export interface HistoryRateInput {
  readonly origin: string | null;
  readonly secFetchSite: string | null;
  readonly contentType: string | null;
  readonly body: ReadableStream<Uint8Array> | null;
  readonly sessionCookie: string | undefined;
}

export interface HistoryDal {
  page(input: HistoryPageInput): Promise<HistoryPageView>;
  rate(input: HistoryRateInput): Promise<Redirect | Forbidden>;
}

export interface HistoryDalDeps {
  readonly config: PortalConfig;
  readonly auth: PortalAuth;
  readonly api: ApiClient;
}

const SEM_SESSAO = Object.freeze({ kind: "sem_sessao" } as const);
const LINK_INVALIDO = Object.freeze({ kind: "link_invalido" } as const);
const FORBIDDEN = Object.freeze({ kind: "forbidden" } as const);

/** As palavras do `select` do motivo: `nenhum` vira `null`, e cada motivo do contrato vira ele mesmo. */
const REASONS: Readonly<Record<string, FeedbackReason | null>> = Object.freeze({
  [HISTORY_POLICY.noReason]: null,
  ...Object.fromEntries(Object.keys(FEEDBACK_REASON_LABELS).map((reason) => [reason, reason as FeedbackReason])),
});
const RATE_FIELDS: ReadonlySet<string> = new Set(Object.values(HISTORY_POLICY.fields));

/** A query fechada (PH2, PH3): só `cursor` e `aviso`, uma vez cada, e o cursor na forma do contrato. */
function readQuery(query: HistoryPageInput["query"]): { readonly cursor: string | null; readonly aviso: unknown } | null {
  let cursor: string | null = null;
  let aviso: unknown;
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (typeof value !== "string") return null;
    if (key === "cursor") cursor = value;
    else if (key === "aviso") aviso = value;
    else return null;
  }
  return cursor === null || AccountAnalysesCursorSchema.safeParse(cursor).success ? { cursor, aviso } : null;
}

/** O formulário exato da avaliação (PH8), ou `null`. */
function readRateForm(pairs: ReadonlyArray<readonly [string, string]>): { readonly analysisId: string; readonly request: AnalysisFeedbackRequest; readonly cursor: string | null } | null {
  const fields = new Map<string, string>();
  for (const [key, value] of pairs) {
    if (fields.has(key) || !RATE_FIELDS.has(key)) return null;
    fields.set(key, value);
  }
  const { analysis, agreement, reason, cursor } = HISTORY_POLICY.fields;
  const analysisId = fields.get(analysis) ?? "";
  const position = fields.get(cursor) ?? null;
  if (!AnalysisFeedbackParamsSchema.safeParse({ analysisId }).success) return null;
  if (position !== null && !AccountAnalysesCursorSchema.safeParse(position).success) return null;
  const word = fields.get(agreement);
  const motive = fields.get(reason);
  // O motivo só com "discordo", e sempre com ele (o `select` do formulário manda `nenhum` quando não há motivo).
  if (word === "concordo" && motive === undefined) return { analysisId, request: { agreement: "concordo", reason: null }, cursor: position };
  if (word === "discordo" && motive !== undefined && Object.hasOwn(REASONS, motive)) {
    return { analysisId, request: { agreement: "discordo", reason: REASONS[motive] ?? null }, cursor: position };
  }
  return null;
}

function feedbackText(feedback: NonNullable<AccountAnalysisItem["feedback"]>): string {
  if (feedback.agreement === "concordo") return HISTORY_PAGE_TEXTS.concordou;
  return feedback.reason === null ? HISTORY_PAGE_TEXTS.discordou : `${HISTORY_PAGE_TEXTS.discordou}: ${FEEDBACK_REASON_LABELS[feedback.reason]}`;
}

/**
 * A última conferência da URL antes do `href` (ADR-037 §4, condição 7; T73). O contrato já só aceita a forma canônica;
 * esta barreira não depende dele: `https:`, sem usuário, sem porta, sem *query* nem fragmento, e escrita como o navegador a lê.
 */
export function safeJobHref(raw: string | null): string | null {
  if (raw === null || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  return raw === `https://${url.hostname}${url.pathname}` ? raw : null;
}

function toRow(item: AccountAnalysisItem): HistoryRow {
  return {
    id: item.id,
    quando: formatBrasilia(item.createdAt),
    nota: item.score,
    faixa: item.verdict,
    veredito: VERDICT_LABELS[item.verdict],
    caminho: DECISION_PATH_LABELS[item.decisionPath],
    cargo: item.jobTitle,
    empresa: item.jobCompany,
    link: safeJobHref(item.jobUrl),
    detalhe: (item.scoreDetail ?? []).map(({ dimension, outcome, importance }) => ({
      dimensao: DIMENSION_LABELS[dimension],
      resultado: OUTCOME_LABELS[outcome],
      peso: IMPORTANCE_LABELS[importance],
      tom: outcome,
    })),
    avaliacao: item.feedback === null ? null : { acordo: item.feedback.agreement, texto: feedbackText(item.feedback) },
  };
}

export function createHistoryDal(deps: HistoryDalDeps): HistoryDal {
  const { config, auth, api } = deps;
  /** O destino de volta: a página, um aviso do catálogo e o cursor já conferido (PH11). */
  const back = (notice: HistoryNotice, cursor: string | null): string =>
    `${config.portalOrigin}${HISTORY_POLICY.path}?aviso=${notice}${cursor === null ? "" : `&cursor=${cursor}`}`;
  const redirect = (location: string, cookies: ReadonlyArray<Redirect["cookies"][number] | undefined>): Redirect => ({
    kind: "redirect",
    location,
    cookies: cookies.filter((cookie): cookie is Redirect["cookies"][number] => cookie !== undefined),
  });
  /** Sem sessão: a página inicial, com o aviso do estado (o mesmo destino das outras rotas da conta). */
  const home = (access: ApiAccess & { readonly ok: false }): Redirect =>
    redirect(access.state === "expirada" ? `${config.portalOrigin}/?aviso=sessao_expirada` : `${config.portalOrigin}/`, [access.cookie]);

  return {
    async page({ sessionCookie, query }) {
      const access = await auth.apiAccess(sessionCookie, "leitura");
      if (!access.ok) return SEM_SESSAO;
      const parsed = readQuery(query);
      if (parsed === null) return LINK_INVALIDO;
      const notice = parseHistoryNotice(parsed.aviso);
      // Uma chamada por visita, sem nova tentativa nem renovação: a página não grava cookie (o proxy já renovou).
      const read = await api.readAnalyses(access.accessToken, parsed.cursor);
      if (!read.ok) return read.reason === "cursor_recusado" ? LINK_INVALIDO : { kind: "indisponivel", notice };
      if (!read.page.analysisHistory) return { kind: "desligada", notice };
      return { kind: "lista", notice, rows: read.page.analyses.map(toRow), cursor: parsed.cursor, nextCursor: read.page.nextCursor };
    },

    async rate({ origin, secFetchSite, contentType, body, sessionCookie }) {
      if (origin !== config.portalOrigin || secFetchSite !== "same-origin") return FORBIDDEN;
      const pairs = await readFormBody(contentType, body, HISTORY_POLICY.rateBodyMaxBytes);
      const form = pairs === null ? null : readRateForm(pairs);
      if (form === null) return redirect(back("avaliacao_recusada", null), []);

      const access = await auth.apiAccess(sessionCookie, "gravacao");
      if (!access.ok) return access.state === "indisponivel" ? redirect(back("avaliacao_indisponivel", form.cursor), [access.cookie]) : home(access);
      const sent = await api.sendFeedback(access.accessToken, form.analysisId, form.request);
      if (sent.ok) return redirect(back("avaliacao_registrada", form.cursor), [access.cookie]);
      if (sent.reason === "nao_encontrada") return redirect(back("avaliacao_nao_encontrada", form.cursor), [access.cookie]);
      if (sent.reason === "nao_recebido") return redirect(back("avaliacao_indisponivel", form.cursor), [access.cookie]);
      if (sent.reason === "nao_confirmado") return redirect(back("avaliacao_nao_confirmada", form.cursor), [access.cookie]);
      // O 401: a renovação forçada decide, a partir do cookie mais novo; o pedido não se repete.
      const forced = await auth.apiAccess(access.cookie?.value ?? sessionCookie, "forcada");
      if (!forced.ok && forced.state !== "indisponivel") return home(forced);
      return redirect(back("avaliacao_indisponivel", form.cursor), [forced.cookie ?? access.cookie]);
    },
  };
}
