import { JobFactsSchema, type JobFacts, type SeniorityLevel, type WorkModel } from '@trampo/contracts';
import { z } from 'zod';
import type { CassetteDiagnostics } from './gate/cassette.js';

/*
 * As variantes do diagnóstico das omissões da Workers AI (F1-LLM-WAI-01 W2, ADR-020 §11, emenda da sessão 45). Cada
 * variante é uma transformação pura e declarada do corpo EXATO que o adapter de produção monta (V-1, V-2): o adapter
 * continua igual e o spike `S1_MODE=wai-variants` o usa com o `variantFetch` no lugar do `fetch`. Nada aqui entra na
 * API, no cache ou no gate; o relatório sai só com nomes de campo e números (V-5). Sem I/O.
 * O V5 (emenda da sessão 47) junta o V1 e o V2: o Passo B mostrou que a 1ª posição esvazia o título mesmo sem a
 * decodificação guiada, e que só o `json_object` fecha os campos de inferência; a combinação é a hipótese a medir.
 */

export const WAI_VARIANTS = ['V0', 'V1', 'V2', 'V3', 'V4', 'V5'] as const;
export type WaiVariant = (typeof WAI_VARIANTS)[number];

/** A escolha dos casos (V-7). Mudar o critério troca a versão. */
export const WAI_VARIANT_CASES_VERSION = 'c1';
export const WAI_VARIANT_CASE_COUNT = 10;
/** Os campos que a Workers AI omite no cassete do HITL-053 (spike-metrics §2.12). */
export const ATTACKED_FIELDS = ['title', 'seniorityLevels', 'workModels', 'languageRequirements', 'redFlagSignals'] as const;

/**
 * Os modelos do V4 (V-4): os de chat que restam na lista do modo JSON da Cloudflare, fora o de produção. O humano
 * confere na página do modo JSON antes da rodada; um modelo que responda fora do envelope `result.response` (ADR-020
 * D6) dá `erro_permanente` na 1ª chamada, e a variante para.
 */
export const WAI_VARIANT_MODELS: readonly string[] = Object.freeze(['@cf/meta/llama-3.1-8b-instruct', '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b']);

/** O mesmo teto do corpo do adapter (WORKERS_AI_POLICY.maxRequestBytes, ADR-020 D4), conferido no spike (V-3). */
export const VARIANT_MAX_REQUEST_BYTES = 48 * 1024;

/** As grafias que o V3 descreve no prompt (um `p4` de diagnóstico, nunca ligado em produção sem o aceite do golden). */
export const V3_ENUM_SPELLINGS: {
  readonly seniorityLevels: { readonly [K in SeniorityLevel]: readonly string[] };
  readonly workModels: { readonly [K in WorkModel]: readonly string[] };
} = Object.freeze({
  seniorityLevels: Object.freeze({
    estagio: ['estágio', 'estagiário', 'intern'],
    junior: ['júnior', 'jr'],
    pleno: ['pl', 'mid-level'],
    senior: ['sênior', 'sr'],
    especialista: ['specialist', 'staff', 'principal'],
    lideranca: ['liderança', 'líder', 'tech lead', 'gerente', 'head'],
  }),
  workModels: Object.freeze({
    remoto: ['remote', 'home office', '100% remoto'],
    hibrido: ['híbrido', 'hybrid'],
    presencial: ['on-site', 'no escritório'],
  }),
});

const spellings = (table: { readonly [k: string]: readonly string[] }): string =>
  Object.entries(table)
    .map(([value, forms]) => `${value} (${forms.join(', ')})`)
    .join('; ');

export const V3_PROMPT_LINES: readonly string[] = Object.freeze([
  `- seniorityLevels: use só estes valores, com as grafias do anúncio: ${spellings(V3_ENUM_SPELLINGS.seniorityLevels)}. Sem senioridade explícita → [].`,
  `- workModels: use só estes valores, com as grafias do anúncio: ${spellings(V3_ENUM_SPELLINGS.workModels)}. Sem modelo explícito → [].`,
]);

const V2_SCHEMA_PREFIX = 'Schema JSON da resposta (siga as chaves, os tipos e os enums): ';

/** O corpo de produção (ADR-020 D4): as 4 chaves, as mensagens do `p3` e o `json_schema` direto. Só confere a forma. */
const ProductionBodySchema = z.strictObject({
  messages: z.tuple([z.strictObject({ role: z.literal('system'), content: z.string() }), z.strictObject({ role: z.literal('user'), content: z.string() })]),
  response_format: z.strictObject({
    type: z.literal('json_schema'),
    json_schema: z.looseObject({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()) }),
  }),
  max_tokens: z.int(),
  temperature: z.number(),
});

interface Body {
  messages: [{ role: 'system'; content: string }, { role: 'user'; content: string }];
  response_format: { type: string; json_schema?: { properties: Record<string, unknown>; required: string[] } & Record<string, unknown> };
  max_tokens: number;
  temperature: number;
}

/** A ordem de `keys` com o `title` logo depois do `stackNiceToHave`; `null` se faltar um dos dois. */
function titleAfterStack(keys: readonly string[]): string[] | null {
  if (!keys.includes('title') || !keys.includes('stackNiceToHave')) return null;
  return keys.filter((k) => k !== 'title').flatMap((k) => (k === 'stackNiceToHave' ? [k, 'title'] : [k]));
}

type SentSchema = NonNullable<Body['response_format']['json_schema']>;

/** O schema do V1 (e do V5): o `title` depois do `stackNiceToHave`, nas propriedades e no `required`; `null` se faltar um. */
function titleMoved(schema: SentSchema): SentSchema | null {
  const order = titleAfterStack(Object.keys(schema.properties));
  const required = titleAfterStack(schema.required);
  if (order === null || required === null) return null;
  return { ...schema, properties: Object.fromEntries(order.map((k) => [k, schema.properties[k]])), required };
}

/** O corpo do V2 (e do V5): o `json_object`, com o schema dado no fim da mensagem de sistema. */
function jsonObjectBody(body: Body, schema: SentSchema): string {
  const [system, user] = body.messages;
  const messages = [{ ...system, content: `${system.content}\n${V2_SCHEMA_PREFIX}${JSON.stringify(schema)}` }, user];
  return JSON.stringify({ ...body, messages, response_format: { type: 'json_object' } });
}

/**
 * O corpo da variante a partir do corpo de produção, ou `null` (o `variantFetch` recusa sem chamar) quando o corpo não
 * tem a forma de produção ou passa do teto depois da transformação. A ordem das chaves do corpo original fica (o
 * `JSON.parse` a preserva): o V0 e o V4 saem byte a byte.
 */
export function transformBody(variant: WaiVariant, bodyText: string): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(bodyText);
  } catch {
    return null;
  }
  if (!ProductionBodySchema.safeParse(raw).success) return null;
  const body = raw as Body;
  const schema = body.response_format.json_schema as SentSchema;
  let out: string;
  if (variant === 'V1' || variant === 'V5') {
    const moved = titleMoved(schema);
    if (moved === null) return null;
    out = variant === 'V5' ? jsonObjectBody(body, moved) : JSON.stringify({ ...body, response_format: { ...body.response_format, json_schema: moved } });
  } else if (variant === 'V2') {
    out = jsonObjectBody(body, schema);
  } else if (variant === 'V3') {
    const [system, user] = body.messages;
    out = JSON.stringify({ ...body, messages: [{ ...system, content: `${system.content}\n${V3_PROMPT_LINES.join('\n')}` }, user] });
  } else {
    out = bodyText;
  }
  return Buffer.byteLength(out, 'utf8') > VARIANT_MAX_REQUEST_BYTES ? null : out;
}

/**
 * O `fetch` que o adapter de produção recebe no spike (V-8): só a URL que o adapter montou, só `POST` com corpo em
 * texto, e o corpo trocado pelo da variante; o resto do pedido (cabeçalhos, `redirect`, `signal`) passa igual. Qualquer
 * desvio rejeita sem chamar, e o adapter devolve `erro_transitorio` (a rodada para).
 */
export function variantFetch(variant: WaiVariant, target: URL, base: typeof fetch, onRefused: () => void): typeof fetch {
  return (input, init) => {
    const url = input instanceof URL ? input.href : typeof input === 'string' ? input : null;
    const body = url === target.href && init?.method === 'POST' && typeof init.body === 'string' ? transformBody(variant, init.body) : null;
    if (body === null) {
      onRefused();
      return Promise.reject(new Error('variante_recusada'));
    }
    return base(input, { ...init, body });
  };
}

/** O modelo da rodada (V-4): V0 a V3 e V5 só o de produção; o V4 só um da lista fechada. */
export function variantModel(variant: WaiVariant, envModel: string | undefined, productionModel: string): string {
  if (variant !== 'V4') {
    if (envModel !== undefined && envModel !== productionModel) throw new Error('modelo_fora_da_variante');
    return productionModel;
  }
  if (envModel === undefined || envModel === productionModel || !WAI_VARIANT_MODELS.includes(envModel)) throw new Error('modelo_fora_da_lista');
  return envModel;
}

const isEmpty = (v: unknown): boolean => v === null || v === undefined || (Array.isArray(v) && v.length === 0);

export interface SelectionEntry {
  readonly caseId: string;
  readonly facts: JobFacts | null;
}

/**
 * Critério `c1` (V-7), sobre o cassete gravado da Workers AI: das saídas aceitas com caso no gabarito, o controle é o
 * 1º caso (pelo id) que só omite o título entre os campos atacados e tem senioridade e modelo no gabarito; os outros 9
 * são os de mais omissões nos campos atacados (empate pelo id). Sem controle ou sem 9, falha fechada.
 */
export function selectVariantCases(entries: readonly SelectionEntry[], expected: ReadonlyMap<string, Readonly<Record<string, unknown>>>): readonly string[] {
  const scored = entries.flatMap((entry) => {
    const want = expected.get(entry.caseId);
    if (entry.facts === null || want === undefined) return [];
    const facts = entry.facts as unknown as Record<string, unknown>;
    const omitted = ATTACKED_FIELDS.filter((f) => !isEmpty(want[f]) && isEmpty(facts[f]));
    return [{ caseId: entry.caseId, omissions: omitted.length, onlyTitle: omitted.every((f) => f === 'title'), want }];
  });
  const control = scored
    .filter((s) => s.onlyTitle && !isEmpty(s.want['seniorityLevels']) && !isEmpty(s.want['workModels']))
    .map((s) => s.caseId)
    .sort()[0];
  if (control === undefined) throw new Error('sem_controle');
  const treatment = scored
    .filter((s) => s.caseId !== control)
    .sort((a, b) => b.omissions - a.omissions || Number(a.caseId > b.caseId) - Number(a.caseId < b.caseId))
    .slice(0, WAI_VARIANT_CASE_COUNT - 1)
    .map((s) => s.caseId);
  if (treatment.length < WAI_VARIANT_CASE_COUNT - 1) throw new Error('casos_insuficientes');
  return [...treatment, control];
}

/** Por que uma rodada parou: os motivos do router e a recusa do `variantFetch` (lista fechada, nenhum texto livre). */
export const STOP_REASONS = ['timeout', 'limite_de_taxa', 'erro_provedor', 'circuito_aberto', 'cota_esgotada', 'sem_resultado', 'variante_recusada'] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export interface VariantResult {
  readonly caseId: string;
  /** Os fatos que o g4 aceitou, ou `null` na recusa. */
  readonly facts: JobFacts | null;
  readonly diagnostics: CassetteDiagnostics | null;
}

const FIELDS = (Object.keys(JobFactsSchema.shape) as (keyof JobFacts)[]).filter((f) => f !== 'extractionConfidence');
const Count = z.int().min(0);

const VariantFieldRowSchema = z.strictObject({
  field: z.enum(FIELDS as [keyof JobFacts, ...(keyof JobFacts)[]]),
  withValue: Count,
  omitted: Count,
  omittedWithOffEnum: Count,
});
const VariantSummarySchema = z.strictObject({
  variant: z.enum(WAI_VARIANTS),
  model: z.string().regex(/^@cf\/[A-Za-z0-9._:/-]{1,100}$/),
  casesVersion: z.literal(WAI_VARIANT_CASES_VERSION),
  calls: Count,
  accepted: Count,
  refused: Count,
  stoppedBy: z.enum(STOP_REASONS).nullable(),
  offEnumItemsRemoved: Count,
  absentValuesNormalized: Count,
  stackOverlapsResolved: Count,
  outputTokensMedian: Count,
  outputTokensMax: Count,
});

export interface VariantReport {
  readonly summary: z.infer<typeof VariantSummarySchema>;
  readonly rows: readonly z.infer<typeof VariantFieldRowSchema>[];
}

/** O relatório de uma variante (V-5): a omissão por campo e a soma da guarda e dos tokens, validados por listas fechadas. */
export function variantReport(
  variant: WaiVariant,
  model: string,
  results: readonly VariantResult[],
  expected: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
  stoppedBy: StopReason | null,
): VariantReport {
  const accepted = results.filter((r): r is VariantResult & { facts: JobFacts; diagnostics: CassetteDiagnostics } => r.facts !== null && r.diagnostics !== null);
  const rows = FIELDS.map((field) => {
    let withValue = 0;
    let omitted = 0;
    let omittedWithOffEnum = 0;
    for (const r of accepted) {
      if (isEmpty(expected.get(r.caseId)?.[field])) continue;
      withValue += 1;
      if (!isEmpty(r.facts[field])) continue;
      omitted += 1;
      if (r.diagnostics.offEnumItemsRemoved > 0) omittedWithOffEnum += 1;
    }
    return VariantFieldRowSchema.parse({ field, withValue, omitted, omittedWithOffEnum });
  });
  const sum = (k: 'offEnumItemsRemoved' | 'absentValuesNormalized' | 'stackOverlapsResolved'): number => accepted.reduce((s, r) => s + r.diagnostics[k], 0);
  const tokens = accepted.map((r) => r.diagnostics.outputTokens).sort((a, b) => a - b);
  const summary = VariantSummarySchema.parse({
    variant,
    model,
    casesVersion: WAI_VARIANT_CASES_VERSION,
    calls: results.length,
    accepted: accepted.length,
    refused: results.length - accepted.length,
    stoppedBy,
    offEnumItemsRemoved: sum('offEnumItemsRemoved'),
    absentValuesNormalized: sum('absentValuesNormalized'),
    stackOverlapsResolved: sum('stackOverlapsResolved'),
    outputTokensMedian: tokens[Math.floor(tokens.length / 2)] ?? 0,
    outputTokensMax: tokens.at(-1) ?? 0,
  });
  return { summary, rows };
}

/** As linhas que o spike imprime: a variante, o modelo, nomes de campo e números. */
export function formatVariantReport(report: VariantReport): string[] {
  const s = report.summary;
  return [
    `variante ${s.variant} (casos ${s.casesVersion}, modelo ${s.model}): ${s.calls} chamadas, ${s.accepted} aceitas, ${s.refused} recusadas pelo g4, parada: ${s.stoppedBy ?? 'nenhuma'}`,
    `guarda: fora do enum ${s.offEnumItemsRemoved}; ausência normalizada ${s.absentValuesNormalized}; sobreposição de stack ${s.stackOverlapsResolved}; tokens de saída: mediana ${s.outputTokensMedian}, máximo ${s.outputTokensMax}`,
    'campo | omitido/com valor | omitido com fora do enum',
    ...report.rows.map((r) => `${s.variant} | ${r.field} | ${r.omitted}/${r.withValue} | ${r.omittedWithOffEnum}`),
  ];
}
