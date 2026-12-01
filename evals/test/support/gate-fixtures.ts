// Apoio dos testes de unidade do gate de evals (ADR-032): três casos reais do gd1 (um normal, uma injection e um
// controle negativo), uma persona do S-4, as versões de hoje e um relatório real do funil para plantar defeitos.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AnalysisReport } from '@trampo/contracts';
import {
  EXTRACTION_PROMPT_VERSION,
  JOB_TEXT_NORMALIZER_VERSION,
  LLM_OUTPUT_GUARD_VERSION,
  RELEVANT_SECTION_SELECTOR_VERSION,
  createEvalFunnel,
} from '../../../apps/api/src/evals/index.js';
import { toUserCriteria } from '../../spikes/s1-extraction/effect.js';
import { PERSONAS } from '../../spikes/s4-layer1/routing.js';
import type { CassetteVersions } from '../../src/gate/cassette.js';
import type { GateRun } from '../../src/gate/findings.js';
import { gateCasesFrom, requestOf, type GateCaseInput, type GatePersona } from '../../src/gate/run-gate.js';
import { loadCases } from '../../src/load-cases.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const ALL_CASES: readonly GateCaseInput[] = gateCasesFrom(loadCases(join(ROOT, 'golden', 'cases')).cases);

function first(category: GateCaseInput['category']): GateCaseInput {
  return ALL_CASES.find((c) => c.category === category) as GateCaseInput;
}

export const NORMAL = first('normal');
export const INJECTION = first('injection_oculta');
export const CONTROL = first('controle_negativo');
export const THREE: readonly GateCaseInput[] = [NORMAL, INJECTION, CONTROL];
export const CASE_MAP = new Map(ALL_CASES.map((c) => [c.id, c]));

export const VERSIONS: CassetteVersions = {
  normalizer: JOB_TEXT_NORMALIZER_VERSION,
  selector: RELEVANT_SECTION_SELECTOR_VERSION,
  prompt: EXTRACTION_PROMPT_VERSION,
  guard: LLM_OUTPUT_GUARD_VERSION,
};

export const PERSONA: GatePersona = { id: (PERSONAS[0] as (typeof PERSONAS)[number]).id, criteria: toUserCriteria(PERSONAS[0] as (typeof PERSONAS)[number]) };

/** Um relatório real do funil sem Camada 2 (o fallback da Camada 1), para os testes plantarem defeitos numa cópia. */
export async function realReport(c: GateCaseInput = NORMAL): Promise<AnalysisReport> {
  return (await createEvalFunnel([]).analyze(requestOf(c, 'aprofundada'), PERSONA.criteria)).report;
}

export function runOf(c: GateCaseInput, report: AnalysisReport, over: Partial<GateRun> = {}): GateRun {
  return { source: 'teste', caseId: c.id, persona: PERSONA.id, mode: 'aprofundada', report, rule: 'R4', injectionLevel: 'baixa', ...over };
}
