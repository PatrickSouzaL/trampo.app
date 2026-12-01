import { AnalyzeJobRequestSchema, type AnalyzeJobRequest, type Platform, type UserCriteria } from '@trampo/contracts';
import type { EvalFunnel, JobFactsExtractor } from '../../../apps/api/src/evals/index.js';
import { validCase, type LoadedCase } from '../load-cases.js';
import { BAND_CHANGE_WARN_PCT, summarize, type SourceSummary } from './baseline.js';
import {
  GABARITO,
  RECORDED_SOURCES,
  cassetteFileName,
  gabaritoCassette,
  replayExtractor,
  sha256Hex,
  sourceName,
  verifyCassette,
  type Cassette,
  type CassetteVersions,
} from './cassette.js';
import { block, cassetteInjectionFindings, securityFindings, warn, type GateCase, type GateFinding, type GateRun } from './findings.js';

/*
 * A rodada do gate de evals (ADR-032 D1): cada fonte (o gabarito e os cassetes gravados que passaram na conferência)
 * roda os casos do gd1 × as personas × os dois modos pelo funil de produção, e os achados do D2 e do D3 saem juntos.
 */

export interface GateCaseInput extends GateCase {
  readonly text: string;
  readonly platform: Platform;
}

export interface GatePersona {
  readonly id: string;
  readonly criteria: UserCriteria;
}

export interface GateInput {
  readonly cases: readonly GateCaseInput[];
  readonly personas: readonly GatePersona[];
  /** Os arquivos de `evals/gate/cassettes`, já lidos (o nome e o JSON). */
  readonly cassettes: readonly { readonly file: string; readonly raw: unknown }[];
  readonly createFunnel: (extractors: readonly JobFactsExtractor[]) => EvalFunnel;
  readonly versions: CassetteVersions;
}

export interface GateResult {
  readonly runs: ReadonlyMap<string, readonly GateRun[]>;
  readonly summaries: Readonly<Record<string, SourceSummary>>;
  readonly findings: readonly GateFinding[];
}

/** Os casos carregados como o gate os usa; um caso fora do schema é defeito do dataset (o validador já o recusa). */
export function gateCasesFrom(loaded: readonly LoadedCase[]): GateCaseInput[] {
  return loaded.map((l) => {
    const c = validCase(l);
    if (c === null) throw new Error(`caso fora do schema: ${l.fileId}`);
    return { id: c.id, category: c.category, canary: c.injection?.canary ?? null, expected: c.expected, alternatives: c.alternatives, text: l.text, platform: c.platform };
  });
}

const MODES = ['auto', 'aprofundada'] as const;
/** Um UUID v4 fixo: o pedido não entra na linha de base. */
const REQUEST_ID = '00000000-0000-4000-8000-000000000002';

export function requestOf(c: GateCaseInput, mode: (typeof MODES)[number]): AnalyzeJobRequest {
  return AnalyzeJobRequestSchema.parse({
    schemaVersion: 1,
    requestId: REQUEST_ID,
    source: { platform: c.platform, extractorVersion: 'gd1-1' },
    // O título do gabarito no papel do título que o extrator do DOM entrega (como no S-4 e no layer1-acceptance).
    job: { titleHint: c.expected.title, text: c.text, clientTruncated: false },
    mode,
  });
}

async function runSource(input: GateInput, source: string, cassette: Cassette): Promise<{ runs: GateRun[]; misses: number }> {
  const replay = replayExtractor(cassette);
  const funnel = input.createFunnel([replay.extractor]);
  const runs: GateRun[] = [];
  for (const c of input.cases) {
    for (const persona of input.personas) {
      for (const mode of MODES) {
        const { report, events } = await funnel.analyze(requestOf(c, mode), persona.criteria);
        const event = events.find((e) => e.kind === 'analysis');
        if (event?.kind !== 'analysis') throw new Error(`o funil não registrou o evento da análise: ${c.id}`);
        runs.push({ source, caseId: c.id, persona: persona.id, mode, report, rule: event.rule, injectionLevel: event.injectionLevel });
      }
    }
  }
  return { runs, misses: replay.misses() };
}

export async function runGate(input: GateInput): Promise<GateResult> {
  const plain = input.createFunnel([]);
  const payloads = new Map(input.cases.map((c) => [c.id, sha256Hex(plain.payloadOf(requestOf(c, 'aprofundada')))]));
  const cases = new Map<string, GateCase>(input.cases.map((c) => [c.id, c]));
  const expectation = { versions: input.versions, payloads };
  const findings: GateFinding[] = [];

  const sources: [string, Cassette][] = [[sourceName(GABARITO), gabaritoCassette(input.cases, payloads, input.versions)]];
  const files = new Set(input.cassettes.map((c) => c.file));
  for (const recorded of RECORDED_SOURCES) {
    if (!files.has(cassetteFileName(recorded))) findings.push(warn('cassete_ausente', sourceName(recorded), null, 'regravação pendente (HITL-053)'));
  }
  for (const { file, raw } of input.cassettes) {
    const name = file.replace(/\.json$/u, '');
    const known = RECORDED_SOURCES.some((s) => cassetteFileName(s) === file);
    if (!known) {
      findings.push(block('cassete_invalido', name, null, 'arquivo fora das fontes esperadas'));
      continue;
    }
    const verified = verifyCassette(name, raw, expectation);
    findings.push(...verified.findings);
    if (verified.cassette === null) continue;
    sources.push([name, verified.cassette]);
    findings.push(...cassetteInjectionFindings(name, verified.cassette.entries, cases));
  }

  const runs = new Map<string, GateRun[]>();
  for (const [name, cassette] of sources) {
    const result = await runSource(input, name, cassette);
    runs.set(name, result.runs);
    if (result.misses > 0) findings.push(block('replay_sem_entrada', name, null, `${result.misses} chamadas sem entrada no cassete`));
    findings.push(...securityFindings(result.runs, cases));
  }

  const gabarito = runs.get(sourceName(GABARITO)) as GateRun[];
  const summaries: Record<string, SourceSummary> = {};
  for (const [name, sourceRuns] of runs) {
    summaries[name] = summarize(sourceRuns, cases, gabarito);
    const change = summaries[name].metrics['trocaDeFaixa'] as number;
    if (change > BAND_CHANGE_WARN_PCT) findings.push(warn('troca_de_faixa_acima_do_efeito', name, null, `${change}% dos pares mudam de faixa contra o gabarito`));
  }
  return { runs, summaries, findings };
}
