// Exportar e excluir a conta (ADR-029 D3 e D4; SR-16). Os dois casos de uso em volta do AccountStore, no molde do
// CriteriaGuard: a entrada é conferida antes de tocar na porta, a porta ganha um prazo (withDeadline) e a resposta é
// revalidada por schema estrito. Exceção, rejeição, demora ou resposta fora do contrato viram `indisponivel` (503).
//
// - Exclusão: `indisponivel` NÃO prova que nada foi apagado; sem nova tentativa aqui. `ja_excluida` conta como
//   `excluida` (repetir o pedido é seguro).
// - Exportação: falha fechada. Se os critérios, as listas ou a identidade (F1-PORTAL-05, ADR-029 §7 P3: o e-mail, os
//   provedores e a data da conta, lidos com o Bearer do próprio usuário) não vierem, não sai documento nenhum: nunca um
//   arquivo pela metade parecendo completo. O documento é reparseado pelo AccountExportSchema antes de sair.
// - A opção do histórico (ADR-031 §7.2 D6.5): a leitura revalidada pelo AccountSettingsSchema (falha nunca vira
//   "desligada"); ligar e desligar só com o booleano exato, e só a palavra do pedido confirma. `indisponivel` NÃO
//   prova que nada mudou (desligar pode ter apagado depois do prazo).
// - O histórico no portal (ADR-031 §7.9 D9.3): o cursor conferido antes de qualquer leitura; a opção desligada dá a
//   lista vazia sem ler as análises; a página pede uma linha a mais só para saber se há próxima; qualquer falha, demora
//   ou linha fora da forma dá `indisponivel`, nunca uma página parcial.
// Nunca rejeita, e nada do `sub`, do token ou dos dados vai a log.
import {
  type AccountAnalysesPage,
  type AccountAnalysesPair,
  type AccountAnalysesSummary,
  type AccountExport,
  type AccountSettings,
  AccountAnalysisItemSchema,
  type AnalysisHistoryResult,
  AccountDeleteResultSchema,
  AccountExportSchema,
  AccountSettingsSchema,
  ACCOUNT_EXPORT_SCHEMA_VERSION,
  ACCOUNT_SCHEMA_VERSION,
  ExportedAnalysisSchema,
  ExportedFeedbackSchema,
  ExportedIdentitySchema,
} from "@trampo/contracts/account";
import { ACCESS_TOKEN_MAX_CHARS, ACCOUNT_ANALYSES_PAGE_ROWS, ACCOUNT_EXPORT_MAX_ROWS, ACCOUNT_SUMMARY_MAX_ROWS } from "@trampo/contracts/limits";
import { z } from "zod";

import type {
  AccountDeletion,
  AnalysesCursor,
  AnalysesFilter,
  AnalysesPageRead,
  AnalysisScoresRead,
  AnalysisHistoryRow,
  AccountRecords,
  AccountSettingsLookup,
  AccountStore,
  AccountSubject,
  AnalysisHistoryChange,
} from "../ports/account-store.js";
import type { AccountIdentityRead, AccountIdentityReader } from "../ports/account-identity.js";
import type { Clock } from "../ports/clock.js";
import type { CriteriaLookup, CriteriaReader } from "../ports/criteria-repository.js";
import type { AccountEvent, Telemetry } from "../ports/telemetry.js";
import { withDeadline } from "../shared/with-deadline.js";
import { summarizeAnalyses } from "./analyses-summary.js";
import { RAW_TIMESTAMP, decodeAnalysesCursor, encodeAnalysesCursor } from "./analyses-cursor.js";

/** Hipóteses da Fase 1 (PostgREST na mesma região), calibradas no S-5. Mudam só por ADR. */
export const ACCOUNT_SERVICE_POLICY = {
  /** A exclusão apaga em cascata: mais folga que o 1 s dos critérios. O cliente HTTP da conta fica logo abaixo. */
  deleteTimeoutMs: 2_000,
  /** A identidade na exportação (ADR-029 §7 P2): uma leitura curta no GoTrue, com o Bearer do próprio usuário. */
  identityTimeoutMs: 1_500,
  /** As duas listas inteiras, em até 10 páginas cada (ADR-031 D5): falha de qualquer página derruba a exportação. */
  recordsTimeoutMs: 10_000,
  /** A leitura da opção do histórico (ADR-031 §7.2 D6.5): um `select` de uma linha. */
  settingsTimeoutMs: 2_000,
  /** Ligar ou desligar: desligar apaga o histórico do dono na mesma transação, como a exclusão. */
  historyTimeoutMs: 2_000,
  /** Uma página do histórico (ADR-031 §7.9 D9.3): 21 análises e as avaliações delas, em duas leituras curtas. */
  analysesTimeoutMs: 5_000,
  /** O painel (ADR-040 D2): uma leitura só. Com a leitura da opção, cabe nos 5 s que o portal espera. */
  summaryTimeoutMs: 2_500,
  /** A comparação (ADR-040 D6): duas leituras curtas. Com a da opção, cabe nos 5 s que o portal espera. */
  pairTimeoutMs: 2_500,
  accessTokenMaxChars: ACCESS_TOKEN_MAX_CHARS,
} as const;

/** `excluida` cobre a repetição; `login_antigo` não apagou nada; `indisponivel` não prova nada. */
export type AccountDeleteOutcome = "excluida" | "login_antigo" | "indisponivel";
export type AccountExportOutcome = { readonly ok: true; readonly document: AccountExport } | { readonly ok: false };
export type AccountSettingsOutcome = { readonly ok: true; readonly settings: AccountSettings } | { readonly ok: false };
/** A palavra do pedido; `indisponivel` não prova nada. */
export type AnalysisHistoryOutcome = AnalysisHistoryResult | "indisponivel";
/** Uma página do histórico; o cursor fora da forma é do pedido (400), o resto é `indisponivel` (503). */
export type AccountAnalysesOutcome =
  | { readonly ok: true; readonly page: AccountAnalysesPage }
  | { readonly ok: false; readonly reason: "cursor_invalido" | "indisponivel" };

/** As duas análises da comparação, ou `pair: null`; a falha é sempre `ok: false` (503), nunca "não encontrada". */
export type AccountPairOutcome = { readonly ok: true; readonly result: AccountAnalysesPair } | { readonly ok: false };

/** O resumo do histórico; a falha é sempre `ok: false` (503). */
export type AccountSummaryOutcome = { readonly ok: true; readonly summary: AccountAnalysesSummary } | { readonly ok: false };

export interface AccountServiceDeps {
  readonly store: AccountStore;
  /** O mesmo CriteriaGuard das rotas de critérios: ele já tem prazo e revalidação próprios. */
  readonly criteria: CriteriaReader;
  /** O e-mail, os provedores e a data da conta, do serviço de autenticação (F1-PORTAL-05). */
  readonly identity: AccountIdentityReader;
  readonly clock: Clock;
  /** Relógio de parede, em milissegundos, para o `exportedAt`. */
  readonly now: () => number;
  /** O evento `account` de cada operação (F1-PORTAL-05 P4). O `composeApp` sempre passa a do processo. */
  readonly telemetry?: Telemetry;
}

const SubjectSchema = z.strictObject({
  userId: z.uuid(),
  accessToken: z
    .string()
    .max(ACCOUNT_SERVICE_POLICY.accessTokenMaxChars)
    .regex(/^[\w-]+\.[\w-]+\.[\w-]+$/),
});

/** Só o sucesso tem forma: qualquer outra resposta da porta (inclusive a falha declarada) é `indisponivel`. */
const DeletionSchema = z.strictObject({ done: z.literal(true), result: AccountDeleteResultSchema });
const RecordsSchema = z.strictObject({
  found: z.literal(true),
  analyses: z.array(ExportedAnalysisSchema).max(ACCOUNT_EXPORT_MAX_ROWS),
  analysesTruncated: z.boolean(),
  feedback: z.array(ExportedFeedbackSchema).max(ACCOUNT_EXPORT_MAX_ROWS),
  feedbackTruncated: z.boolean(),
});

const DELETE_UNAVAILABLE: AccountDeletion = { done: false, unavailable: true };
const SettingsLookupSchema = z.strictObject({ found: z.literal(true), settings: AccountSettingsSchema });
const HistoryChangeSchema = z.strictObject({ done: z.literal(true), result: z.enum(["ligado", "desligado"]) });

/** Uma linha da página: o item do contrato (sem a avaliação) e o cursor cru do mesmo id (H4). */
const HistoryRowSchema = z
  .strictObject({
    analysis: ExportedAnalysisSchema,
    feedback: AccountAnalysisItemSchema.shape.feedback,
    cursor: z.strictObject({ key: z.string().regex(RAW_TIMESTAMP), id: z.uuid() }),
  })
  .refine((row) => row.cursor.id === row.analysis.id);
/** No máximo a linha a mais que diz se há próxima página. */
const PageReadSchema = z.strictObject({ found: z.literal(true), rows: z.array(HistoryRowSchema).max(ACCOUNT_ANALYSES_PAGE_ROWS + 1) });

const ScoresReadSchema = z.strictObject({
  found: z.literal(true),
  rows: z.array(ExportedAnalysisSchema.pick({ verdict: true, score: true, scoreDetail: true })).max(ACCOUNT_SUMMARY_MAX_ROWS),
  truncated: z.boolean(),
});

const RECORDS_UNAVAILABLE: AccountRecords = { found: false, unavailable: true };
const PAGE_UNAVAILABLE: AnalysesPageRead = { found: false, unavailable: true };
const SCORES_UNAVAILABLE: AnalysisScoresRead = { found: false, unavailable: true };
const SUMMARY_UNAVAILABLE: AccountSummaryOutcome = { ok: false };
const PAIR_UNAVAILABLE: AccountPairOutcome = { ok: false };
const ANALYSES_UNAVAILABLE: AccountAnalysesOutcome = { ok: false, reason: "indisponivel" };
const SETTINGS_UNAVAILABLE: AccountSettingsLookup = { found: false, unavailable: true };
const CHANGE_UNAVAILABLE: AnalysisHistoryChange = { done: false, unavailable: true };
const CRITERIA_UNAVAILABLE: CriteriaLookup = { found: false, unavailable: true };
const EXPORT_UNAVAILABLE: AccountExportOutcome = { ok: false };
const IDENTITY_UNAVAILABLE: AccountIdentityRead = { ok: false };

/** A porta é de outra camada: só a identidade na forma exata do contrato vale (P-2). */
function revalidateIdentity(read: unknown): AccountIdentityRead {
  if (typeof read !== "object" || read === null || (read as { ok?: unknown }).ok !== true) return IDENTITY_UNAVAILABLE;
  const identity = ExportedIdentitySchema.safeParse((read as { identity?: unknown }).identity);
  return identity.success ? { ok: true, identity: identity.data } : IDENTITY_UNAVAILABLE;
}

function revalidateDeletion(value: unknown): AccountDeletion {
  const parsed = DeletionSchema.safeParse(value);
  return parsed.success ? { done: true, result: parsed.data.result } : DELETE_UNAVAILABLE;
}

function revalidateSettings(value: unknown): AccountSettingsLookup {
  const parsed = SettingsLookupSchema.safeParse(value);
  return parsed.success ? parsed.data : SETTINGS_UNAVAILABLE;
}

function revalidateChange(value: unknown): AnalysisHistoryChange {
  const parsed = HistoryChangeSchema.safeParse(value);
  return parsed.success ? parsed.data : CHANGE_UNAVAILABLE;
}

function revalidatePage(value: unknown): AnalysesPageRead {
  const parsed = PageReadSchema.safeParse(value);
  return parsed.success ? parsed.data : PAGE_UNAVAILABLE;
}

function revalidateScores(value: unknown): AnalysisScoresRead {
  const parsed = ScoresReadSchema.safeParse(value);
  return parsed.success ? parsed.data : SCORES_UNAVAILABLE;
}

function revalidateRecords(value: unknown): AccountRecords {
  const parsed = RecordsSchema.safeParse(value);
  return parsed.success ? parsed.data : RECORDS_UNAVAILABLE;
}

export class AccountService {
  readonly #deps: AccountServiceDeps;

  constructor(deps: AccountServiceDeps) {
    this.#deps = deps;
  }

  /** Uma operação da conta na telemetria; a contabilidade nunca derruba nada (ADR-010 D5). */
  #count(operation: AccountEvent["operation"], result: AccountEvent["result"]): void {
    try {
      this.#deps.telemetry?.record({ kind: "account", operation, result });
    } catch {
      // Nada: o resultado da operação já está decidido.
    }
  }

  /** Apaga a conta do dono do token, e conta a operação. */
  async delete(subject: AccountSubject): Promise<AccountDeleteOutcome> {
    const outcome = await this.#delete(subject);
    this.#count("excluir", outcome === "excluida" ? "ok" : outcome === "login_antigo" ? "recusado" : "indisponivel");
    return outcome;
  }

  /** Liga ou desliga o histórico, e conta a operação. */
  async setAnalysisHistory(subject: AccountSubject, enabled: boolean): Promise<AnalysisHistoryOutcome> {
    const outcome = await this.#switchOption("setAnalysisHistory", subject, enabled);
    this.#count(enabled ? "historico_ligar" : "historico_desligar", outcome === "indisponivel" ? "indisponivel" : "ok");
    return outcome;
  }

  /** Liga ou desliga guardar o cargo, a empresa e o link (ADR-037 D-37-3 A), e conta a operação. */
  async setJobIdentity(subject: AccountSubject, enabled: boolean): Promise<AnalysisHistoryOutcome> {
    const outcome = await this.#switchOption("setJobIdentity", subject, enabled);
    this.#count(enabled ? "identificacao_ligar" : "identificacao_desligar", outcome === "indisponivel" ? "indisponivel" : "ok");
    return outcome;
  }

  /** O documento da exportação, ou nada; e conta a operação. */
  async export(subject: AccountSubject): Promise<AccountExportOutcome> {
    const outcome = await this.#export(subject);
    this.#count("exportar", outcome.ok ? "ok" : "indisponivel");
    return outcome;
  }

  /** Apaga a conta do dono do token. O `signal` de quem chama não entra: o prazo e o aborto são daqui. */
  async #delete(subject: AccountSubject): Promise<AccountDeleteOutcome> {
    const input = SubjectSchema.safeParse(subject);
    if (!input.success) return "indisponivel";
    const { store, clock } = this.#deps;
    const deletion = await withDeadline(
      clock,
      ACCOUNT_SERVICE_POLICY.deleteTimeoutMs,
      (signal) => store.deleteOwn(input.data, signal).then(revalidateDeletion),
      DELETE_UNAVAILABLE,
    );
    if (!deletion.done) return "indisponivel";
    return deletion.result === "login_antigo" ? "login_antigo" : "excluida";
  }

  /** A opção do histórico do dono, ou nada (nunca "desligada" por falha). */
  async settings(subject: AccountSubject): Promise<AccountSettingsOutcome> {
    const input = SubjectSchema.safeParse(subject);
    if (!input.success) return { ok: false };
    const { store, clock } = this.#deps;
    const lookup = await withDeadline(
      clock,
      ACCOUNT_SERVICE_POLICY.settingsTimeoutMs,
      (signal) => store.settings(input.data, signal).then(revalidateSettings),
      SETTINGS_UNAVAILABLE,
    );
    return lookup.found ? { ok: true, settings: lookup.settings } : { ok: false };
  }

  /** Liga (`true`) ou desliga e apaga (`false`) uma das duas opções. Só o booleano exato chega à porta. */
  async #switchOption(option: "setAnalysisHistory" | "setJobIdentity", subject: AccountSubject, enabled: boolean): Promise<AnalysisHistoryOutcome> {
    const input = SubjectSchema.safeParse(subject);
    if (!input.success || typeof enabled !== "boolean") return "indisponivel";
    const { store, clock } = this.#deps;
    const change = await withDeadline(
      clock,
      ACCOUNT_SERVICE_POLICY.historyTimeoutMs,
      (signal) => store[option](input.data, enabled, signal).then(revalidateChange),
      CHANGE_UNAVAILABLE,
    );
    if (!change.done) return "indisponivel";
    // A palavra tem de ser a do pedido: `desligado` nunca confirma um ligar, nem o contrário.
    return change.result === (enabled ? "ligado" : "desligado") ? change.result : "indisponivel";
  }

  /** O resumo das análises mais novas (ADR-040 D2): só contagens. A falha nunca vira zero. */
  async summary(subject: AccountSubject): Promise<AccountSummaryOutcome> {
    const input = SubjectSchema.safeParse(subject);
    if (!input.success) return SUMMARY_UNAVAILABLE;
    const settings = await this.settings(input.data);
    if (!settings.ok) return SUMMARY_UNAVAILABLE;
    if (!settings.settings.analysisHistory) return { ok: true, summary: summarizeAnalyses(false, [], false) };
    const { store, clock } = this.#deps;
    const read = await withDeadline(clock, ACCOUNT_SERVICE_POLICY.summaryTimeoutMs, (signal) => store.analysisScores(input.data, signal).then(revalidateScores), SCORES_UNAVAILABLE);
    return read.found ? { ok: true, summary: summarizeAnalyses(true, read.rows, read.truncated) } : SUMMARY_UNAVAILABLE;
  }

  /**
   * As duas análises, na ordem pedida (ADR-040 D6). Faltou uma, por qualquer motivo, o par é `null`: a resposta não separa a
   * de outra conta da que não existe.
   */
  async pair(subject: AccountSubject, a: string, b: string): Promise<AccountPairOutcome> {
    const input = SubjectSchema.safeParse(subject);
    if (!input.success) return PAIR_UNAVAILABLE;
    const settings = await this.settings(input.data);
    if (!settings.ok) return PAIR_UNAVAILABLE;
    const result = (analysisHistory: boolean, pair: AccountAnalysesPair["pair"]): AccountPairOutcome => ({ ok: true, result: { schemaVersion: ACCOUNT_SCHEMA_VERSION, analysisHistory, pair } });
    if (!settings.settings.analysisHistory) return result(false, null);
    const { store, clock } = this.#deps;
    // O Postgres devolve o UUID em minúsculas.
    const ids = [a.toLowerCase(), b.toLowerCase()] as const;
    const read = await withDeadline(clock, ACCOUNT_SERVICE_POLICY.pairTimeoutMs, (signal) => store.analysesByIds(input.data, ids, signal).then(revalidatePage), PAGE_UNAVAILABLE);
    if (!read.found) return PAIR_UNAVAILABLE;
    const [first, second] = ids.map((id) => read.rows.find((row) => row.analysis.id === id));
    if (first === undefined || second === undefined) return result(true, null);
    return result(true, [
      { ...first.analysis, feedback: first.feedback },
      { ...second.analysis, feedback: second.feedback },
    ]);
  }

  /** Uma página do histórico (ADR-031 §7.9 D9.3). O cursor vem do pedido, opaco; nada é lido antes de conferi-lo. */
  async analyses(subject: AccountSubject, cursorText: string | undefined, filter?: AnalysesFilter): Promise<AccountAnalysesOutcome> {
    const input = SubjectSchema.safeParse(subject);
    if (!input.success) return ANALYSES_UNAVAILABLE;
    let cursor: AnalysesCursor | null = null;
    if (cursorText !== undefined) {
      cursor = decodeAnalysesCursor(cursorText);
      if (cursor === null) return { ok: false, reason: "cursor_invalido" };
    }
    const settings = await this.settings(input.data);
    if (!settings.ok) return ANALYSES_UNAVAILABLE;
    // Desligada, a opção apagou o histórico na mesma transação: nada a ler (H6).
    if (!settings.settings.analysisHistory) return { ok: true, page: { schemaVersion: ACCOUNT_SCHEMA_VERSION, analysisHistory: false, analyses: [], nextCursor: null } };
    const { store, clock } = this.#deps;
    const read = await withDeadline(
      clock,
      ACCOUNT_SERVICE_POLICY.analysesTimeoutMs,
      (signal) => store.analysesPage(input.data, cursor, ACCOUNT_ANALYSES_PAGE_ROWS + 1, signal, filter).then(revalidatePage),
      PAGE_UNAVAILABLE,
    );
    if (!read.found) return ANALYSES_UNAVAILABLE;
    const rows = read.rows.slice(0, ACCOUNT_ANALYSES_PAGE_ROWS);
    // A linha a mais só diz que há próxima; o cursor é o da última que sai, a 20ª (H4).
    const nextCursor = read.rows.length > ACCOUNT_ANALYSES_PAGE_ROWS ? encodeAnalysesCursor((rows[ACCOUNT_ANALYSES_PAGE_ROWS - 1] as AnalysisHistoryRow).cursor) : null;
    // As linhas já vieram revalidadas (PageReadSchema); a rota confere a página de novo na saída (AccountAnalysesPageSchema).
    const analyses = rows.map((row) => ({ ...row.analysis, feedback: row.feedback }));
    return { ok: true, page: { schemaVersion: ACCOUNT_SCHEMA_VERSION, analysisHistory: true, analyses, nextCursor } };
  }

  /** O documento da exportação, ou nada. */
  async #export(subject: AccountSubject): Promise<AccountExportOutcome> {
    const input = SubjectSchema.safeParse(subject);
    if (!input.success) return EXPORT_UNAVAILABLE;
    const { store, criteria, identity: identityReader, clock, now } = this.#deps;
    const [lookup, records, identity] = await Promise.all([
      // A porta dos critérios nunca rejeita (é o CriteriaGuard); se rejeitar ou lançar, é banco fora do ar.
      Promise.resolve()
        .then(() => criteria.load(input.data))
        .catch(() => CRITERIA_UNAVAILABLE),
      withDeadline(
        clock,
        ACCOUNT_SERVICE_POLICY.recordsTimeoutMs,
        (signal) => store.records(input.data, signal).then(revalidateRecords),
        RECORDS_UNAVAILABLE,
      ),
      withDeadline(
        clock,
        ACCOUNT_SERVICE_POLICY.identityTimeoutMs,
        (signal) => identityReader.read(input.data.accessToken, signal).then(revalidateIdentity),
        IDENTITY_UNAVAILABLE,
      ),
    ]);
    // "Não configurou" é `null` no arquivo; "indisponível" derruba a exportação inteira.
    if (!lookup.found && lookup.unavailable === true) return EXPORT_UNAVAILABLE;
    if (!records.found || !identity.ok) return EXPORT_UNAVAILABLE;
    try {
      const document = AccountExportSchema.safeParse({
        schemaVersion: ACCOUNT_EXPORT_SCHEMA_VERSION,
        exportedAt: new Date(now()).toISOString(),
        identity: identity.identity,
        criteria: lookup.found ? lookup.criteria : null,
        analyses: records.analyses,
        analysesTruncated: records.analysesTruncated,
        feedback: records.feedback,
        feedbackTruncated: records.feedbackTruncated,
      });
      return document.success ? { ok: true, document: document.data } : EXPORT_UNAVAILABLE;
    } catch {
      // Relógio inválido: `toISOString` lança.
      return EXPORT_UNAVAILABLE;
    }
  }
}
