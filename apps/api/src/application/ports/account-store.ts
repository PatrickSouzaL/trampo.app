// A conta do usuário no banco (ADR-029 D2 a D4): a exclusão pela função `delete_own_account` e as duas listas da
// exportação. O adapter em Supabase fica em infrastructure/persistence e entra sempre embrulhado no AccountService
// (prazo e revalidação). Como nos critérios, o dono vem do `sub` verificado, e o token só trafega: é o mesmo já
// verificado nesta requisição, levado ao PostgREST para a RLS e o `auth.uid()` valerem.
import type { AccountAnalysisItem, AccountDeleteResult, AccountSettings, AnalysisHistoryResult, ExportedAnalysis, ExportedFeedback } from "@trampo/contracts/account";

export interface AccountSubject {
  readonly userId: string;
  readonly accessToken: string;
}

/**
 * `done: false` é sempre `unavailable`: banco fora do ar, prazo, resposta fora das três palavras. NÃO prova que nada
 * foi apagado (a função pode ter terminado depois do prazo).
 */
export type AccountDeletion =
  | { readonly done: true; readonly result: AccountDeleteResult }
  | { readonly done: false; readonly unavailable: true };

/** As listas já cortadas no teto do contrato, da mais nova para a mais velha. `found: false` é sempre `unavailable`. */
export type AccountRecords =
  | {
      readonly found: true;
      readonly analyses: readonly ExportedAnalysis[];
      readonly analysesTruncated: boolean;
      readonly feedback: readonly ExportedFeedback[];
      readonly feedbackTruncated: boolean;
    }
  | { readonly found: false; readonly unavailable: true };

/** A opção do histórico (ADR-031 §7.2 D6.5): sem linha no banco é desligada. `found: false` é sempre `unavailable`. */
export type AccountSettingsLookup =
  | { readonly found: true; readonly settings: AccountSettings }
  | { readonly found: false; readonly unavailable: true };

/**
 * A palavra da função do banco, já conferida contra o pedido (ADR-031 §7.2 D6.2). `done: false` é sempre `unavailable`,
 * e NÃO prova que nada mudou (a função pode ter terminado depois do prazo).
 */
export type AnalysisHistoryChange =
  | { readonly done: true; readonly result: AnalysisHistoryResult }
  | { readonly done: false; readonly unavailable: true };

/**
 * A posição no histórico (ADR-031 §7.9 D9.2): o `created_at` CRU do Postgres (microssegundos, com fuso) e o id da linha.
 * Nunca a data convertida do contrato, que pularia as linhas do mesmo milissegundo.
 */
export interface AnalysesCursor {
  readonly key: string;
  readonly id: string;
}

/** Uma linha do histórico: o registro mínimo, a avaliação já dada e a posição crua dela. */
export interface AnalysisHistoryRow {
  readonly analysis: ExportedAnalysis;
  readonly feedback: AccountAnalysisItem["feedback"];
  readonly cursor: AnalysesCursor;
}

/** Uma página do histórico, da mais nova para a mais velha. `found: false` é sempre `unavailable`. */
export type AnalysesPageRead = { readonly found: true; readonly rows: readonly AnalysisHistoryRow[] } | { readonly found: false; readonly unavailable: true };

/** Os filtros do histórico (ADR-040 D1), já conferidos pelo contrato; `null` é sem filtro. */
export interface AnalysesFilter {
  readonly verdict: AccountAnalysisItem["verdict"] | null;
  readonly search: string | null;
}

/** O que o painel soma de cada análise (ADR-040 D2): só a nota e enums. */
export type AnalysisScoreRow = Pick<ExportedAnalysis, "verdict" | "score" | "scoreDetail">;
export type AnalysisScoresRead =
  | { readonly found: true; readonly rows: readonly AnalysisScoreRow[]; readonly truncated: boolean }
  | { readonly found: false; readonly unavailable: true };

export interface AccountStore {
  /** Apaga a conta do dono do token. Nunca rejeita: qualquer falha é `unavailable`. */
  deleteOwn(subject: AccountSubject, signal?: AbortSignal): Promise<AccountDeletion>;
  /** As análises e as avaliações do dono. Nunca rejeita: qualquer falha é `unavailable`. */
  records(subject: AccountSubject, signal?: AbortSignal): Promise<AccountRecords>;
  /** A opção do histórico do dono. Nunca rejeita: qualquer falha é `unavailable`, nunca "desligada". */
  settings(subject: AccountSubject, signal?: AbortSignal): Promise<AccountSettingsLookup>;
  /** Liga (`true`) ou desliga e apaga (`false`) o histórico do dono. Nunca rejeita. */
  setAnalysisHistory(subject: AccountSubject, enabled: boolean, signal?: AbortSignal): Promise<AnalysisHistoryChange>;
  /** Liga (`true`) ou desliga e apaga (`false`) o cargo, a empresa e o link do dono (ADR-037 D-37-3 A). Nunca rejeita. */
  setJobIdentity(subject: AccountSubject, enabled: boolean, signal?: AbortSignal): Promise<AnalysisHistoryChange>;
  /**
   * Até `limit` análises do dono depois do cursor (ou desde a mais nova), com as avaliações delas (ADR-031 §7.9 D9.3).
   * O filtro escolhe entre as linhas do dono. Nunca rejeita: qualquer falha é `unavailable`, nunca uma página parcial.
   */
  analysesPage(subject: AccountSubject, cursor: AnalysesCursor | null, limit: number, signal?: AbortSignal, filter?: AnalysesFilter): Promise<AnalysesPageRead>;
  /**
   * As análises do dono com um dos dois códigos, com as avaliações delas (ADR-040 D6), em qualquer ordem. A que não é dele,
   * ou não existe, só não vem. Nunca rejeita: qualquer falha é `unavailable`, nunca "não encontrada".
   */
  analysesByIds(subject: AccountSubject, ids: readonly [string, string], signal?: AbortSignal): Promise<AnalysesPageRead>;
  /** As notas e os enums das ACCOUNT_SUMMARY_MAX_ROWS análises mais novas do dono. Nunca rejeita. */
  analysisScores(subject: AccountSubject, signal?: AbortSignal): Promise<AnalysisScoresRead>;
}
