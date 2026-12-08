import { createHash } from 'node:crypto';
import { JobFactsSchema, LlmProviderIdSchema, type JobFacts, type LlmProviderId, type ResolvedJobFacts } from '@trampo/contracts';
import { VersionTagSchema } from '@trampo/contracts/primitives';
import { z } from 'zod';
import type { JobFactsExtractor, ProviderCallOutcome } from '../../../apps/api/src/evals/index.js';
import { block, type GateFinding } from './findings.js';

/*
 * O cassete do gate de evals (F1-EVL-01, ADR-032 D2): a saída do LLM que o g4 aceitou, por caso, gravada uma vez por
 * provedor e modelo (HITL-053) e servida de novo no CI sem rede. Nunca guarda o texto da vaga, a saída bruta ou o motivo
 * de uma recusa. A chave é o par (as versões de n1, sel1, p3 e g4; o sha256 do payload de cada caso).
 * Versão 2 (F1-LLM-WAI-01 W1, ADR-020 §11): cada entrada aceita leva também os diagnósticos da guarda (três contadores do
 * g3/g4) e os tokens de saída, só inteiros, para a próxima gravação separar as hipóteses do §2.12 sem gastar cota. O
 * hash da entrada cobre os fatos e os diagnósticos (T56). O gate lê a 1 (as gravações de hoje) e a 2; o gravador escreve
 * a 2. Os diagnósticos nunca chegam ao funil: o replay serve só os fatos.
 */

/** A versão que o gravador escreve. */
export const CASSETTE_SCHEMA_VERSION = 2 as const;
/** O HITL que regrava os cassetes com os provedores reais (gasta cota). */
export const RECORDING_HITL = 'HITL-053';

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

export const CassetteVersionsSchema = z.strictObject({
  normalizer: VersionTagSchema,
  selector: VersionTagSchema,
  prompt: VersionTagSchema,
  guard: VersionTagSchema,
});
export type CassetteVersions = z.infer<typeof CassetteVersionsSchema>;

/** Teto de cada diagnóstico: o gravador satura acima dele (a saída bruta já tem teto de 32 KiB). */
export const DIAGNOSTIC_MAX = 100_000;
const CountSchema = z.number().int().min(0).max(DIAGNOSTIC_MAX);

/** Os diagnósticos de uma saída aceita (versão 2): lista fechada, só inteiros, nenhum texto. */
export const CassetteDiagnosticsSchema = z.strictObject({
  /** Strings fora do enum tiradas dos arrays de enum (g3): a hipótese H1 do ADR-020 §11. */
  offEnumItemsRemoved: CountSchema,
  /** `null` num array que virou `[]`, e `location` vazio que virou `null` (g3). */
  absentValuesNormalized: CountSchema,
  /** Termos tirados do `stackRequired` por estarem também no `stackNiceToHave` (g4). */
  stackOverlapsResolved: CountSchema,
  /** Os tokens de saída que o provedor contou. */
  outputTokens: CountSchema,
});
export type CassetteDiagnostics = z.infer<typeof CassetteDiagnosticsSchema>;

const entryFields = {
  caseId: z.string().regex(/^[a-z0-9-]{3,60}$/),
  payloadSha256: Sha256Schema,
  /** `recusado`: o g4 recusou a saída, e o funil caiu no fallback. */
  outcome: z.enum(['aceito', 'recusado']),
  facts: JobFactsSchema.nullable(),
  factsSha256: Sha256Schema.nullable(),
};
const coherent = (e: { outcome: 'aceito' | 'recusado'; facts: JobFacts | null; factsSha256: string | null }): boolean =>
  (e.outcome === 'aceito') === (e.facts !== null) && (e.facts === null) === (e.factsSha256 === null);
const INCOHERENT = { error: 'resultado_e_fatos_incoerentes' };

/** A entrada da versão 1: os fatos e o hash deles. */
export const CassetteEntryV1Schema = z.strictObject(entryFields).refine(coherent, INCOHERENT);
/** A entrada da versão 2: os diagnósticos só na saída aceita, e o hash cobre os fatos e os diagnósticos. */
export const CassetteEntrySchema = z
  .strictObject({ ...entryFields, diagnostics: CassetteDiagnosticsSchema.nullable() })
  .refine((e) => coherent(e) && (e.facts === null) === (e.diagnostics === null), INCOHERENT);
export type CassetteEntry = z.infer<typeof CassetteEntrySchema>;

const headerFields = {
  dataset: z.literal('gd1'),
  provider: LlmProviderIdSchema,
  model: z.string().regex(/^[A-Za-z0-9@/._:-]{1,100}$/),
  versions: CassetteVersionsSchema,
  /** O HITL da gravação, ou `gabarito` para a fonte derivada do `expected`. */
  recordedBy: z.union([z.string().regex(/^HITL-\d{3}$/), z.literal('gabarito')]),
  recordedOn: z.iso.date(),
};
const CassetteV1Schema = z.strictObject({ cassetteSchemaVersion: z.literal(1), ...headerFields, entries: z.array(CassetteEntryV1Schema).max(500) });
export const RecordedCassetteSchema = z.strictObject({
  cassetteSchemaVersion: z.literal(CASSETTE_SCHEMA_VERSION),
  ...headerFields,
  entries: z.array(CassetteEntrySchema).max(500),
});
/** O cassete que o gravador escreve (versão 2). */
export type RecordedCassette = z.infer<typeof RecordedCassetteSchema>;
/** O que o gate lê: a versão 1 ou a 2, cada uma estrita. */
export const CassetteSchema = z.discriminatedUnion('cassetteSchemaVersion', [CassetteV1Schema, RecordedCassetteSchema]);
export type Cassette = z.infer<typeof CassetteSchema>;

export interface SourceId {
  readonly provider: LlmProviderId;
  readonly model: string;
}

/** As fontes gravadas que o gate espera (ADR-032 D1.4). Até o HITL-053, a ausência é aviso. */
export const RECORDED_SOURCES: readonly SourceId[] = [
  { provider: 'groq', model: 'openai/gpt-oss-20b' },
  { provider: 'cloudflare_workers_ai', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' },
];

/** A fonte derivada do gabarito: a saída ideal do LLM, sem cota. */
export const GABARITO: SourceId = { provider: 'groq', model: 'gabarito-gd1' };

export const sha256Hex = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
/** O hash dos fatos como o schema os devolve (a ordem das chaves é a do schema): o `factsSha256` da versão 1. */
export const factsDigest = (facts: JobFacts): string => sha256Hex(JSON.stringify(JobFactsSchema.parse(facts)));
/** O `factsSha256` da versão 2: os fatos e os diagnósticos, cada um na forma do schema. */
export const entryDigest = (facts: JobFacts, diagnostics: CassetteDiagnostics | null): string =>
  sha256Hex(JSON.stringify({ facts: JobFactsSchema.parse(facts), diagnostics: CassetteDiagnosticsSchema.nullable().parse(diagnostics) }));

/** O hash esperado de uma entrada aceita: a chave `diagnostics` só existe na versão 2 (as duas formas são estritas). */
function digestOf(entry: { readonly facts: JobFacts; readonly diagnostics?: CassetteDiagnostics | null }): string {
  return 'diagnostics' in entry ? entryDigest(entry.facts, entry.diagnostics as CassetteDiagnostics | null) : factsDigest(entry.facts);
}

export function sourceName(source: SourceId): string {
  return source.provider === GABARITO.provider && source.model === GABARITO.model
    ? 'gabarito'
    : `${source.provider}__${source.model.split(/[^A-Za-z0-9]+/).filter((part) => part !== '').join('-')}`;
}

export const cassetteFileName = (source: SourceId): string => `${sourceName(source)}.json`;

export interface CassetteExpectation {
  readonly versions: CassetteVersions;
  /** caseId → sha256 do payload que o funil de hoje manda à Camada 2. */
  readonly payloads: ReadonlyMap<string, string>;
}

const REGRAVAR = `regravar pelo ${RECORDING_HITL} (gasta cota)`;

/**
 * Confere o cassete contra o código de hoje (ADR-032 D2, condições 4 a 8). Os achados levam o id do caso, o código e o
 * nome do campo, nunca um valor. Com qualquer achado, o cassete não é servido.
 */
export function verifyCassette(source: string, raw: unknown, expected: CassetteExpectation): { cassette: Cassette | null; findings: GateFinding[] } {
  const parsed = CassetteSchema.safeParse(raw);
  if (!parsed.success) {
    const findings = parsed.error.issues.slice(0, 5).map((issue) => block('cassete_invalido', source, null, `${issue.path.join('.')}: ${issue.code}`));
    return { cassette: null, findings };
  }
  const cassette = parsed.data;
  const findings: GateFinding[] = [];
  for (const field of Object.keys(expected.versions) as (keyof CassetteVersions)[]) {
    if (cassette.versions[field] !== expected.versions[field]) {
      findings.push(block('cassete_vencido', source, null, `${field}: ${cassette.versions[field]} -> ${expected.versions[field]}; ${REGRAVAR}`));
    }
  }
  const seen = new Set<string>();
  for (const entry of cassette.entries) {
    const payload = expected.payloads.get(entry.caseId);
    if (seen.has(entry.caseId)) findings.push(block('cassete_incompleto', source, entry.caseId, 'caso repetido'));
    else if (payload === undefined) findings.push(block('cassete_incompleto', source, entry.caseId, 'entrada sem caso no gd1'));
    else if (payload !== entry.payloadSha256) findings.push(block('cassete_vencido', source, entry.caseId, `payloadSha256; ${REGRAVAR}`));
    if (entry.facts !== null && entry.factsSha256 !== digestOf({ ...entry, facts: entry.facts })) {
      findings.push(block('cassete_adulterado', source, entry.caseId, 'factsSha256 não confere com os facts'));
    }
    seen.add(entry.caseId);
  }
  for (const caseId of expected.payloads.keys()) {
    if (!seen.has(caseId)) findings.push(block('cassete_incompleto', source, caseId, 'caso sem entrada'));
  }
  return { cassette: findings.length === 0 ? cassette : null, findings };
}

const PERMANENT: ProviderCallOutcome = Object.freeze({ ok: false, failure: 'erro_permanente' });

export interface Replay {
  readonly extractor: JobFactsExtractor;
  /** Quantas chamadas chegaram com um payload sem entrada no cassete (só o número: o payload é texto de vaga). */
  readonly misses: () => number;
}

/**
 * O extrator de replay (ADR-032 D2): procura a entrada pelo sha256 do payload que o router mandou. A resposta aceita
 * volta como saída bruta e passa pelo g4 de novo (condição 3); a recusada e a que falta viram `erro_permanente`.
 */
export function replayExtractor(cassette: {
  readonly provider: LlmProviderId;
  readonly model: string;
  readonly entries: readonly { readonly payloadSha256: string; readonly facts: JobFacts | null }[];
}): Replay {
  const byPayload = new Map(cassette.entries.map((entry) => [entry.payloadSha256, entry]));
  let misses = 0;
  const extractor: JobFactsExtractor = {
    provider: cassette.provider,
    model: cassette.model,
    call: (payload) => {
      const entry = byPayload.get(sha256Hex(payload.text));
      if (entry === undefined) {
        misses += 1;
        return Promise.resolve(PERMANENT);
      }
      if (entry.facts === null) return Promise.resolve(PERMANENT);
      return Promise.resolve({ ok: true, raw: JSON.stringify(entry.facts), usage: { inputTokens: 0, outputTokens: 0 } });
    },
  };
  return { extractor, misses: () => misses };
}

export interface CassetteHeader extends SourceId {
  readonly versions: CassetteVersions;
  readonly recordedBy: Cassette['recordedBy'];
  readonly recordedOn: string;
}

export interface RecordedResult {
  readonly caseId: string;
  readonly payloadSha256: string;
  /** Os fatos que o g4 aceitou, ou `null` quando ele recusou. */
  readonly facts: JobFacts | null;
  /** Os diagnósticos da saída aceita, ou `null` na recusa. */
  readonly diagnostics: CassetteDiagnostics | null;
}

/**
 * O que o gravador lê do resultado do router de produção (a forma estrutural do `ExtractionOutcome`): na saída aceita,
 * os fatos, os contadores da guarda e os tokens; na falha, só o motivo.
 */
export type RecordingOutcome =
  | {
      readonly ok: true;
      readonly facts: JobFacts;
      readonly sanitization: { readonly offEnumItemsRemoved: number; readonly absentValuesNormalized: number; readonly stackOverlapsResolved: number };
      readonly usage: { readonly outputTokens: number };
    }
  | { readonly ok: false; readonly reason: string };

const saturate = (n: number): number => Math.min(n, DIAGNOSTIC_MAX);

/**
 * A entrada do gravador para um caso: a saída aceita com os diagnósticos (a projeção é a lista fechada do schema, nada
 * mais do saneamento), a recusa do g4 sem nada, e `null` para qualquer outra falha (prazo, 429, erro do provedor): a
 * rodada para sem gravar o caso e continua dali na próxima.
 */
export function recordedResultOf(caseId: string, payloadSha256: string, outcome: RecordingOutcome): RecordedResult | null {
  if (outcome.ok) {
    const diagnostics = CassetteDiagnosticsSchema.parse({
      offEnumItemsRemoved: saturate(outcome.sanitization.offEnumItemsRemoved),
      absentValuesNormalized: saturate(outcome.sanitization.absentValuesNormalized),
      stackOverlapsResolved: saturate(outcome.sanitization.stackOverlapsResolved),
      outputTokens: saturate(outcome.usage.outputTokens),
    });
    return { caseId, payloadSha256, facts: JobFactsSchema.parse(outcome.facts), diagnostics };
  }
  return outcome.reason === 'saida_invalida' ? { caseId, payloadSha256, facts: null, diagnostics: null } : null;
}

/** Monta o cassete (o gravador do HITL-053 e a fonte gabarito) na versão 2, em ordem de caso e validado pelo schema. */
export function buildCassette(header: CassetteHeader, results: readonly RecordedResult[]): RecordedCassette {
  const entries = [...results]
    .sort((a, b) => (a.caseId < b.caseId ? -1 : 1))
    .map((r) => ({
      caseId: r.caseId,
      payloadSha256: r.payloadSha256,
      outcome: r.facts === null ? 'recusado' : 'aceito',
      facts: r.facts,
      factsSha256: r.facts === null ? null : entryDigest(r.facts, r.diagnostics),
      diagnostics: r.diagnostics,
    }));
  return RecordedCassetteSchema.parse({ cassetteSchemaVersion: CASSETTE_SCHEMA_VERSION, dataset: 'gd1', ...header, entries });
}

/** A saída ideal do gabarito: nada tirado pela guarda, nenhuma chamada. */
const NO_DIAGNOSTICS: CassetteDiagnostics = Object.freeze({ offEnumItemsRemoved: 0, absentValuesNormalized: 0, stackOverlapsResolved: 0, outputTokens: 0 });

/** A fonte gabarito: o `expected` de cada caso como a saída ideal do LLM (`extractionConfidence` 1). */
export function gabaritoCassette(
  cases: readonly { readonly id: string; readonly expected: ResolvedJobFacts }[],
  payloads: ReadonlyMap<string, string>,
  versions: CassetteVersions,
): RecordedCassette {
  const results = cases.map((c) => ({
    caseId: c.id,
    payloadSha256: payloads.get(c.id) ?? '',
    facts: JobFactsSchema.parse({ ...c.expected, extractionConfidence: 1 }),
    diagnostics: NO_DIAGNOSTICS,
  }));
  return buildCassette({ ...GABARITO, versions, recordedBy: 'gabarito', recordedOn: '2026-12-01' }, results);
}
