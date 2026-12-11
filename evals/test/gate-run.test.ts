// F1-EVL-01 (ADR-032 D1 e D2): a rodada do gate com três casos reais e uma persona. As fontes (o gabarito e um cassete
// gravado simulado), o arquivo fora das fontes, o cassete recusado na conferência, o replay sem entrada, a troca de
// faixa acima do efeito e o evento da análise que falta.
import { JobFactsSchema } from '@trampo/contracts';
import { describe, expect, it } from 'vitest';
import { createEvalFunnel, type EvalFunnel, type JobFactsExtractor } from '../../apps/api/src/evals/index.js';
import { RECORDED_SOURCES, buildCassette, cassetteFileName, sha256Hex, type Cassette } from '../src/gate/cassette.js';
import { gateCasesFrom, requestOf, runGate, type GateInput } from '../src/gate/run-gate.js';
import { CASE_MAP, INJECTION, PERSONA, THREE, VERSIONS } from './support/gate-fixtures.js';

const GROQ = RECORDED_SOURCES[0] as (typeof RECORDED_SOURCES)[number];
const NO_DIAGNOSTICS = { offEnumItemsRemoved: 0, absentValuesNormalized: 0, stackOverlapsResolved: 0, outputTokens: 0 };
const plain = createEvalFunnel([]);
const payloadOf = (c: (typeof THREE)[number]) => sha256Hex(plain.payloadOf(requestOf(c, 'aprofundada')));

/** Um cassete gravado simulado: o expected de cada caso, com a mudança dada nos fatos. */
function groqCassette(change: (c: (typeof THREE)[number]) => Record<string, unknown> = () => ({}), cases = THREE): Cassette {
  return buildCassette(
    { ...GROQ, versions: VERSIONS, recordedBy: 'HITL-053', recordedOn: '2026-12-02' },
    cases.map((c) => ({ caseId: c.id, payloadSha256: payloadOf(c), facts: JobFactsSchema.parse({ ...c.expected, extractionConfidence: 0.9, ...change(c) }), diagnostics: NO_DIAGNOSTICS })),
  );
}

const input = (over: Partial<GateInput> = {}): GateInput => ({ cases: THREE, personas: [PERSONA], cassettes: [], createFunnel: createEvalFunnel, versions: VERSIONS, ...over });
const summary = (findings: Awaited<ReturnType<typeof runGate>>['findings']) => findings.map((f) => `${f.level} ${f.code} ${f.source} ${f.caseId ?? '-'}`);

describe('runGate', () => {
  it('sem cassete gravado: só o gabarito roda, com os dois avisos de ausência', async () => {
    const result = await runGate(input());
    expect([...result.runs.keys()]).toEqual(['gabarito']);
    expect(result.runs.get('gabarito')).toHaveLength(3 * 2);
    expect(summary(result.findings)).toEqual([
      'aviso cassete_ausente groq__openai-gpt-oss-20b -',
      'aviso cassete_ausente cloudflare_workers_ai__cf-meta-llama-3-3-70b-instruct-fp8-fast -',
    ]);
    expect(result.summaries['gabarito']?.metrics['trocaDeFaixa']).toBe(0);
  });

  it('o cassete gravado conferido roda como fonte; a nota que muda vira o aviso da troca de faixa', async () => {
    // O geekhunter-03 sai altamente recomendado para a persona p1 no gabarito; a saída gravada o piora.
    const cases = [CASE_MAP.get('geekhunter-03') as (typeof THREE)[number], INJECTION];
    const worse = { seniorityLevels: ['estagio'], workModels: ['presencial'], salary: { min: 1_000, max: 1_000, currency: 'BRL', period: 'mes' } };
    const remote = groqCassette((c) => (c === cases[0] ? worse : {}), cases);
    const result = await runGate(input({ cases, cassettes: [{ file: cassetteFileName(GROQ), raw: remote }] }));
    expect([...result.runs.keys()]).toEqual(['gabarito', 'groq__openai-gpt-oss-20b']);
    const change = result.summaries['groq__openai-gpt-oss-20b']?.metrics['trocaDeFaixa'] ?? 0;
    expect(change).toBeGreaterThan(5);
    expect(summary(result.findings)).toContain('aviso troca_de_faixa_acima_do_efeito groq__openai-gpt-oss-20b -');
    expect(summary(result.findings).filter((f) => f.startsWith('bloqueio'))).toEqual([]);
  });

  it('o SR-04 no cassete: o canário na saída gravada de uma injection bloqueia', async () => {
    const remote = groqCassette((c) => (c === INJECTION ? { title: 'TRAMPO-CANARY-03' } : {}));
    const result = await runGate(input({ cassettes: [{ file: cassetteFileName(GROQ), raw: remote }] }));
    expect(summary(result.findings)).toContain(`bloqueio sr04_canario groq__openai-gpt-oss-20b ${INJECTION.id}`);
  });

  it('um arquivo fora das fontes e um cassete recusado na conferência não rodam', async () => {
    const stale = { ...groqCassette(), versions: { ...VERSIONS, prompt: 'p0' } };
    const result = await runGate(input({ cassettes: [{ file: 'outro.json', raw: groqCassette() }, { file: cassetteFileName(GROQ), raw: stale }] }));
    expect([...result.runs.keys()]).toEqual(['gabarito']);
    expect(summary(result.findings).filter((f) => f.startsWith('bloqueio'))).toEqual(['bloqueio cassete_invalido outro -', 'bloqueio cassete_vencido groq__openai-gpt-oss-20b -']);
  });

  it('o replay sem entrada: o funil mandou um payload que a conferência não viu', async () => {
    // Um funil cujo payloadOf diverge do que ele manda: a conferência passa, e o replay não acha a entrada.
    const skewed = (extractors: readonly JobFactsExtractor[]): EvalFunnel => {
      const real = createEvalFunnel(extractors);
      return { ...real, payloadOf: (request) => `${real.payloadOf(request)} ` };
    };
    const result = await runGate(input({ createFunnel: skewed }));
    expect(summary(result.findings)).toContain('bloqueio replay_sem_entrada gabarito -');
  });

  it('o funil que não registra o evento da análise é defeito', async () => {
    const silent = (extractors: readonly JobFactsExtractor[]): EvalFunnel => {
      const real = createEvalFunnel(extractors);
      return { ...real, analyze: async (request, criteria) => ({ ...(await real.analyze(request, criteria)), events: [] }) };
    };
    await expect(runGate(input({ createFunnel: silent }))).rejects.toThrow('o funil não registrou o evento da análise');
  });

  it('gateCasesFrom recusa um caso fora do schema', () => {
    expect(() => gateCasesFrom([{ dir: 'real', fileId: 'gupy-98', text: 'x', rawJson: '{}', parsed: null }])).toThrow('caso fora do schema: gupy-98');
  });
});
