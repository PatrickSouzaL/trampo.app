// A DAL do histórico no portal (ADR-031 §7.10, F1-PORTAL-06), sem Next.js. Recebe o que o pedido traz (cookies, os
// parâmetros da URL, `Origin`, `Sec-Fetch-Site`, o corpo) e devolve a vista da página ou a intenção HTTP, que a página
// e a rota só traduzem.
//
// - A página: a query fechada (`cursor`, `aviso` e os filtros `veredito` e `busca`, uma vez cada) e o cursor conferido pelo contrato antes da rede
//   (PH2, PH3); uma chamada à API por visita (PH4); a falha nunca vira lista vazia nem "desligada" (PH5); só textos dos
//   catálogos (PH6).
// - A avaliação: o `Origin` exato e o `Sec-Fetch-Site` antes de ler o corpo (PH7); o formulário exato, com o id pelo
//   UUID do contrato e o cursor pelo schema, antes da rede (PH8); o dono só do JWT (PH9); "registrada" só com o 204, e
//   o 401 com uma renovação forçada, sem repetir o pedido (PH10); o destino só do `PORTAL_ORIGIN`, de um aviso do
//   catálogo e do cursor conferido (PH11).
import { AccountAnalysesCursorSchema, AccountAnalysesSearchSchema, normalizeAnalysesSearch, type AccountAnalysesSummary, type AccountAnalysisItem } from "@trampo/contracts/account";
import { AnalysisFeedbackParamsSchema, type AnalysisFeedbackRequest } from "@trampo/contracts/api";

import type { AnalysesReadFilter, ApiClient } from "./api-client";
import type { PortalConfig } from "./config";
import { readFormBody } from "./criteria-form";
import { COMPARE_POLICY, compareLines, readChoice, type CompareLine } from "./history-compare";
import { DECISION_PATH_LABELS, DIMENSION_LABELS, FEEDBACK_REASON_LABELS, IMPORTANCE_LABELS, OUTCOME_LABELS, VERDICT_LABELS, formatBrasilia, type FeedbackReason } from "./history-labels";
import { HISTORY_PAGE_TEXTS, parseHistoryNotice, type HistoryNotice } from "./notices";
import type { ApiAccess, Forbidden, PortalAuth, Redirect } from "./session";

export const HISTORY_POLICY = Object.freeze({
  /** O formulário da avaliação: seis campos curtos. O cursor tem até 160 caracteres, e a busca até 60 (12 bytes cada, codificados). */
  rateBodyMaxBytes: 1_536,
  /** Os nomes dos campos do formulário. */
  fields: Object.freeze({ analysis: "analise", agreement: "acordo", reason: "motivo", cursor: "cursor", verdict: "veredito", search: "busca" }),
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
  /** A busca digitada não serve (o tamanho ou um caractere): o formulário volta, e nada é lido. */
  | { readonly kind: "busca_invalida"; readonly notice: null; readonly filter: HistoryFilter }
  | { readonly kind: "indisponivel"; readonly notice: HistoryNotice | null }
  | { readonly kind: "desligada"; readonly notice: HistoryNotice | null }
  | {
      readonly kind: "lista";
      readonly notice: HistoryNotice | null;
      readonly rows: readonly HistoryRow[];
      /** O cursor desta página (`null` na primeira): vai nos formulários, para a pessoa voltar à mesma página. */
      readonly cursor: string | null;
      readonly nextCursor: string | null;
      readonly filter: HistoryFilter;
    };

/** A comparação de duas análises (ADR-040 D6). */
export type HistoryCompareView =
  | { readonly kind: "sem_sessao" | "indisponivel" | "desligada" }
  /** O código de outra conta, o apagado e o inventado: a mesma tela, sem dizer qual. */
  | { readonly kind: "nao_encontrada" }
  | { readonly kind: "escolha"; readonly quantas: number }
  | {
      readonly kind: "comparacao";
      readonly vagas: readonly [HistoryRow, HistoryRow];
      /** A nota da primeira menos a da segunda. */
      readonly diferenca: number;
      readonly criterios: readonly CompareLine[];
    };

/** Os filtros da página (ADR-040 D1), já conferidos: o enum do contrato e a busca normalizada. */
export type HistoryFilter = AnalysesReadFilter;

/** O painel da conta (ADR-040 D2), já em texto de tela. */
export type HistoryOverviewView =
  | { readonly kind: "sem_sessao" }
  | { readonly kind: "indisponivel" | "desligado" | "vazio" }
  | {
      readonly kind: "resumo";
      readonly total: number;
      readonly cortado: boolean;
      readonly media: number;
      readonly altamente: number;
      readonly recomendadas: number;
      /** Os três critérios que mais vezes não foram atendidos, e os três que as vagas menos informam. */
      readonly faltaram: readonly OverviewDimension[];
      readonly naoInformados: readonly OverviewDimension[];
    };
export interface OverviewDimension {
  readonly dimensao: string;
  readonly vezes: number;
}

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
  overview(sessionCookie: string | undefined): Promise<HistoryOverviewView>;
  compare(input: HistoryPageInput): Promise<HistoryCompareView>;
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

const NO_FILTER: HistoryFilter = Object.freeze({ verdict: null, search: null });
const QUERY_KEYS: ReadonlySet<string> = new Set(["cursor", "aviso", HISTORY_POLICY.fields.verdict, HISTORY_POLICY.fields.search]);
const isVerdict = (word: string): word is NonNullable<HistoryFilter["verdict"]> => Object.hasOwn(VERDICT_LABELS, word);

/** Os filtros de um formulário ou da URL. O campo vazio é sem filtro; `undefined` é um valor que não serve. */
function readFilter(verdict: string | undefined, search: string | undefined): { readonly verdict: HistoryFilter["verdict"] | undefined; readonly search: string | null | undefined } {
  const text = normalizeAnalysesSearch(search ?? "");
  return {
    verdict: verdict === undefined || verdict === "" ? null : isVerdict(verdict) ? verdict : undefined,
    search: text === "" ? null : AccountAnalysesSearchSchema.safeParse(text).success ? text : undefined,
  };
}

/** O endereço do histórico com o aviso, a posição e os filtros, sempre codificado (PH11; ADR-040 D1). */
export function historyPath({ notice, cursor = null, filter = NO_FILTER }: { readonly notice?: HistoryNotice; readonly cursor?: string | null; readonly filter?: HistoryFilter }): string {
  const query = new URLSearchParams();
  if (notice !== undefined) query.set("aviso", notice);
  if (cursor !== null) query.set("cursor", cursor);
  if (filter.verdict !== null) query.set(HISTORY_POLICY.fields.verdict, filter.verdict);
  if (filter.search !== null) query.set(HISTORY_POLICY.fields.search, filter.search);
  return query.size === 0 ? HISTORY_POLICY.path : `${HISTORY_POLICY.path}?${query.toString()}`;
}

/**
 * A query fechada (PH2, PH3): só o cursor, o aviso e os dois filtros, uma vez cada, com o cursor e o veredito na forma do
 * contrato. A busca é o único campo que a pessoa digita: a que não serve volta como `busca_invalida`, não como link quebrado.
 */
function readQuery(query: HistoryPageInput["query"]): { readonly cursor: string | null; readonly aviso: unknown; readonly filter: HistoryFilter; readonly searchOk: boolean } | null {
  const fields = new Map<string, string>();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (typeof value !== "string" || !QUERY_KEYS.has(key)) return null;
    fields.set(key, value);
  }
  const cursor = fields.get("cursor") ?? null;
  if (cursor !== null && !AccountAnalysesCursorSchema.safeParse(cursor).success) return null;
  const { verdict, search } = readFilter(fields.get(HISTORY_POLICY.fields.verdict), fields.get(HISTORY_POLICY.fields.search));
  if (verdict === undefined) return null;
  return { cursor, aviso: fields.get("aviso"), filter: { verdict, search: search ?? null }, searchOk: search !== undefined };
}

/** O formulário exato da avaliação (PH8), ou `null`. */
function readRateForm(pairs: ReadonlyArray<readonly [string, string]>): { readonly analysisId: string; readonly request: AnalysisFeedbackRequest; readonly cursor: string | null; readonly filter: HistoryFilter } | null {
  const fields = new Map<string, string>();
  for (const [key, value] of pairs) {
    if (fields.has(key) || !RATE_FIELDS.has(key)) return null;
    fields.set(key, value);
  }
  const { analysis, agreement, reason, cursor, verdict, search } = HISTORY_POLICY.fields;
  const analysisId = fields.get(analysis) ?? "";
  const position = fields.get(cursor) ?? null;
  if (!AnalysisFeedbackParamsSchema.safeParse({ analysisId }).success) return null;
  if (position !== null && !AccountAnalysesCursorSchema.safeParse(position).success) return null;
  const filter = readFilter(fields.get(verdict), fields.get(search));
  if (filter.verdict === undefined || filter.search === undefined) return null;
  const place = { cursor: position, filter: { verdict: filter.verdict, search: filter.search } };
  const word = fields.get(agreement);
  const motive = fields.get(reason);
  // O motivo só com "discordo", e sempre com ele (o `select` do formulário manda `nenhum` quando não há motivo).
  if (word === "concordo" && motive === undefined) return { analysisId, request: { agreement: "concordo", reason: null }, ...place };
  if (word === "discordo" && motive !== undefined && Object.hasOwn(REASONS, motive)) {
    return { analysisId, request: { agreement: "discordo", reason: REASONS[motive] ?? null }, ...place };
  }
  return null;
}

/** A avaliação em texto, na página e na planilha. */
export function feedbackText(feedback: NonNullable<AccountAnalysisItem["feedback"]>): string {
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

/** Quantos critérios cada lista do painel mostra. */
const OVERVIEW_TOP = 3;

function toOverview(summary: AccountAnalysesSummary): HistoryOverviewView {
  if (!summary.analysisHistory) return { kind: "desligado" };
  if (summary.averageScore === null) return { kind: "vazio" };
  // O empate fica na ordem do catálogo, para o painel não trocar de ordem entre duas visitas.
  const order = Object.keys(DIMENSION_LABELS);
  const top = (count: "missed" | "notInformed"): OverviewDimension[] =>
    [...summary.dimensions]
      .filter((row) => row[count] > 0)
      .sort((a, b) => b[count] - a[count] || order.indexOf(a.dimension) - order.indexOf(b.dimension))
      .slice(0, OVERVIEW_TOP)
      .map((row) => ({ dimensao: DIMENSION_LABELS[row.dimension], vezes: row[count] }));
  return {
    kind: "resumo",
    total: summary.total,
    cortado: summary.truncated,
    media: summary.averageScore,
    altamente: summary.verdicts.altamente_recomendado,
    recomendadas: summary.verdicts.recomendado,
    faltaram: top("missed"),
    naoInformados: top("notInformed"),
  };
}

export function createHistoryDal(deps: HistoryDalDeps): HistoryDal {
  const { config, auth, api } = deps;
  /** O destino de volta: a página, um aviso do catálogo e o cursor já conferido (PH11). */
  const back = (notice: HistoryNotice, place: { readonly cursor: string | null; readonly filter: HistoryFilter } | null): string =>
    `${config.portalOrigin}${historyPath({ notice, ...place })}`;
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
      if (!parsed.searchOk) return { kind: "busca_invalida", notice: null, filter: parsed.filter };
      const read = await api.readAnalyses(access.accessToken, parsed.cursor, undefined, parsed.filter);
      if (!read.ok) return read.reason === "cursor_recusado" ? LINK_INVALIDO : { kind: "indisponivel", notice };
      if (!read.page.analysisHistory) return { kind: "desligada", notice };
      return { kind: "lista", notice, rows: read.page.analyses.map(toRow), cursor: parsed.cursor, nextCursor: read.page.nextCursor, filter: parsed.filter };
    },

    async compare({ sessionCookie, query }) {
      const access = await auth.apiAccess(sessionCookie, "leitura");
      if (!access.ok) return SEM_SESSAO;
      const choice = readChoice(query[COMPARE_POLICY.field]);
      if (choice.kind === "escolha") return choice;
      if (choice.kind === "fora_da_forma") return { kind: "nao_encontrada" };
      const read = await api.readPair(access.accessToken, choice.ids);
      if (!read.ok) return { kind: "indisponivel" };
      if (!read.result.analysisHistory) return { kind: "desligada" };
      if (read.result.pair === null) return { kind: "nao_encontrada" };
      const [a, b] = read.result.pair;
      return { kind: "comparacao", vagas: [toRow(a), toRow(b)], diferenca: a.score - b.score, criterios: compareLines(a, b) };
    },

    async overview(sessionCookie) {
      const access = await auth.apiAccess(sessionCookie, "leitura");
      if (!access.ok) return SEM_SESSAO;
      const read = await api.readSummary(access.accessToken);
      return read.ok ? toOverview(read.summary) : { kind: "indisponivel" };
    },

    async rate({ origin, secFetchSite, contentType, body, sessionCookie }) {
      if (origin !== config.portalOrigin || secFetchSite !== "same-origin") return FORBIDDEN;
      const pairs = await readFormBody(contentType, body, HISTORY_POLICY.rateBodyMaxBytes);
      const form = pairs === null ? null : readRateForm(pairs);
      if (form === null) return redirect(back("avaliacao_recusada", null), []);

      const access = await auth.apiAccess(sessionCookie, "gravacao");
      if (!access.ok) return access.state === "indisponivel" ? redirect(back("avaliacao_indisponivel", form), [access.cookie]) : home(access);
      const sent = await api.sendFeedback(access.accessToken, form.analysisId, form.request);
      if (sent.ok) return redirect(back("avaliacao_registrada", form), [access.cookie]);
      if (sent.reason === "nao_encontrada") return redirect(back("avaliacao_nao_encontrada", form), [access.cookie]);
      if (sent.reason === "nao_recebido") return redirect(back("avaliacao_indisponivel", form), [access.cookie]);
      if (sent.reason === "nao_confirmado") return redirect(back("avaliacao_nao_confirmada", form), [access.cookie]);
      // O 401: a renovação forçada decide, a partir do cookie mais novo; o pedido não se repete.
      const forced = await auth.apiAccess(access.cookie?.value ?? sessionCookie, "forcada");
      if (!forced.ok && forced.state !== "indisponivel") return home(forced);
      return redirect(back("avaliacao_indisponivel", form), [forced.cookie ?? access.cookie]);
    },
  };
}
