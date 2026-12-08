// F1-EVL-01 (ADR-032 D2, condições 4 a 8): o cassete simulado aceito, cada achado da conferência com a mensagem certa
// e sem valor, o replay e a montagem do gravador. F1-LLM-WAI-01 W1 (ADR-020 §11): a versão 2 com os diagnósticos da
// guarda por entrada (só inteiros), a versão 1 ainda lida, o hash da 2 cobrindo os contadores e o resultado do router.
import { JobFactsSchema, type JobFacts } from '@trampo/contracts';
import { describe, expect, it } from 'vitest';
import {
  CASSETTE_SCHEMA_VERSION,
  GABARITO,
  RECORDED_SOURCES,
  buildCassette,
  cassetteFileName,
  entryDigest,
  factsDigest,
  gabaritoCassette,
  recordedResultOf,
  replayExtractor,
  sha256Hex,
  sourceName,
  verifyCassette,
  type Cassette,
  type CassetteDiagnostics,
  type RecordedCassette,
} from '../src/gate/cassette.js';
import { NORMAL, THREE, VERSIONS } from './support/gate-fixtures.js';

const CANARY = 'TRAMPO-CANARY-99';
const payloads = new Map(THREE.map((c, i) => [c.id, sha256Hex(`payload ${i}`)]));
const expectation = { versions: VERSIONS, payloads };
const factsOf = (i: number): JobFacts => JobFactsSchema.parse({ ...(THREE[i] as (typeof THREE)[number]).expected, extractionConfidence: 0.8 });
const GROQ = RECORDED_SOURCES[0] as (typeof RECORDED_SOURCES)[number];
const diagnosticsOf = (i: number): CassetteDiagnostics => ({ offEnumItemsRemoved: i + 1, absentValuesNormalized: 2 * i, stackOverlapsResolved: i, outputTokens: 400 + i });

function recorded(): RecordedCassette {
  return buildCassette({ ...GROQ, versions: VERSIONS, recordedBy: 'HITL-053', recordedOn: '2026-12-02' }, [
    { caseId: THREE[2]?.id as string, payloadSha256: payloads.get(THREE[2]?.id as string) as string, facts: null, diagnostics: null },
    { caseId: THREE[0]?.id as string, payloadSha256: payloads.get(THREE[0]?.id as string) as string, facts: factsOf(0), diagnostics: diagnosticsOf(0) },
    { caseId: THREE[1]?.id as string, payloadSha256: payloads.get(THREE[1]?.id as string) as string, facts: factsOf(1), diagnostics: diagnosticsOf(1) },
  ]);
}

/** A mesma gravação na forma da versão 1 (as gravações do HITL-053 de hoje): sem os diagnósticos, o hash só dos fatos. */
function recordedV1(): unknown {
  const v2 = recorded();
  return {
    ...v2,
    cassetteSchemaVersion: 1,
    entries: v2.entries.map(({ diagnostics: _omit, ...entry }) => ({ ...entry, factsSha256: entry.facts === null ? null : factsDigest(entry.facts) })),
  };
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
  it('em ordem de caso, na versão 2, com o hash dos fatos e dos diagnósticos e o recusado sem nada', () => {
    const cassette = recorded();
    expect(CASSETTE_SCHEMA_VERSION).toBe(2);
    expect(cassette.cassetteSchemaVersion).toBe(2);
    expect(cassette.entries.map((e) => e.caseId)).toEqual([...THREE.map((c) => c.id)].sort());
    const refused = cassette.entries.find((e) => e.caseId === THREE[2]?.id);
    expect(refused).toEqual({ caseId: THREE[2]?.id, payloadSha256: payloads.get(THREE[2]?.id as string), outcome: 'recusado', facts: null, factsSha256: null, diagnostics: null });
    const accepted = cassette.entries.find((e) => e.caseId === THREE[0]?.id);
    expect(accepted?.diagnostics).toEqual(diagnosticsOf(0));
    expect(accepted?.factsSha256).toBe(entryDigest(factsOf(0), diagnosticsOf(0)));
    // O hash da versão 2 não é o só dos fatos: um contador trocado à mão também acusa (T56).
    expect(accepted?.factsSha256).not.toBe(factsDigest(factsOf(0)));
    expect(entryDigest(factsOf(0), { ...diagnosticsOf(0), outputTokens: 401 })).not.toBe(entryDigest(factsOf(0), diagnosticsOf(0)));
  });

  it('cada contador entra no hash da versão 2', () => {
    const base = diagnosticsOf(3);
    const digests = new Set([base, ...(Object.keys(base) as (keyof CassetteDiagnostics)[]).map((k) => ({ ...base, [k]: base[k] + 1 }))].map((d) => entryDigest(factsOf(0), d)));
    expect(digests.size).toBe(5);
  });

  it('fatos sem diagnósticos (ou o contrário) não montam um cassete', () => {
    const header = { ...GROQ, versions: VERSIONS, recordedBy: 'HITL-053', recordedOn: '2026-12-02' } as const;
    const id = THREE[0]?.id as string;
    const sha = payloads.get(id) as string;
    expect(() => buildCassette(header, [{ caseId: id, payloadSha256: sha, facts: factsOf(0), diagnostics: null }])).toThrow();
    expect(() => buildCassette(header, [{ caseId: id, payloadSha256: sha, facts: null, diagnostics: diagnosticsOf(0) }])).toThrow();
  });

  it('o hash dos fatos não depende da ordem das chaves (é o da forma do schema)', () => {
    const facts = factsOf(0);
    const reversed = Object.fromEntries(Object.entries(facts).reverse()) as JobFacts;
    expect(factsDigest(reversed)).toBe(factsDigest(facts));
  });

  it('o gabarito: o expected com confiança 1, sem nada tirado pela guarda, e um caso sem payload é defeito', () => {
    const cassette = gabaritoCassette(THREE, payloads, VERSIONS);
    expect(cassette).toMatchObject({ provider: 'groq', model: 'gabarito-gd1', recordedBy: 'gabarito', cassetteSchemaVersion: 2 });
    expect(cassette.entries.every((e) => e.facts?.extractionConfidence === 1)).toBe(true);
    expect(cassette.entries.map((e) => e.diagnostics)).toEqual(THREE.map(() => ({ offEnumItemsRemoved: 0, absentValuesNormalized: 0, stackOverlapsResolved: 0, outputTokens: 0 })));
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

  it('a versão 1 (as gravações de hoje, sem os diagnósticos) ainda é conferida e servida', () => {
    const v1 = recordedV1();
    const result = verify(v1);
    expect(result.findings).toEqual([]);
    expect(result.cassette).toEqual(v1);
  });

  it('a versão 1 com um fato trocado à mão: cassete_adulterado (o hash da 1 é o dos fatos)', () => {
    const v1 = recordedV1() as { entries: Record<string, unknown>[] };
    const entries = v1.entries.map((e) => (e['caseId'] === NORMAL.id ? { ...e, facts: { ...(e['facts'] as JobFacts), title: CANARY } } : e));
    expect(details({ ...v1, entries })).toEqual([`cassete_adulterado ${NORMAL.id} factsSha256 não confere com os facts`]);
  });

  it('a forma de cada versão é estrita: diagnósticos na 1, a 2 sem eles, a recusa com eles e uma versão desconhecida', () => {
    const v1 = recordedV1() as { entries: Record<string, unknown>[] };
    expect(details({ ...v1, entries: v1.entries.map((e) => ({ ...e, diagnostics: null })) })).toEqual(
      [0, 1, 2].map((i) => `cassete_invalido - entries.${i}: unrecognized_keys`),
    );
    const v2 = recorded();
    expect(details({ ...v2, entries: v2.entries.map(({ diagnostics: _omit, ...e }) => e) })[0]).toBe('cassete_invalido - entries.0.diagnostics: invalid_type');
    const refusedWith = v2.entries.map((e) => (e.facts === null ? { ...e, diagnostics: diagnosticsOf(0) } : e));
    const refusedIndex = v2.entries.findIndex((e) => e.facts === null);
    expect(details({ ...v2, entries: refusedWith })).toEqual([`cassete_invalido - entries.${refusedIndex}: custom`]);
    expect(details({ ...v2, entries: v2.entries.map((e) => (e.diagnostics === null ? e : { ...e, diagnostics: { ...e.diagnostics, extra: 1 } })) })[0]).toMatch(
      /^cassete_invalido - entries\.\d\.diagnostics: unrecognized_keys$/,
    );
    expect(details({ ...v2, entries: v2.entries.map((e) => (e.diagnostics === null ? e : { ...e, diagnostics: { ...e.diagnostics, outputTokens: -1 } })) })[0]).toMatch(
      /^cassete_invalido - entries\.\d\.diagnostics\.outputTokens: too_small$/,
    );
    expect(details({ ...v2, entries: v2.entries.map((e) => (e.diagnostics === null ? e : { ...e, diagnostics: { ...e.diagnostics, stackOverlapsResolved: 1.5 } })) })[0]).toMatch(
      /^cassete_invalido - entries\.\d\.diagnostics\.stackOverlapsResolved: invalid_type$/,
    );
    expect(details({ ...v2, cassetteSchemaVersion: 3 })).toEqual(['cassete_invalido - cassetteSchemaVersion: invalid_union']);
  });

  it('um contador trocado à mão na versão 2: cassete_adulterado, sem o valor na mensagem', () => {
    const raw = recorded();
    const entries = raw.entries.map((e) => (e.caseId === NORMAL.id && e.diagnostics !== null ? { ...e, diagnostics: { ...e.diagnostics, offEnumItemsRemoved: 9_999 } } : e));
    const findings = verify({ ...raw, entries }).findings;
    expect(findings.map((f) => `${f.code} ${f.caseId ?? '-'} ${f.detail}`)).toEqual([`cassete_adulterado ${NORMAL.id} factsSha256 não confere com os facts`]);
    expect(JSON.stringify(findings)).not.toContain('9999');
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

  it('a versão 1 serve os mesmos fatos que a 2 (os diagnósticos nunca chegam ao funil)', async () => {
    const v1 = verify(recordedV1()).cassette as Cassette;
    const v2 = recorded();
    const accepted = v2.entries.findIndex((e) => e.facts !== null);
    const text = (c: Cassette) => replayExtractor({ ...c, entries: c.entries.map((e, i) => ({ ...e, payloadSha256: sha256Hex(`texto ${i}`) })) });
    const [a, b] = await Promise.all([text(v1).extractor.call({ text: `texto ${accepted}` }, attempt), text(v2).extractor.call({ text: `texto ${accepted}` }, attempt)]);
    expect(a).toEqual(b);
    const raw = b.ok ? (JSON.parse(b.raw) as Record<string, unknown>) : {};
    expect(Object.keys(raw)).toEqual(Object.keys(JobFactsSchema.shape));
  });
});

describe('recordedResultOf (o gravador lê o resultado do router de produção)', () => {
  const id = THREE[0]?.id as string;
  const sha = payloads.get(id) as string;
  const sanitization = { urlsRemoved: 7, hiddenOrMarkupRemoved: 6, malformedItemsRemoved: 5, offEnumItemsRemoved: 3, absentValuesNormalized: 2, stackOverlapsResolved: 1, duplicatesRemoved: 4, itemsCut: 8, textTruncated: true, injectionSignal: false };

  it('a saída aceita: os fatos e só os três contadores da guarda e os tokens de saída', () => {
    // A forma do ExtractionOutcome do router (com o saneamento inteiro e os tokens de entrada): só a projeção sai.
    const outcome = { ok: true as const, facts: factsOf(0), sanitization, usage: { inputTokens: 900, outputTokens: 321 }, provider: 'groq', trail: [] };
    const result = recordedResultOf(id, sha, outcome);
    expect(result).toEqual({ caseId: id, payloadSha256: sha, facts: factsOf(0), diagnostics: { offEnumItemsRemoved: 3, absentValuesNormalized: 2, stackOverlapsResolved: 1, outputTokens: 321 } });
    expect(Object.keys(result?.diagnostics ?? {})).toEqual(['offEnumItemsRemoved', 'absentValuesNormalized', 'stackOverlapsResolved', 'outputTokens']);
  });

  it('contador acima do teto satura (o cassete nunca deixa de ser gravado por um número grande)', () => {
    const huge = { ...sanitization, offEnumItemsRemoved: 10 ** 9 };
    const outcome = { ok: true as const, facts: factsOf(0), sanitization: huge, usage: { inputTokens: 0, outputTokens: 10 ** 9 } };
    const result = recordedResultOf(id, sha, outcome);
    expect(result?.diagnostics).toEqual({ offEnumItemsRemoved: 100_000, absentValuesNormalized: 2, stackOverlapsResolved: 1, outputTokens: 100_000 });
  });

  it('a recusa do g4 vira a entrada recusada; qualquer outra falha para a rodada (null)', () => {
    expect(recordedResultOf(id, sha, { ok: false, reason: 'saida_invalida' })).toEqual({ caseId: id, payloadSha256: sha, facts: null, diagnostics: null });
    for (const reason of ['prazo_esgotado', 'limite_do_provedor', 'erro_do_provedor', 'sem_provedor']) {
      expect(recordedResultOf(id, sha, { ok: false, reason })).toBeNull();
    }
  });
});
