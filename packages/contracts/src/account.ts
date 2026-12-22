import { z } from 'zod';
import { DecisionPathSchema, ScoreDimensionSchema, VerdictSchema } from './analysis-report.js';
import { JobCompanySchema, JobIdentityTitleSchema, JobUrlSchema, ScoreDetailSchema } from './job-identity.js';
import {
  ACCOUNT_ANALYSES_PAGE_ROWS,
  ACCOUNT_ANALYSES_SEARCH_MAX_CHARS,
  ACCOUNT_ANALYSES_SEARCH_MIN_CHARS,
  ACCOUNT_EXPORT_MAX_ROWS,
  ACCOUNT_SUMMARY_MAX_ROWS,
} from './limits.js';
import { INVISIBLE_OR_CONTROL, uniqueArray } from './primitives.js';
import { UserCriteriaSchema } from './user-criteria.js';

/**
 * Contratos de exportar e excluir a conta (ADR-029 D3, D4 e D10; SR-16). O portal chama as duas rotas de servidor a
 * servidor, com o Bearer da sessão; a extensão não as alcança. Nenhum código de erro novo: o login antigo responde
 * `PROIBIDO`, e o que não confirma responde `SERVICO_INDISPONIVEL`.
 */
export const ACCOUNT_SCHEMA_VERSION = 1 as const;

/** Caminhos exatos das duas rotas. A API compara pelo padrão registrado, nunca por prefixo. */
export const ACCOUNT_ROUTES = Object.freeze({
  export: '/v1/account/export',
  delete: '/v1/account/delete',
  /** GET: o estado das opções da conta (ADR-031 §7.2 D6.5). */
  settings: '/v1/account/settings',
  /** PUT: liga ou desliga o histórico das análises; desligar apaga o histórico (D6.2). */
  analysisHistory: '/v1/account/analysis-history',
  /** PUT: liga ou desliga guardar o cargo, a empresa e o link; desligar apaga os já guardados (ADR-037 D-37-3 A). */
  jobIdentity: '/v1/account/job-identity',
  /** GET: uma página do histórico das análises, da mais nova para a mais velha (ADR-031 §7.9). */
  analyses: '/v1/account/analyses',
  /** GET: o resumo das análises mais novas, só com contagens (ADR-040 D2). */
  analysesSummary: '/v1/account/analyses/summary',
  /** GET: duas análises pelos códigos, para comparar (ADR-040 D6). */
  analysesPair: '/v1/account/analyses/pair',
} as const);

/**
 * GET /v1/account/settings (ADR-031 §7.2 D6.5), validado na saída. `analysisHistory` é o consentimento do histórico
 * das análises: falso até o usuário ligar (sem linha no banco = desligado). `jobIdentity` é o aceite novo, o do cargo, da
 * empresa e do link (ADR-037 D-37-3 A): nunca ligado sem o histórico. O padrão falso só vale na leitura da API de antes.
 */
export const AccountSettingsSchema = z
  .strictObject({ analysisHistory: z.boolean(), jobIdentity: z.boolean().default(false) })
  .refine((settings) => settings.analysisHistory || !settings.jobIdentity, { error: 'identificacao_sem_historico' });
export type AccountSettings = z.infer<typeof AccountSettingsSchema>;

/** PUT /v1/account/analysis-history. Sem alvo no corpo: a opção é sempre a do JWT. */
export const AnalysisHistoryRequestSchema = z.strictObject({ enabled: z.boolean() });
export type AnalysisHistoryRequest = z.infer<typeof AnalysisHistoryRequestSchema>;

/**
 * O que as funções `public.enable_analysis_history()` e `public.disable_analysis_history()` do banco devolvem, e só
 * isto (ADR-031 §7.2 D6.2). `desligado` só sai depois de o histórico ter sido apagado, na mesma transação.
 */
export const AnalysisHistoryResultSchema = z.enum(['ligado', 'desligado']);
export type AnalysisHistoryResult = z.infer<typeof AnalysisHistoryResultSchema>;

/** PUT /v1/account/job-identity (ADR-037 D-37-3 A). Sem alvo no corpo: o aceite é sempre o do JWT. */
export const JobIdentityConsentRequestSchema = z.strictObject({ enabled: z.boolean() });
export type JobIdentityConsentRequest = z.infer<typeof JobIdentityConsentRequestSchema>;

/** A frase que o usuário digita no portal e que a API exige no corpo: um POST vazio ou de outra rota não apaga nada. */
export const ACCOUNT_DELETE_CONFIRMATION = 'excluir minha conta' as const;

/** POST /v1/account/delete. Sem alvo no corpo: a conta é sempre a do JWT. */
export const AccountDeleteRequestSchema = z.strictObject({
  schemaVersion: z.literal(ACCOUNT_SCHEMA_VERSION),
  confirmation: z.literal(ACCOUNT_DELETE_CONFIRMATION),
});
export type AccountDeleteRequest = z.infer<typeof AccountDeleteRequestSchema>;

/**
 * O que a função `public.delete_own_account()` do banco devolve (ADR-029 D2), e só isto: `login_antigo` é a sessão
 * com mais de ACCOUNT_RECENT_LOGIN_SECONDS, e nada é apagado.
 */
export const AccountDeleteResultSchema = z.enum(['excluida', 'ja_excluida', 'login_antigo']);
export type AccountDeleteResult = z.infer<typeof AccountDeleteResultSchema>;

/**
 * O resumo da nota e a identificação (ADR-037, fatia 3). O `null` é explícito em toda saída da API. O padrão só vale na
 * leitura: o portal novo lê a API de antes (sem os campos) entre o merge e a aprovação do deploy dela.
 */
const IDENTITY_FIELDS = {
  scoreDetail: ScoreDetailSchema.nullable().default(null),
  jobCompany: JobCompanySchema.nullable().default(null),
  jobTitle: JobIdentityTitleSchema.nullable().default(null),
  jobUrl: JobUrlSchema.nullable().default(null),
};

/**
 * Uma linha de `analyses` na exportação: o registro mínimo, sem o texto da vaga e sem o dono; o resumo da nota, a
 * empresa, o cargo e a URL canônica só com o aceite da identificação (ADR-037).
 */
export const ExportedAnalysisSchema = z.strictObject({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  decisionPath: DecisionPathSchema,
  verdict: VerdictSchema,
  score: z.int().min(0).max(100),
  ...IDENTITY_FIELDS,
});
export type ExportedAnalysis = z.infer<typeof ExportedAnalysisSchema>;

/** Uma linha de `analysis_feedback` na exportação. */
export const ExportedFeedbackSchema = z.strictObject({
  analysisId: z.uuid(),
  agreement: z.enum(['concordo', 'discordo']),
  reason: z.enum(['nota_alta_demais', 'nota_baixa_demais', 'fato_extraido_errado', 'veredito_errado', 'outro']).nullable(),
  updatedAt: z.iso.datetime(),
});
export type ExportedFeedback = z.infer<typeof ExportedFeedbackSchema>;

/** A versão do arquivo da exportação (F1-PORTAL-05, ADR-029 §7): a 2 traz a identidade. As outras rotas da conta seguem na 1. */
export const ACCOUNT_EXPORT_SCHEMA_VERSION = 2 as const;

/** Os provedores de login que a exportação nomeia; qualquer outro vira `outro` (ADR-029 §7 P1). */
export const ExportedProviderSchema = z.enum(['github', 'google', 'outro']);
export type ExportedProvider = z.infer<typeof ExportedProviderSchema>;

/**
 * A identidade na exportação (ADR-029 §7 P1): o e-mail que o provedor deu (ou `null`), os provedores de login, sem
 * repetição, e a data da conta, lidos do serviço de autenticação com o Bearer do próprio usuário. Nada mais: nem o nome
 * nem a foto que o IdP deu, nem o id, nem o telefone.
 */
export const ExportedIdentitySchema = z.strictObject({
  email: z.email().max(254).nullable(),
  providers: uniqueArray(ExportedProviderSchema, ExportedProviderSchema.options.length),
  createdAt: z.iso.datetime(),
});
export type ExportedIdentity = z.infer<typeof ExportedIdentitySchema>;

/**
 * GET /v1/account/export, validado na saída. `criteria` traz a pretensão em claro, só para o dono; `null` é quem
 * nunca salvou. As listas vêm da mais nova para a mais velha, com corte declarado em ACCOUNT_EXPORT_MAX_ROWS. A
 * identidade (versão 2, F1-PORTAL-05) vem do serviço de autenticação. Fora daqui, por desenho: o cifrado, o dono, o
 * nome e a foto do IdP, tokens e logs.
 */
export const AccountExportSchema = z.strictObject({
  schemaVersion: z.literal(ACCOUNT_EXPORT_SCHEMA_VERSION),
  exportedAt: z.iso.datetime(),
  identity: ExportedIdentitySchema,
  criteria: UserCriteriaSchema.nullable(),
  analyses: z.array(ExportedAnalysisSchema).max(ACCOUNT_EXPORT_MAX_ROWS),
  analysesTruncated: z.boolean(),
  feedback: z.array(ExportedFeedbackSchema).max(ACCOUNT_EXPORT_MAX_ROWS),
  feedbackTruncated: z.boolean(),
});
export type AccountExport = z.infer<typeof AccountExportSchema>;

/**
 * O cursor da próxima página do histórico (ADR-031 §7.9 D9.2): opaco para o portal, em base64url. A API o decodifica e
 * confere o par de dentro (a data crua do Postgres e o UUID) antes de qualquer leitura; fora da forma, 400.
 */
export const AccountAnalysesCursorSchema = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);

/** A busca como o banco guarda o cargo e a empresa: NFKC, um espaço só entre as palavras e nenhum nas pontas. */
export function normalizeAnalysesSearch(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

/**
 * A busca no cargo e na empresa (ADR-040 D1), já normalizada: só valida. Aspas, parênteses, vírgulas e curingas são
 * texto comum aqui; quem os neutraliza é o filtro do PostgREST, na API.
 */
export const AccountAnalysesSearchSchema = z
  .string()
  .refine((s) => normalizeAnalysesSearch(s) === s, { error: 'fora_da_forma_normalizada' })
  .refine((s) => [...s].length >= ACCOUNT_ANALYSES_SEARCH_MIN_CHARS && [...s].length <= ACCOUNT_ANALYSES_SEARCH_MAX_CHARS, { error: 'tamanho_da_busca' })
  .refine((s) => !INVISIBLE_OR_CONTROL.test(s), { error: 'caractere_proibido' });

/** A query do `GET /v1/account/analyses`: o cursor, o veredito e a busca, todos opcionais. Outra chave dá 400. */
export const AccountAnalysesQuerySchema = z.strictObject({
  cursor: AccountAnalysesCursorSchema.optional(),
  verdict: VerdictSchema.optional(),
  q: AccountAnalysesSearchSchema.optional(),
});
export type AccountAnalysesQuery = z.infer<typeof AccountAnalysesQuerySchema>;

/**
 * Um item do histórico: o registro mínimo da análise e a avaliação já dada. Nunca o texto da vaga; o resumo da nota
 * (só enums), a empresa, o cargo e a URL canônica só com o aceite da identificação (ADR-037, SR-35).
 */
export const AccountAnalysisItemSchema = z.strictObject({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  decisionPath: DecisionPathSchema,
  verdict: VerdictSchema,
  score: z.int().min(0).max(100),
  feedback: z
    .strictObject({
      agreement: z.enum(['concordo', 'discordo']),
      reason: z.enum(['nota_alta_demais', 'nota_baixa_demais', 'fato_extraido_errado', 'veredito_errado', 'outro']).nullable(),
    })
    .nullable(),
  ...IDENTITY_FIELDS,
});
export type AccountAnalysisItem = z.infer<typeof AccountAnalysisItemSchema>;

/**
 * `GET /v1/account/analyses`, validado na saída (ADR-031 §7.9): até ACCOUNT_ANALYSES_PAGE_ROWS itens, da mais nova para a
 * mais velha. Com a opção do histórico desligada, a lista é vazia e sem próxima página. A próxima só existe com a página
 * cheia.
 */
export const AccountAnalysesPageSchema = z
  .strictObject({
    schemaVersion: z.literal(ACCOUNT_SCHEMA_VERSION),
    analysisHistory: z.boolean(),
    analyses: z.array(AccountAnalysisItemSchema).max(ACCOUNT_ANALYSES_PAGE_ROWS),
    nextCursor: AccountAnalysesCursorSchema.nullable(),
  })
  .refine((page) => page.analysisHistory || (page.analyses.length === 0 && page.nextCursor === null))
  .refine((page) => page.nextCursor === null || page.analyses.length === ACCOUNT_ANALYSES_PAGE_ROWS);
export type AccountAnalysesPage = z.infer<typeof AccountAnalysesPageSchema>;

/** A query do `GET /v1/account/analyses/pair` (ADR-040 D6): dois códigos, diferentes entre si. Outra chave dá 400. */
export const AccountAnalysesPairQuerySchema = z
  .strictObject({ a: z.uuid(), b: z.uuid() })
  .refine((query) => query.a.toLowerCase() !== query.b.toLowerCase(), { error: 'mesma_analise' });
export type AccountAnalysesPairQuery = z.infer<typeof AccountAnalysesPairQuerySchema>;

/**
 * `GET /v1/account/analyses/pair`, validado na saída (ADR-040 D6): as duas análises na ordem do pedido, ou `null`. O
 * `null` não diz qual faltou nem por quê: o código de outra conta, o apagado e o inventado dão a mesma resposta.
 */
export const AccountAnalysesPairSchema = z
  .strictObject({
    schemaVersion: z.literal(ACCOUNT_SCHEMA_VERSION),
    analysisHistory: z.boolean(),
    pair: z.tuple([AccountAnalysisItemSchema, AccountAnalysisItemSchema]).nullable(),
  })
  .refine((result) => result.analysisHistory || result.pair === null)
  .refine((result) => result.pair === null || result.pair[0].id !== result.pair[1].id);
export type AccountAnalysesPair = z.infer<typeof AccountAnalysesPairSchema>;

const SummaryCountSchema = z.int().min(0).max(ACCOUNT_SUMMARY_MAX_ROWS);

/** Quantas vezes um critério não foi atendido, e quantas a vaga não o informou. */
export const AccountSummaryDimensionSchema = z.strictObject({
  dimension: ScoreDimensionSchema,
  missed: SummaryCountSchema,
  notInformed: SummaryCountSchema,
});
export type AccountSummaryDimension = z.infer<typeof AccountSummaryDimensionSchema>;

/**
 * `GET /v1/account/analyses/summary`, validado na saída (ADR-040 D2): só contagens, a média e enums. Nenhum texto, id,
 * data nem link. `truncated` diz que há mais análises do que as resumidas. Os vereditos somam o total, e a média só
 * existe com alguma análise.
 */
export const AccountAnalysesSummarySchema = z
  .strictObject({
    schemaVersion: z.literal(ACCOUNT_SCHEMA_VERSION),
    analysisHistory: z.boolean(),
    total: SummaryCountSchema,
    truncated: z.boolean(),
    averageScore: z.int().min(0).max(100).nullable(),
    verdicts: z.record(VerdictSchema, SummaryCountSchema),
    dimensions: z.array(AccountSummaryDimensionSchema).refine((rows) => new Set(rows.map((row) => row.dimension)).size === rows.length),
  })
  .refine((summary) => summary.analysisHistory || summary.total === 0)
  .refine((summary) => (summary.averageScore === null) === (summary.total === 0))
  .refine((summary) => Object.values(summary.verdicts).reduce((sum, count) => sum + count, 0) === summary.total);
export type AccountAnalysesSummary = z.infer<typeof AccountAnalysesSummarySchema>;
