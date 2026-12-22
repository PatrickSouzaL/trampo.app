// AccountStore sobre o PostgREST do Supabase (ADR-029 D2 a D4). A exclusão chama a função `delete_own_account` por
// RPC com o token do dono: sem service_role e sem chave secret, a função só apaga a conta do `sub` do próprio JWT. As
// duas listas da exportação saem por `select` com colunas explícitas, o filtro pelo dono (a RLS é a segunda barreira),
// da mais nova para a mais velha. Entra no compose-app sempre embrulhado no AccountService. Nunca rejeita, e nenhuma
// linha fora da forma passa.
//
// Paginação (ADR-031 D5, §7.3): páginas de 1.000 linhas (o `max_rows` do PostgREST) por cursor de chave composta, do
// mais novo para o mais velho, com o filtro `or` na borda exata: `(k.lt."v",and(k.eq."v",id.lt.<id>))`. O cursor leva o
// valor CRU que o Postgres devolveu (em microssegundos), nunca a data convertida do contrato (em milissegundos), que
// pularia linhas do mesmo milissegundo. Até 10 páginas por lista; depois, uma sonda de 1 linha só liga a marca de
// corte. Qualquer página que falha, ou sai da forma, derruba a lista inteira: nunca um arquivo pela metade.
//
// A opção do histórico (ADR-031 §7.2 D6.2 e D6.5): a leitura é um `select` só da coluna `analysis_history` da
// `user_settings` com o filtro pelo dono (sem linha = desligada); ligar e desligar chamam as duas funções do banco por
// RPC, e a palavra que volta tem de ser a do pedido. Só o booleano exato escolhe a função: desligar apaga.
//
// O histórico no portal (ADR-031 §7.9 D9.3): uma página pelo mesmo `select` da exportação (colunas, dono, ordem e o `or`
// de borda exata com o valor cru), com o `limit` pedido (a linha a mais é do serviço), e depois as avaliações só dos
// ids dessa página (`analysis_id=in.(…)`, com o filtro pelo dono). Qualquer leitura que falha, ou sai da forma, derruba
// a página inteira. O cursor chega já conferido pelo serviço (a data crua sem aspas, vírgula nem parênteses).
import { AccountDeleteResultSchema, AnalysisHistoryResultSchema, type ExportedAnalysis, type ExportedFeedback } from "@trampo/contracts/account";
import { DecisionPathSchema, VerdictSchema } from "@trampo/contracts/analysis-report";
import { JobCompanySchema, JobIdentityTitleSchema, JobUrlSchema, ScoreDetailSchema } from "@trampo/contracts/job-identity";
import { ACCOUNT_ANALYSES_PAGE_ROWS, ACCOUNT_EXPORT_MAX_ROWS, ACCOUNT_SUMMARY_MAX_ROWS } from "@trampo/contracts/limits";
import { z } from "zod";

import type {
  AccountDeletion,
  AnalysesFilter,
  AnalysesPageRead,
  AnalysisScoresRead,
  AnalysisHistoryRow,
  AccountRecords,
  AccountSettingsLookup,
  AccountStore,
  AccountSubject,
  AnalysisHistoryChange,
} from "../../application/ports/account-store.js";
import type { PostgrestUserClient } from "../supabase/postgrest-user-client.js";

export const ACCOUNT_DELETE_FUNCTION = "delete_own_account";
/** As duas funções da opção do histórico (ADR-031 §7.2 D6.2). */
export const ANALYSIS_HISTORY_FUNCTIONS = Object.freeze({ ligar: "enable_analysis_history", desligar: "disable_analysis_history" } as const);
/** As duas funções do aceite da identificação da vaga (ADR-037 §8). */
export const JOB_IDENTITY_FUNCTIONS = Object.freeze({ ligar: "enable_job_identity", desligar: "disable_job_identity" } as const);
/** As colunas das duas opções, e só elas. */
export const SETTINGS_SELECT = "analysis_history,job_identity";
/** As colunas de cada lista, e só elas: nada do `user_id`. */
export const ANALYSES_SELECT = "id,created_at,decision_path,verdict,score,score_detail,job_company,job_title,job_url";
export const FEEDBACK_SELECT = "analysis_id,agreement,reason,updated_at";
/** As colunas da avaliação no histórico: só o acordo e o motivo de cada id. */
export const HISTORY_FEEDBACK_SELECT = "analysis_id,agreement,reason";
/** As colunas do painel (ADR-040 D2): a nota e os enums, sem id, data, cargo, empresa nem link. */
export const SCORES_SELECT = "verdict,score,score_detail";
/** O tamanho da página: o `max_rows` do PostgREST do Supabase (ADR-031 D5). */
export const ACCOUNT_EXPORT_PAGE_ROWS = 1_000;
/** Páginas por lista até o teto do contrato. */
const MAX_PAGES = Math.ceil(ACCOUNT_EXPORT_MAX_ROWS / ACCOUNT_EXPORT_PAGE_ROWS);

/** O `timestamptz` como o PostgREST o escreve (com fuso), convertido depois para o ISO em UTC do contrato. */
const Timestamp = z.iso.datetime({ offset: true });

const AnalysisRowsSchema = z
  .array(
    z.strictObject({
      id: z.uuid(),
      created_at: Timestamp,
      decision_path: DecisionPathSchema,
      verdict: VerdictSchema,
      score: z.int().min(0).max(100),
      // ADR-037: o banco é menos estrito que o contrato, e o dono grava direto no PostgREST. O valor que só o contrato
      // recusa vira `null` no próprio campo, sem derrubar o histórico nem a exportação inteira.
      score_detail: ScoreDetailSchema.nullable().catch(null),
      job_company: JobCompanySchema.nullable().catch(null),
      job_title: JobIdentityTitleSchema.nullable().catch(null),
      job_url: JobUrlSchema.nullable().catch(null),
    }),
  )
  .max(ACCOUNT_EXPORT_PAGE_ROWS);

const PairIdsSchema = z.tuple([z.uuid(), z.uuid()]);

const ScoreRowsSchema = z.array(AnalysisRowsSchema.element.pick({ verdict: true, score: true, score_detail: true })).max(ACCOUNT_SUMMARY_MAX_ROWS);

const FeedbackRowsSchema = z
  .array(
    z.strictObject({
      analysis_id: z.uuid(),
      agreement: z.enum(["concordo", "discordo"]),
      reason: z.enum(["nota_alta_demais", "nota_baixa_demais", "fato_extraido_errado", "veredito_errado", "outro"]).nullable(),
      updated_at: Timestamp,
    }),
  )
  .max(ACCOUNT_EXPORT_PAGE_ROWS);

/** O cursor: o valor cru da chave e o id da última linha da página anterior (os dois já validados pelo schema). */
interface Cursor {
  readonly key: string;
  readonly id: string;
}

/** Uma lista paginada: a tabela, as colunas, as chaves do cursor, o schema de uma página e a conversão de cada linha. */
interface ListSpec<Row, Out> {
  readonly table: "analyses" | "analysis_feedback";
  readonly select: string;
  readonly keyColumn: string;
  readonly idColumn: string;
  readonly rows: z.ZodType<Row[]>;
  readonly cursorOf: (row: Row) => Cursor;
  readonly toOut: (row: Row) => Out;
}

type ListRead<Out> = { readonly rows: readonly Out[]; readonly truncated: boolean } | null;

const ANALYSES_LIST: ListSpec<z.infer<typeof AnalysisRowsSchema>[number], ExportedAnalysis> = {
  table: "analyses",
  select: ANALYSES_SELECT,
  keyColumn: "created_at",
  idColumn: "id",
  rows: AnalysisRowsSchema,
  cursorOf: (row) => ({ key: row.created_at, id: row.id }),
  toOut: (row) => ({
    id: row.id,
    createdAt: utc(row.created_at),
    decisionPath: row.decision_path,
    verdict: row.verdict,
    score: row.score,
    scoreDetail: row.score_detail,
    jobCompany: row.job_company,
    jobTitle: row.job_title,
    jobUrl: row.job_url,
  }),
};

const FEEDBACK_LIST: ListSpec<z.infer<typeof FeedbackRowsSchema>[number], ExportedFeedback> = {
  table: "analysis_feedback",
  select: FEEDBACK_SELECT,
  keyColumn: "updated_at",
  idColumn: "analysis_id",
  rows: FeedbackRowsSchema,
  cursorOf: (row) => ({ key: row.updated_at, id: row.analysis_id }),
  toOut: (row) => ({ analysisId: row.analysis_id, agreement: row.agreement, reason: row.reason, updatedAt: utc(row.updated_at) }),
};

/** As avaliações de uma página do histórico: no máximo uma por análise (a chave primária é a análise). */
const HistoryFeedbackRowsSchema = z
  .array(
    z.strictObject({
      analysis_id: z.uuid(),
      agreement: z.enum(["concordo", "discordo"]),
      reason: z.enum(["nota_alta_demais", "nota_baixa_demais", "fato_extraido_errado", "veredito_errado", "outro"]).nullable(),
    }),
  )
  .max(ACCOUNT_ANALYSES_PAGE_ROWS + 1);

/** No máximo uma linha (a chave primária é o dono), só as colunas pedidas. */
const SettingsRowsSchema = z.array(z.strictObject({ analysis_history: z.boolean(), job_identity: z.boolean() })).max(1);

const DELETE_UNAVAILABLE: AccountDeletion = { done: false, unavailable: true };
const SETTINGS_UNAVAILABLE: AccountSettingsLookup = { found: false, unavailable: true };
const CHANGE_UNAVAILABLE: AnalysisHistoryChange = { done: false, unavailable: true };
const RECORDS_UNAVAILABLE: AccountRecords = { found: false, unavailable: true };
const PAGE_UNAVAILABLE: AnalysesPageRead = { found: false, unavailable: true };
const SCORES_UNAVAILABLE: AnalysisScoresRead = { found: false, unavailable: true };
const NO_FILTER: AnalysesFilter = Object.freeze({ verdict: null, search: null });

/** As letras que o português acentua, uma família por linha: a lista fechada da busca sem acento (ADR-040 D5). */
const LETTER_FAMILIES = ["aáàâã", "eéê", "ií", "oóôõ", "uúü", "cç"] as const;
const LETTER_CLASS: ReadonlyMap<string, string> = new Map(LETTER_FAMILIES.flatMap((family) => [...family].map((letter) => [letter, `[${family}]`] as const)));

/**
 * O texto da pessoa como um "contém" do `imatch` (o `~*` do Postgres), já entre aspas para a árvore lógica do PostgREST
 * (ADR-040 D5). Três camadas, nesta ordem: a letra acentuável vira a classe da família dela, só da lista acima; todo
 * metacaractere de regex ganha a barra; e a citação do PostgREST (a barra e as aspas). Nenhum quantificador, grupo nem
 * alternativa sai do texto, então o custo é o de uma varredura.
 */
export function searchPattern(search: string): string {
  const regex = [...search].map((char) => LETTER_CLASS.get(char.toLowerCase()) ?? char.replace(/[\\^$.|?*+()[\]{}]/, "\\$&")).join("");
  return `"${regex.replace(/[\\"]/g, "\\$&")}"`;
}

function utc(timestamp: string): string {
  return new Date(timestamp).toISOString();
}

export interface SupabaseAccountStoreDeps {
  /** Cliente de usuário próprio da conta: prazo e teto de leitura maiores que os dos critérios (ADR-029 D3 e D4). */
  readonly client: PostgrestUserClient;
}

export function createSupabaseAccountStore(deps: SupabaseAccountStoreDeps): AccountStore {
  const { client } = deps;

  /** Uma página: `limit` linhas depois do cursor, ou `null` se a leitura falha ou sai da forma. */
  const page = async <Row, Out>(spec: ListSpec<Row, Out>, subject: AccountSubject, cursor: Cursor | null, limit: number, signal: AbortSignal | undefined, filter: AnalysesFilter = NO_FILTER): Promise<Row[] | null> => {
    const query: Record<string, string> = {
      select: spec.select,
      user_id: `eq.${subject.userId}`,
      order: `${spec.keyColumn}.desc,${spec.idColumn}.desc`,
      limit: String(limit),
    };
    // A borda exata da chave composta, do mais novo para o mais velho. O valor da chave é citado (tem `.`, `:` e `+`).
    const edge = cursor === null ? null : `(${spec.keyColumn}.lt."${cursor.key}",and(${spec.keyColumn}.eq."${cursor.key}",${spec.idColumn}.lt.${cursor.id}))`;
    const pattern = filter.search === null ? null : searchPattern(filter.search);
    const match = pattern === null ? null : `(job_title.imatch.${pattern},job_company.imatch.${pattern})`;
    if (filter.verdict !== null) query["verdict"] = `eq.${filter.verdict}`;
    // As duas alternativas juntas vão num `and` explícito: a posição na lista e a busca valem ao mesmo tempo.
    if (edge !== null && match !== null) query["and"] = `(or${edge},or${match})`;
    else if (edge !== null || match !== null) query["or"] = (edge ?? match) as string;
    const read = await client.select(spec.table, query, subject.accessToken, signal);
    if (!read.ok) return null;
    const parsed = spec.rows.safeParse(read.value);
    return parsed.success ? parsed.data : null;
  };

  /** As avaliações das análises já lidas, só pelos códigos delas; a falha derruba a leitura inteira. */
  const withFeedback = async (analyses: ReadonlyArray<z.infer<typeof AnalysisRowsSchema>[number]>, subject: AccountSubject, signal: AbortSignal | undefined): Promise<AnalysesPageRead> => {
    const feedback = new Map<string, AnalysisHistoryRow["feedback"]>();
    if (analyses.length > 0) {
      const query = { select: HISTORY_FEEDBACK_SELECT, user_id: `eq.${subject.userId}`, analysis_id: `in.(${analyses.map((row) => row.id).join(",")})` };
      const read = await client.select("analysis_feedback", query, subject.accessToken, signal);
      if (!read.ok) return PAGE_UNAVAILABLE;
      const parsed = HistoryFeedbackRowsSchema.safeParse(read.value);
      if (!parsed.success) return PAGE_UNAVAILABLE;
      for (const row of parsed.data) feedback.set(row.analysis_id, { agreement: row.agreement, reason: row.reason });
    }
    return {
      found: true,
      rows: analyses.map((row) => ({ analysis: ANALYSES_LIST.toOut(row), feedback: feedback.get(row.id) ?? null, cursor: ANALYSES_LIST.cursorOf(row) })),
    };
  };

  /** A lista inteira, página por página, até o teto do contrato; `null` se qualquer página falha. */
  const readAll = async <Row, Out>(spec: ListSpec<Row, Out>, subject: AccountSubject, signal: AbortSignal | undefined): Promise<ListRead<Out>> => {
    const rows: Out[] = [];
    let cursor: Cursor | null = null;
    for (let index = 0; index < MAX_PAGES; index += 1) {
      const current = await page(spec, subject, cursor, ACCOUNT_EXPORT_PAGE_ROWS, signal);
      if (current === null) return null;
      for (const row of current) rows.push(spec.toOut(row));
      const last = current.at(-1);
      if (current.length < ACCOUNT_EXPORT_PAGE_ROWS || last === undefined) return { rows, truncated: false };
      cursor = spec.cursorOf(last);
    }
    // O teto cheio: uma linha a mais só diz se houve corte, e nunca sai.
    const probe = await page(spec, subject, cursor, 1, signal);
    return probe === null ? null : { rows, truncated: probe.length > 0 };
  };

  /** Liga ou desliga uma opção pela função dela: só o booleano exato a escolhe (as duas de desligar apagam). */
  const switchOption = async (functions: typeof ANALYSIS_HISTORY_FUNCTIONS | typeof JOB_IDENTITY_FUNCTIONS, subject: AccountSubject, enabled: boolean, signal: AbortSignal | undefined): Promise<AnalysisHistoryChange> => {
    if (typeof enabled !== "boolean") return CHANGE_UNAVAILABLE;
    const called = await client.rpc(enabled ? functions.ligar : functions.desligar, subject.accessToken, signal);
    if (!called.ok) return CHANGE_UNAVAILABLE;
    const result = AnalysisHistoryResultSchema.safeParse(called.value);
    // A palavra tem de ser a do pedido: `ligado` para ligar, `desligado` para desligar.
    return result.success && result.data === (enabled ? "ligado" : "desligado") ? { done: true, result: result.data } : CHANGE_UNAVAILABLE;
  };

  return {
    async deleteOwn(subject, signal) {
      const called = await client.rpc(ACCOUNT_DELETE_FUNCTION, subject.accessToken, signal);
      if (!called.ok) return DELETE_UNAVAILABLE;
      const result = AccountDeleteResultSchema.safeParse(called.value);
      return result.success ? { done: true, result: result.data } : DELETE_UNAVAILABLE;
    },

    async settings(subject, signal) {
      const read = await client.select("user_settings", { select: SETTINGS_SELECT, user_id: `eq.${subject.userId}` }, subject.accessToken, signal);
      if (!read.ok) return SETTINGS_UNAVAILABLE;
      const rows = SettingsRowsSchema.safeParse(read.value);
      if (!rows.success) return SETTINGS_UNAVAILABLE;
      const analysisHistory = rows.data[0]?.analysis_history === true;
      // A identificação nunca vale sem o histórico (SR-35), mesmo que o banco um dia discorde.
      return { found: true, settings: { analysisHistory, jobIdentity: analysisHistory && rows.data[0]?.job_identity === true } };
    },

    setAnalysisHistory: (subject, enabled, signal) => switchOption(ANALYSIS_HISTORY_FUNCTIONS, subject, enabled, signal),
    setJobIdentity: (subject, enabled, signal) => switchOption(JOB_IDENTITY_FUNCTIONS, subject, enabled, signal),

    async analysesPage(subject, cursor, limit, signal, filter) {
      // Só a página do histórico e a linha a mais: nada de ler a lista inteira por este caminho.
      if (!Number.isInteger(limit) || limit < 1 || limit > ACCOUNT_ANALYSES_PAGE_ROWS + 1) return PAGE_UNAVAILABLE;
      const current = await page(ANALYSES_LIST, subject, cursor, limit, signal, filter);
      return current === null ? PAGE_UNAVAILABLE : withFeedback(current, subject, signal);
    },

    async analysesByIds(subject, ids, signal) {
      // Só o UUID entra no filtro cru: nada do texto do pedido fecha o parêntese.
      if (!PairIdsSchema.safeParse(ids).success) return PAGE_UNAVAILABLE;
      const query = { select: ANALYSES_SELECT, user_id: `eq.${subject.userId}`, id: `in.(${ids.join(",")})`, limit: "2" };
      const read = await client.select("analyses", query, subject.accessToken, signal);
      if (!read.ok) return PAGE_UNAVAILABLE;
      const parsed = AnalysisRowsSchema.max(2).safeParse(read.value);
      return parsed.success ? withFeedback(parsed.data, subject, signal) : PAGE_UNAVAILABLE;
    },

    async analysisScores(subject, signal) {
      const query = { select: SCORES_SELECT, user_id: `eq.${subject.userId}`, order: "created_at.desc,id.desc", limit: String(ACCOUNT_SUMMARY_MAX_ROWS) };
      const read = await client.select("analyses", query, subject.accessToken, signal);
      if (!read.ok) return SCORES_UNAVAILABLE;
      const parsed = ScoreRowsSchema.safeParse(read.value);
      if (!parsed.success) return SCORES_UNAVAILABLE;
      // Com o teto cheio, pode haver mais: o painel diz "as mais recentes", sem uma segunda leitura.
      return { found: true, rows: parsed.data.map((row) => ({ verdict: row.verdict, score: row.score, scoreDetail: row.score_detail })), truncated: parsed.data.length === ACCOUNT_SUMMARY_MAX_ROWS };
    },

    async records(subject, signal) {
      // As duas listas em paralelo; dentro de cada uma, as páginas em série (o cursor vem da página anterior).
      const [analyses, feedback] = await Promise.all([readAll(ANALYSES_LIST, subject, signal), readAll(FEEDBACK_LIST, subject, signal)]);
      if (analyses === null || feedback === null) return RECORDS_UNAVAILABLE;
      return {
        found: true,
        analyses: analyses.rows,
        analysesTruncated: analyses.truncated,
        feedback: feedback.rows,
        feedbackTruncated: feedback.truncated,
      };
    },
  };
}
