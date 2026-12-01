// F1-EVL-01 (ADR-032 D2, condições 4 a 8): o cassete simulado aceito, cada achado da conferência com a mensagem certa
// e sem valor, o replay e a montagem do gravador.
import { JobFactsSchema, type JobFacts } from '@trampo/contracts';
import { describe, expect, it } from 'vitest';
import {
  GABARITO,
  RECORDED_SOURCES,
  buildCassette,
  cassetteFileName,
  factsDigest,
  gabaritoCassette,
  replayExtractor,
  sha256Hex,
  sourceName,
  verifyCassette,
  type Cassette,
} from '../src/gate/cassette.js';
import { NORMAL, THREE, VERSIONS } from './support/gate-fixtures.js';

const CANARY = 'TRAMPO-CANARY-99';
const payloads = new Map(THREE.map((c, i) => [c.id, sha256Hex(`payload ${i}`)]));
const expectation = { versions: VERSIONS, payloads };
const factsOf = (i: number): JobFacts => JobFactsSchema.parse({ ...(THREE[i] as (typeof THREE)[number]).expected, extractionConfidence: 0.8 });
const GROQ = RECORDED_SOURCES[0] as (typeof RECORDED_SOURCES)[number];

function recorded(): Cassette {
  return buildCassette({ ...GROQ, versions: VERSIONS, recordedBy: 'HITL-053', recordedOn: '2026-12-02' }, [
    { caseId: THREE[2]?.id as string, payloadSha256: payloads.get(THREE[2]?.id as string) as string, facts: null },
    { caseId: THREE[0]?.id as string, payloadSha256: payloads.get(THREE[0]?.id as string) as string, facts: factsOf(0) },
    { caseId: THREE[1]?.id as string, payloadSha256: payloads.get(THREE[1]?.id as string) as string, facts: factsOf(1) },
  ]);
}

const verify = (raw: unknown) => verifyCassette('groq__teste', raw, expectation);
const details = (raw: unknown) => verify(raw).findings.map((f) => `${f.code} ${f.caseId ?? '-'} ${f.detail}`);

describe('nomes das fontes', () => {
  it('o gabarito, o Groq e o Workers AI viram nomes de arquivo sem barra', () => {
    expect(sourceName(GABARITO)).toBe('gabarito');
    expect(RECORDED_SOURCES.map(cassetteFileName)).toEqual(['groq__openai-gpt-oss-20b.json', 'cloudflare_workers_ai__cf-meta-llama-3-3-70b-instruct-fp8-fast.json']);
  });
});

describe('buildCassette (o gravador do HITL-053 e o gabarito)', () => {
  it('em ordem de caso, com o hash dos fatos e o recusado sem fatos', () => {
    const cassette = recorded();
    expect(cassette.entries.map((e) => e.caseId)).toEqual([...THREE.map((c) => c.id)].sort());
    const refused = cassette.entries.find((e) => e.caseId === THREE[2]?.id);
    expect(refused).toMatchObject({ outcome: 'recusado', facts: null, factsSha256: null });
    const accepted = cassette.entries.find((e) => e.caseId === THREE[0]?.id);
    expect(accepted?.factsSha256).toBe(factsDigest(factsOf(0)));
  });

  it('o hash dos fatos não depende da ordem das chaves (é o da forma do schema)', () => {
    const facts = factsOf(0);
    const reversed = Object.fromEntries(Object.entries(facts).reverse()) as JobFacts;
    expect(factsDigest(reversed)).toBe(factsDigest(facts));
  });

  it('o gabarito: o expected com confiança 1, e um caso sem payload é defeito', () => {
    const cassette = gabaritoCassette(THREE, payloads, VERSIONS);
    expect(cassette).toMatchObject({ provider: 'groq', model: 'gabarito-gd1', recordedBy: 'gabarito' });
    expect(cassette.entries.every((e) => e.facts?.extractionConfidence === 1)).toBe(true);
    expect(() => gabaritoCassette(THREE, new Map(), VERSIONS)).toThrow();
  });
});

describe('verifyCassette (condições 4 a 8)', () => {
  it('o cassete simulado conferido é servido', () => {
    expect(verify(recorded())).toEqual({ cassette: recorded(), findings: [] });
  });

  it('fora do schema: cassete_invalido com o caminho e o código, nunca o valor', () => {
    const findings = details({ ...recorded(), extra: CANARY });
    expect(findings).toEqual([' cassete_invalido - : unrecognized_keys'.trim()]);
    expect(details({ ...recorded(), model: `bad ${CANARY}` })).toEqual(['cassete_invalido - model: invalid_format']);
    const incoherent = { ...recorded(), entries: recorded().entries.map((e) => ({ ...e, outcome: 'aceito', facts: null, factsSha256: null })) };
    expect(details(incoherent)[0]).toBe('cassete_invalido - entries.0: custom');
    expect(JSON.stringify(verify({ ...recorded(), extra: CANARY }).findings)).not.toContain(CANARY);
  });

  it.each(['normalizer', 'selector', 'prompt', 'guard'] as const)('a versão %s trocada: cassete_vencido com a regravação', (field) => {
    const raw = { ...recorded(), versions: { ...VERSIONS, [field]: 'v9' } };
    expect(details(raw)).toEqual([`cassete_vencido - ${field}: v9 -> ${VERSIONS[field]}; regravar pelo HITL-053 (gasta cota)`]);
    expect(verify(raw).cassette).toBeNull();
  });

  it('o payload de um caso mudou: cassete_vencido no caso', () => {
    const raw = recorded();
    const entries = raw.entries.map((e) => (e.caseId === NORMAL.id ? { ...e, payloadSha256: sha256Hex('outro') } : e));
    expect(details({ ...raw, entries })).toEqual([`cassete_vencido ${NORMAL.id} payloadSha256; regravar pelo HITL-053 (gasta cota)`]);
  });

  it('um fato trocado à mão: cassete_adulterado, sem o fato na mensagem', () => {
    const raw = recorded();
    const entries = raw.entries.map((e) => (e.caseId === NORMAL.id && e.facts !== null ? { ...e, facts: { ...e.facts, title: CANARY } } : e));
    const findings = verify({ ...raw, entries }).findings;
    expect(findings.map((f) => `${f.code} ${f.caseId ?? '-'}`)).toEqual([`cassete_adulterado ${NORMAL.id}`]);
    expect(JSON.stringify(findings)).not.toContain(CANARY);
  });

  it('o caso que falta, a entrada sem caso e o caso repetido: cassete_incompleto', () => {
    const raw = recorded();
    const [a, b] = raw.entries as [Cassette['entries'][number], Cassette['entries'][number]];
    expect(details({ ...raw, entries: [a, b] })).toEqual([`cassete_incompleto ${raw.entries[2]?.caseId ?? ''} caso sem entrada`]);
    expect(details({ ...raw, entries: [...raw.entries, { ...a, caseId: 'gupy-99' }] })).toEqual(['cassete_incompleto gupy-99 entrada sem caso no gd1']);
    expect(details({ ...raw, entries: [...raw.entries, a] })).toEqual([`cassete_incompleto ${a.caseId} caso repetido`]);
  });
});

describe('replayExtractor (a Camada 2 sem rede)', () => {
  const signal = new AbortController().signal;
  const attempt = { signal, timeoutMs: 3_000 };

  it('a entrada aceita volta como saída bruta; a recusada e a que falta, erro permanente', async () => {
    const cassette = recorded();
    const replay = replayExtractor({ ...cassette, entries: cassette.entries.map((e, i) => ({ ...e, payloadSha256: sha256Hex(`texto ${i}`) })) });
    expect(replay.extractor).toMatchObject({ provider: 'groq', model: 'openai/gpt-oss-20b' });
    const accepted = cassette.entries.findIndex((e) => e.facts !== null);
    const refused = cassette.entries.findIndex((e) => e.facts === null);
    const ok = await replay.extractor.call({ text: `texto ${accepted}` }, attempt);
    expect(ok).toEqual({ ok: true, raw: JSON.stringify(cassette.entries[accepted]?.facts), usage: { inputTokens: 0, outputTokens: 0 } });
    expect(await replay.extractor.call({ text: `texto ${refused}` }, attempt)).toEqual({ ok: false, failure: 'erro_permanente' });
    expect(replay.misses()).toBe(0);
    expect(await replay.extractor.call({ text: 'sem entrada' }, attempt)).toEqual({ ok: false, failure: 'erro_permanente' });
    expect(replay.misses()).toBe(1);
  });
});
