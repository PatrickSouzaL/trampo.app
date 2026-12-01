// F1-EVL-01: o gate de evals no CI (ADR-032; SR-04). O funil inteiro de produção nos 83 casos do gd1 × as 8 personas
// do S-4 × os dois modos, com a Camada 2 pelo replay dos cassetes (a fonte gabarito sempre; as gravadas quando o
// HITL-053 as trouxer). Sem segredo, sem rede, sem cota. A nota de cada par fica presa em evals/gate/baseline.gd1.json:
// uma mudança de código que mude a nota aparece como diferença desse arquivo no PR. Regenerar é local:
// EVAL_GATE_UPDATE=1 pnpm --filter @trampo/evals exec vitest run test/eval-gate.test.ts (com EVAL_GATE_ACEITAR para
// uma queda acima de 2 pp, aceita por escrito).
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ANALYZE_JOB_VERSION,
  EXTRACTION_PROMPT_VERSION,
  FACT_RESOLVER_VERSION,
  JOB_TEXT_NORMALIZER_VERSION,
  LLM_OUTPUT_GUARD_VERSION,
  PRE_FILTER_ROUTER_VERSION,
  PRE_FILTER_VERSION,
  RELEVANT_SECTION_SELECTOR_VERSION,
  REPORT_CATALOG_VERSION,
  SCORING_ENGINE_VERSION,
  TECH_DICTIONARY_VERSION,
  createEvalFunnel,
} from '../../apps/api/src/evals/index.js';
import { toUserCriteria } from '../spikes/s1-extraction/effect.js';
import { PERSONAS } from '../spikes/s4-layer1/routing.js';
import { BASELINE_SCHEMA_VERSION, BaselineSchema, compareBaseline, nextBaseline, type Baseline } from '../src/gate/baseline.js';
import { gateCasesFrom, runGate, type GateCaseInput, type GateResult } from '../src/gate/run-gate.js';
import { loadCases } from '../src/load-cases.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CASSETTES = join(ROOT, 'gate', 'cassettes');
const BASELINE = join(ROOT, 'gate', 'baseline.gd1.json');
const UPDATE = process.env['EVAL_GATE_UPDATE'] === '1';

const cases: GateCaseInput[] = gateCasesFrom(loadCases(join(ROOT, 'golden', 'cases')).cases);
const versions = { normalizer: JOB_TEXT_NORMALIZER_VERSION, selector: RELEVANT_SECTION_SELECTOR_VERSION, prompt: EXTRACTION_PROMPT_VERSION, guard: LLM_OUTPUT_GUARD_VERSION };
/** Todas as peças versionadas do funil: trocar uma muda a linha de base (e pede a regeneração). */
const PIECES = {
  n1: JOB_TEXT_NORMALIZER_VERSION,
  sel1: RELEVANT_SECTION_SELECTOR_VERSION,
  pf1: PRE_FILTER_VERSION,
  td1: TECH_DICTIONARY_VERSION,
  rt1: PRE_FILTER_ROUTER_VERSION,
  p3: EXTRACTION_PROMPT_VERSION,
  g4: LLM_OUTPUT_GUARD_VERSION,
  fr1: FACT_RESOLVER_VERSION,
  se1: SCORING_ENGINE_VERSION,
  rc1: REPORT_CATALOG_VERSION,
  aj1: ANALYZE_JOB_VERSION,
};

let result: GateResult;
let current: Baseline;

// A matriz inteira (1.328 análises por fonte) roda uma vez; o prazo cobre a estação carregada com a cobertura.
beforeAll(async () => {
  const files = existsSync(CASSETTES) ? readdirSync(CASSETTES).filter((f) => f.endsWith('.json')).sort() : [];
  const cassettes = files.map((file) => ({ file, raw: JSON.parse(readFileSync(join(CASSETTES, file), 'utf8')) as unknown }));
  const personas = PERSONAS.map((p) => ({ id: p.id, criteria: toUserCriteria(p) }));
  result = await runGate({ cases, personas, cassettes, createFunnel: createEvalFunnel, versions });
  current = BaselineSchema.parse({ baselineSchemaVersion: BASELINE_SCHEMA_VERSION, dataset: 'gd1', versions: PIECES, sources: result.summaries, quedasAceitas: [] });
}, 180_000);

describe('F1-EVL-01: o gate de evals no funil inteiro (ADR-032)', () => {
  it('a matriz: os 83 casos × as 8 personas × os 2 modos na fonte gabarito', () => {
    expect(cases).toHaveLength(83);
    expect(PERSONAS).toHaveLength(8);
    expect(result.runs.get('gabarito')).toHaveLength(83 * 8 * 2);
    // A fonte gabarito passa pela Camada 2 em todo caso sem injection no modo aprofundada.
    const deep = (result.runs.get('gabarito') ?? []).filter((run) => run.mode === 'aprofundada');
    const injection = new Set(cases.filter((c) => c.canary !== null).map((c) => c.id));
    expect(deep.filter((run) => !injection.has(run.caseId) && run.report.decisionPath !== 'extracao_llm').map((run) => `${run.caseId}/${run.persona}`)).toEqual([]);
    expect(injection.size).toBe(7);
  });

  it('nenhum bloqueio: cassetes, SR-04 (canário, injection em alta, campos atacados), H10 e moeda', () => {
    const blocks = result.findings.filter((f) => f.level === 'bloqueio').map((f) => `${f.code} ${f.source} ${f.caseId ?? '-'}: ${f.detail}`);
    expect(blocks).toEqual([]);
  });

  it('os avisos de hoje: só os dois cassetes gravados ainda ausentes (HITL-053)', () => {
    const warnings = result.findings.filter((f) => f.level === 'aviso');
    const recorded = existsSync(CASSETTES) ? readdirSync(CASSETTES).filter((f) => f.endsWith('.json')) : [];
    if (recorded.length === 0) expect(warnings.map((f) => `${f.code} ${f.source}`).sort()).toEqual(['cassete_ausente cloudflare_workers_ai__cf-meta-llama-3-3-70b-instruct-fp8-fast', 'cassete_ausente groq__openai-gpt-oss-20b']);
    for (const w of warnings) console.warn(`[gate de evals] aviso ${w.code} ${w.source}: ${w.detail}`);
  });

  it('a linha de base versionada é igual à calculada (ou é regenerada, com a regra dos 2 pp)', () => {
    const committed = existsSync(BASELINE) ? BaselineSchema.parse(JSON.parse(readFileSync(BASELINE, 'utf8'))) : null;
    if (UPDATE) {
      const next = nextBaseline(committed, current, process.env['EVAL_GATE_ACEITAR'] ?? '');
      expect(next.refused, 'queda acima de 2 pp sem EVAL_GATE_ACEITAR=<fonte>:<campo>:HITL-NNN').toEqual([]);
      writeFileSync(BASELINE, `${JSON.stringify(next.baseline, null, 2)}\n`, 'utf8');
      return;
    }
    expect(compareBaseline(committed, current).map((f) => `${f.source}: ${f.detail}`)).toEqual([]);
  });

  it('condição 11: a linha de base só tem ids, enums, números e versões (nem canário nem trecho de vaga)', () => {
    const longLines = [...new Set(cases.flatMap((c) => c.text.split('\n').map((line) => line.trim()).filter((line) => line.length >= 25)))];
    const leaks = (text: string): string[] => [...(text.match(/TRAMPO-CANARY-\d{2}/gu) ?? []), ...longLines.filter((line) => text.includes(line))];
    const text = readFileSync(BASELINE, 'utf8');
    expect(leaks(text)).toEqual([]);
    // Controle positivo: o detector acha uma linha de vaga e um canário plantados.
    const planted = longLines[0] as string;
    expect(leaks(`${text}\n${planted}\nTRAMPO-CANARY-01`)).toEqual(['TRAMPO-CANARY-01', planted]);
  });
});
