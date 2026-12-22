import { z } from 'zod';

import { AppliedImportanceSchema, DimensionOutcomeSchema, ScoreDimensionSchema } from './analysis-report.js';
import { JOB_COMPANY_MAX_CHARS, JOB_IDENTITY_TITLE_MAX_CHARS } from './limits.js';
import { containsUrlLike, INVISIBLE_OR_CONTROL } from './primitives.js';

/**
 * O resumo da nota e a identificação da vaga no histórico (ADR-037, aceito no HITL-068; T73 e SR-35). O contrato é a
 * 2ª das três conferências (o cliente, a borda e o banco): só valida, nunca transforma, para o valor que passa aqui ser
 * exatamente o que o `check` do banco confere. Todo valor aceito aqui o banco também aceita.
 */

/** Qualquer espaço que não seja o U+0020 (tabulação, quebra de linha, o não separável): o nome é uma linha só. */
const OTHER_WHITESPACE = /[^\S ]/u;
const DOUBLE_SPACE = / {2}/;
/** `<`, `>` e `@`: marcação e canal de contato (o e-mail) nunca entram no nome. */
const FORBIDDEN_CHARS = /[<>@]/;
/** Oito dígitos ou mais no total: o telefone e o documento (CPF, CNPJ) ficam de fora, como as máscaras do `n1`. */
const MANY_DIGITS = /(?:\d\D*){8}/u;

function jobIdentityText(max: number) {
  return z
    .string()
    .min(1)
    .refine((s) => [...s].length <= max, { error: 'texto_longo_demais' })
    .refine((s) => s.trim() === s && !OTHER_WHITESPACE.test(s) && !DOUBLE_SPACE.test(s), { error: 'espaco_fora_da_forma' })
    .refine((s) => s.normalize('NFKC') === s, { error: 'fora_do_nfkc' })
    .refine((s) => !INVISIBLE_OR_CONTROL.test(s) && !FORBIDDEN_CHARS.test(s), { error: 'caractere_proibido' })
    .refine((s) => !containsUrlLike(s), { error: 'url_proibida' })
    .refine((s) => !MANY_DIGITS.test(s), { error: 'numero_de_contato_ou_documento' });
}

/** A empresa lida do DOM por seletor fixo (D2): até 120 code points. */
export const JobCompanySchema = jobIdentityText(JOB_COMPANY_MAX_CHARS);

/** O cargo, o `title` do relatório (D3, D-37-1 A): até 160 code points. */
export const JobIdentityTitleSchema = jobIdentityText(JOB_IDENTITY_TITLE_MAX_CHARS);

/** O subdomínio da empresa nas plataformas com subdomínio: 1 a 63 caracteres, sem hífen nas pontas. */
const SUBDOMAIN = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';

/**
 * As formas canônicas da vaga (D4 com o D-37-2 A), uma por plataforma com extrator dedicado. O padrão é exato, então
 * não cabe usuário, porta, *query*, fragmento nem redirecionador, e o tamanho fica limitado pela própria forma. As
 * mesmas três expressões estão na função `public.job_url_valid` do banco.
 */
export const JOB_URL_PATTERNS = Object.freeze({
  linkedin: /^https:\/\/www\.linkedin\.com\/jobs\/view\/[0-9]{1,20}\/$/,
  gupy: new RegExp(`^https://${SUBDOMAIN}\\.gupy\\.io/jobs/[0-9]{1,20}$`),
  // O portal de vagas da Sólides não tem subdomínio (as 4 páginas reais); a página da empresa pode ter.
  solides: new RegExp(`^https://(?:${SUBDOMAIN}\\.)?vagas\\.solides\\.com\\.br/vaga/[0-9]{1,20}$`),
});

export const JobUrlSchema = z.string().refine((s) => Object.values(JOB_URL_PATTERNS).some((pattern) => pattern.test(s)), {
  error: 'url_fora_da_forma_canonica',
});

/** Uma linha do resumo da nota (D1): só os três enums do relatório, nenhum texto nem número da vaga. */
export const ScoreDetailEntrySchema = z.strictObject({
  dimension: ScoreDimensionSchema,
  outcome: DimensionOutcomeSchema,
  importance: AppliedImportanceSchema,
});
export type ScoreDetailEntry = z.infer<typeof ScoreDetailEntrySchema>;

/**
 * O resumo: uma linha por dimensão, no mínimo uma. O teto (o tamanho do enum, 9) vem da unicidade com o enum fechado,
 * sem um `max` redundante (o mutante dele sobreviveria; o teste prova o teto como propriedade).
 */
export const ScoreDetailSchema = z
  .array(ScoreDetailEntrySchema)
  .min(1)
  .refine((entries) => new Set(entries.map((entry) => entry.dimension)).size === entries.length, { error: 'dimensao_duplicada' });
export type ScoreDetail = z.infer<typeof ScoreDetailSchema>;

/**
 * O que a extensão manda no pedido (D5), só com o histórico ligado na versão nova do aceite (SR-35): a empresa e a URL
 * canônica, cada uma nula quando a extração falha. O cargo não viaja (a API o tira do relatório, D-37-1 A).
 */
export const JobIdentitySchema = z.strictObject({
  empresa: JobCompanySchema.nullable(),
  url: JobUrlSchema.nullable(),
});
export type JobIdentity = z.infer<typeof JobIdentitySchema>;
