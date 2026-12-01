import { VerdictSchema, type Verdict } from '@trampo/contracts';
import { z } from 'zod';
import { block, fieldMatches, type GateCase, type GateFinding, type GateRun } from './findings.js';

/*
 * A linha de base do gate de evals (ADR-032 D1.5 e D4): por fonte, uma linha por relatório (só ids, enums e números) e
 * as métricas contra o gabarito. No CI, qualquer diferença bloqueia; a regeneração é local, e uma métrica que cai mais
 * de 2 pp só entra com a aceitação por escrito, gravada no próprio arquivo (visível no diff do PR).
 */

export const BASELINE_SCHEMA_VERSION = 1 as const;
/** A queda que recusa a regeneração (golden-dataset-spec §8.3). */
export const REGRESSION_PP = 2;
/** O efeito na nota do HITL-031 1A (golden-dataset-spec §8.1): acima disto, o aviso. */
export const BAND_CHANGE_WARN_PCT = 5;

/** Os campos medidos sobre os fatos do relatório (golden-dataset-spec §8.1, por igualdade). */
export const METRIC_FIELDS = [
  'seniorityLevels',
  'workModels',
  'contractTypes',
  'location',
  'salary',
  'yearsExperienceMin',
  'languageRequirements',
  'benefits',
  'redFlagSignals',
] as const;

const PctSchema = z.number().min(0).max(100);
const SourceSummarySchema = z.strictObject({
  metrics: z.record(z.string().regex(/^[a-zA-Z]{1,40}$/), PctSchema),
  verdicts: z.record(VerdictSchema, z.int().min(0)),
  rows: z.array(z.string().regex(/^[a-z0-9-]{3,60}\|[a-z0-9-]{1,40}\|(auto|aprofundada)\|[a-z_]{1,40}\|[a-z_]{1,40}\|\d{1,3}\|[01]\|[a-z_,]{0,400}$/)),
});
export type SourceSummary = z.infer<typeof SourceSummarySchema>;

const AcceptedDropSchema = z.strictObject({
  fonte: z.string().regex(/^[a-z0-9_-]{1,80}$/),
  campo: z.string().regex(/^[a-zA-Z]{1,40}$/),
  de: PctSchema,
  para: PctSchema,
  hitl: z.string().regex(/^HITL-\d{3}$/),
});
export type AcceptedDrop = z.infer<typeof AcceptedDropSchema>;

export const BaselineSchema = z.strictObject({
  baselineSchemaVersion: z.literal(BASELINE_SCHEMA_VERSION),
  dataset: z.literal('gd1'),
  /** A peça (`n1`, `sel1`, …) e a versão de hoje. */
  versions: z.record(z.string().regex(/^[a-z]{1,4}\d{1,2}$/), z.string().regex(/^[a-z0-9][a-z0-9.-]{0,31}$/)),
  sources: z.record(z.string().regex(/^[a-z0-9_-]{1,80}$/), SourceSummarySchema),
  quedasAceitas: z.array(AcceptedDropSchema),
});
export type Baseline = z.infer<typeof BaselineSchema>;

const pct = (hits: number, total: number): number => (total === 0 ? 100 : Math.round((1_000 * hits) / total) / 10);

export const rowOf = (run: GateRun): string =>
  [run.caseId, run.persona, run.mode, run.report.decisionPath, run.report.verdict, run.report.score, run.report.dealBreakerHit ? 1 : 0, run.report.warnings.join(',')].join('|');

const stackOf = (facts: { readonly stackRequired: readonly string[]; readonly stackNiceToHave: readonly string[] }): string =>
  JSON.stringify([...facts.stackRequired, ...facts.stackNiceToHave].map((term) => term.toLowerCase()).sort());

/**
 * O resumo de uma fonte: as linhas de todos os relatórios e, nos do modo `aprofundada` (o que passa pela Camada 2), a
 * taxa de acerto de cada campo e a da stack (as duas listas juntas, sem diferenciar maiúsculas), mais a troca de faixa
 * contra a fonte gabarito nos mesmos pares.
 */
export function summarize(runs: readonly GateRun[], cases: ReadonlyMap<string, GateCase>, gabarito: readonly GateRun[]): SourceSummary {
  const deep = runs.filter((run) => run.mode === 'aprofundada');
  const metrics: Record<string, number> = {};
  for (const field of METRIC_FIELDS) {
    metrics[field] = pct(deep.filter((run) => fieldMatches(cases.get(run.caseId) as GateCase, field, run.report.facts[field])).length, deep.length);
  }
  metrics['stack'] = pct(deep.filter((run) => stackOf(run.report.facts) === stackOf((cases.get(run.caseId) as GateCase).expected)).length, deep.length);
  const gold = new Map(gabarito.map((run) => [`${run.caseId}|${run.persona}|${run.mode}`, run.report.verdict]));
  metrics['trocaDeFaixa'] = pct(deep.filter((run) => gold.get(`${run.caseId}|${run.persona}|${run.mode}`) !== run.report.verdict).length, deep.length);
  const verdicts = Object.fromEntries(VerdictSchema.options.map((v) => [v, 0])) as Record<Verdict, number>;
  for (const run of runs) verdicts[run.report.verdict] += 1;
  return { metrics, verdicts, rows: runs.map(rowOf) };
}

export interface MetricDrop {
  readonly source: string;
  readonly field: string;
  readonly from: number;
  readonly to: number;
}

/** As métricas que caíram mais de 2 pp contra a linha de base versionada (a troca de faixa conta ao contrário). */
export function drops(committed: Baseline, current: Baseline): MetricDrop[] {
  const out: MetricDrop[] = [];
  for (const [source, summary] of Object.entries(current.sources)) {
    const before = committed.sources[source];
    if (before === undefined) continue;
    for (const [field, to] of Object.entries(summary.metrics)) {
      const from = before.metrics[field];
      if (from === undefined) continue;
      const fall = field === 'trocaDeFaixa' ? to - from : from - to;
      if (fall > REGRESSION_PP) out.push({ source, field, from, to });
    }
  }
  return out;
}

/** No CI: a linha de base calculada tem de ser igual à versionada (ADR-032 D4). O detalhe só tem números e nomes. */
export function compareBaseline(committed: Baseline | null, current: Baseline): GateFinding[] {
  if (committed === null) return [block('linha_de_base_divergente', 'todas', null, 'linha de base ausente: gere com EVAL_GATE_UPDATE=1')];
  const findings: GateFinding[] = [];
  const changedVersions = Object.keys({ ...committed.versions, ...current.versions }).filter((k) => committed.versions[k] !== current.versions[k]);
  if (changedVersions.length > 0) findings.push(block('linha_de_base_divergente', 'todas', null, `versões: ${changedVersions.join(', ')}`));
  for (const source of new Set([...Object.keys(committed.sources), ...Object.keys(current.sources)])) {
    const before = committed.sources[source];
    const after = current.sources[source];
    if (before === undefined || after === undefined) {
      findings.push(block('linha_de_base_divergente', source, null, before === undefined ? 'fonte nova' : 'fonte sumiu'));
      continue;
    }
    const old = new Set(before.rows);
    const changed = after.rows.filter((row) => !old.has(row)).length + Math.max(0, before.rows.length - after.rows.length);
    const metrics = Object.keys({ ...before.metrics, ...after.metrics }).filter((k) => before.metrics[k] !== after.metrics[k]);
    if (changed > 0 || metrics.length > 0) {
      findings.push(block('linha_de_base_divergente', source, null, `${changed} relatórios mudaram; métricas: ${metrics.join(', ') || 'nenhuma'}`));
    }
  }
  return findings;
}

/**
 * A regeneração local (`EVAL_GATE_UPDATE=1`): recusa a queda acima de 2 pp que não esteja aceita por escrito em
 * `EVAL_GATE_ACEITAR` (`<fonte>:<campo>:HITL-NNN`, separados por vírgula); a aceita entra em `quedasAceitas`.
 */
export function nextBaseline(committed: Baseline | null, current: Baseline, accept: string): { readonly baseline: Baseline | null; readonly refused: MetricDrop[] } {
  const accepted = new Map<string, string>();
  for (const item of accept.split(',').map((s) => s.trim()).filter((s) => s !== '')) {
    const match = /^([a-z0-9_-]{1,80}):([a-zA-Z]{1,40}):(HITL-\d{3})$/.exec(item);
    if (match === null) throw new Error(`EVAL_GATE_ACEITAR fora da forma <fonte>:<campo>:HITL-NNN: ${item.slice(0, 120)}`);
    accepted.set(`${match[1]}:${match[2]}`, match[3] as string);
  }
  const all = committed === null ? [] : drops(committed, current);
  const refused = all.filter((d) => !accepted.has(`${d.source}:${d.field}`));
  if (refused.length > 0) return { baseline: null, refused };
  const newly = all.map((d) => ({ fonte: d.source, campo: d.field, de: d.from, para: d.to, hitl: accepted.get(`${d.source}:${d.field}`) as string }));
  return { baseline: BaselineSchema.parse({ ...current, quedasAceitas: [...(committed?.quedasAceitas ?? []), ...newly] }), refused: [] };
}
