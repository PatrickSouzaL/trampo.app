// O histórico no portal (ADR-031 §7.9 D9.1): a rota, o tamanho da página, o cursor opaco, a query estrita e a página
// validada na saída. Cada limite é provado pelo valor na borda (passa) e pelo vizinho de fora (recusado).
import { describe, expect, test } from 'vitest';
import {
  ACCOUNT_ROUTES,
  AccountAnalysesCursorSchema,
  AccountAnalysesPageSchema,
  AccountAnalysesPairQuerySchema,
  AccountAnalysesPairSchema,
  AccountAnalysesQuerySchema,
  AccountAnalysesSummarySchema,
  AccountAnalysisItemSchema,
  normalizeAnalysesSearch,
} from '../src/account.js';
import * as root from '../src/index.js';
import { ACCOUNT_ANALYSES_PAGE_ROWS, ACCOUNT_SUMMARY_MAX_ROWS } from '../src/limits.js';

const ID = '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b';
const WHEN = '2026-11-15T12:00:00.000Z';
const item = { id: ID, createdAt: WHEN, decisionPath: 'extracao_llm', verdict: 'neutro', score: 50, feedback: null } as const;
const CURSOR = 'WyIyMDI2LTExLTE1VDA5OjAwOjAwLjEyMzQ1Ni0wMzowMCIsIjNmMmE5YzFlIl0';
const items = (n: number) => Array.from({ length: n }, () => item);
const page = (over: Record<string, unknown> = {}) => ({ schemaVersion: 1, analysisHistory: true, analyses: items(2), nextCursor: null, ...over });

describe('a rota e o tamanho da página (D9.1)', () => {
  test('GET /v1/account/analyses e 20 por página (o teto do desenho é 50)', () => {
    expect(ACCOUNT_ROUTES.analyses).toBe('/v1/account/analyses');
    expect(ACCOUNT_ANALYSES_PAGE_ROWS).toBe(20);
    expect(ACCOUNT_ANALYSES_PAGE_ROWS).toBeLessThanOrEqual(50);
  });

  test('a raiz exporta o contrato', () => {
    expect(root.AccountAnalysesPageSchema).toBe(AccountAnalysesPageSchema);
    expect(root.ACCOUNT_ANALYSES_PAGE_ROWS).toBe(ACCOUNT_ANALYSES_PAGE_ROWS);
  });
});

describe('o cursor opaco (D9.2)', () => {
  test('base64url de 1 a 160 caracteres', () => {
    expect(AccountAnalysesCursorSchema.safeParse(CURSOR).success).toBe(true);
    expect(AccountAnalysesCursorSchema.safeParse('a').success).toBe(true);
    expect(AccountAnalysesCursorSchema.safeParse('a'.repeat(160)).success).toBe(true);
    expect(AccountAnalysesCursorSchema.safeParse('A-z_09').success).toBe(true);
  });

  test.each(['', 'a'.repeat(161), 'a+b', 'a/b', 'a=', 'a b', 'a,b', 'a"b', '(a)', 'á', `${CURSOR}\n`])('%j é recusado', (value) => {
    expect(AccountAnalysesCursorSchema.safeParse(value).success).toBe(false);
  });
});

describe('a query estrita (D9.1)', () => {
  test('sem nada, ou só o cursor', () => {
    expect(AccountAnalysesQuerySchema.safeParse({}).success).toBe(true);
    expect(AccountAnalysesQuerySchema.parse({ cursor: CURSOR })).toEqual({ cursor: CURSOR });
  });

  test.each([{ cursor: CURSOR, limit: '50' }, { limit: '1' }, { cursor: '' }, { cursor: ['a', 'b'] }, { user_id: ID }])('%j é recusada', (query) => {
    expect(AccountAnalysesQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('a página validada na saída (D9.1, H4 e H5)', () => {
  test('a página com a próxima, e a última sem', () => {
    expect(AccountAnalysesPageSchema.safeParse(page({ analyses: items(ACCOUNT_ANALYSES_PAGE_ROWS), nextCursor: CURSOR })).success).toBe(true);
    expect(AccountAnalysesPageSchema.safeParse(page({ analyses: items(ACCOUNT_ANALYSES_PAGE_ROWS) })).success).toBe(true);
    expect(AccountAnalysesPageSchema.safeParse(page({ analyses: [] })).success).toBe(true);
  });

  test('acima de 20 itens é recusada', () => {
    expect(AccountAnalysesPageSchema.safeParse(page({ analyses: items(ACCOUNT_ANALYSES_PAGE_ROWS + 1) })).success).toBe(false);
  });

  test('a próxima página só com a página cheia', () => {
    expect(AccountAnalysesPageSchema.safeParse(page({ analyses: items(ACCOUNT_ANALYSES_PAGE_ROWS - 1), nextCursor: CURSOR })).success).toBe(false);
  });

  test('com a opção desligada, a lista é vazia e sem próxima (H6)', () => {
    expect(AccountAnalysesPageSchema.safeParse(page({ analysisHistory: false, analyses: [], nextCursor: null })).success).toBe(true);
    expect(AccountAnalysesPageSchema.safeParse(page({ analysisHistory: false })).success).toBe(false);
    expect(AccountAnalysesPageSchema.safeParse(page({ analysisHistory: false, analyses: [], nextCursor: CURSOR })).success).toBe(false);
  });

  test('outra versão, chave extra ou cursor fora da forma são recusados', () => {
    expect(AccountAnalysesPageSchema.safeParse(page({ schemaVersion: 2 })).success).toBe(false);
    expect(AccountAnalysesPageSchema.safeParse(page({ userId: ID })).success).toBe(false);
    expect(AccountAnalysesPageSchema.safeParse(page({ analyses: items(ACCOUNT_ANALYSES_PAGE_ROWS), nextCursor: 'a/b' })).success).toBe(false);
  });

  test('o item é o registro mínimo e a avaliação: nunca o texto, o título, a empresa nem o requestId (H5)', () => {
    expect(AccountAnalysisItemSchema.safeParse({ ...item, feedback: { agreement: 'discordo', reason: 'outro' } }).success).toBe(true);
    expect(AccountAnalysisItemSchema.safeParse({ ...item, feedback: { agreement: 'concordo', reason: null } }).success).toBe(true);
    for (const extra of [{ text: 'vaga' }, { titleHint: 'Dev' }, { company: 'Acme' }, { requestId: ID }, { userId: ID }]) {
      expect(AccountAnalysisItemSchema.safeParse({ ...item, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
    expect(AccountAnalysisItemSchema.safeParse({ ...item, feedback: { agreement: 'talvez', reason: null } }).success).toBe(false);
    expect(AccountAnalysisItemSchema.safeParse({ ...item, feedback: { agreement: 'discordo', reason: 'texto livre' } }).success).toBe(false);
    expect(AccountAnalysisItemSchema.safeParse({ ...item, feedback: { agreement: 'discordo', reason: null, updatedAt: WHEN } }).success).toBe(false);
    expect(AccountAnalysisItemSchema.safeParse({ ...item, score: 101 }).success).toBe(false);
  });

  test('a página cheia, com os maiores valores, fica abaixo de 8 KiB', () => {
    const big = { ...item, verdict: 'altamente_recomendado', decisionPath: 'fallback_deterministico', feedback: { agreement: 'discordo', reason: 'fato_extraido_errado' } };
    const full = { ...page(), analyses: Array.from({ length: ACCOUNT_ANALYSES_PAGE_ROWS }, () => big), nextCursor: 'a'.repeat(160) };
    expect(AccountAnalysesPageSchema.safeParse(full).success).toBe(true);
    expect(JSON.stringify(full).length).toBeLessThan(8_192);
  });
});

describe('os filtros (ADR-040 D1)', () => {
  test('o veredito do enum e a busca de 2 a 60, com pontuação e curingas como texto', () => {
    for (const q of ['C#', 'a'.repeat(60), '😀'.repeat(60), '100% (SP), "x" _*\\', 'Análise']) {
      expect(AccountAnalysesQuerySchema.parse({ q, verdict: 'foge', cursor: CURSOR })).toEqual({ q, verdict: 'foge', cursor: CURSOR });
    }
  });

  test.each([{ verdict: 'otimo' }, { verdict: '' }, { verdict: ['foge'] }, { q: '' }, { q: 'a' }, { q: 'a'.repeat(61) }, { q: ' ab' }, { q: 'a  b' }, { q: 'a\tb' }, { q: 'ａｂ' }, { q: 'a\u200Bb' }, { q: 'a\u0000b' }, { q: ['ab'] }])(
    '%j é recusada',
    (query) => expect(AccountAnalysesQuerySchema.safeParse(query).success).toBe(false),
  );

  test('normalizar dá a forma aceita, e repetir não muda nada', () => {
    for (const raw of ['  Dev \t Pleno\n', 'ＤＥＶ', 'e\u0301 b', 'a\u00A0b']) {
      const once = normalizeAnalysesSearch(raw);
      expect(normalizeAnalysesSearch(once)).toBe(once);
      expect(AccountAnalysesQuerySchema.safeParse({ q: once }).success, raw).toBe(true);
    }
    expect(normalizeAnalysesSearch('  Dev \t Pleno\n')).toBe('Dev Pleno');
  });
});

describe('o resumo do painel (ADR-040 D2)', () => {
  const none = { altamente_recomendado: 0, recomendado: 0, neutro: 0, baixo_alinhamento: 0, foge: 0 };
  const summary = (over: Record<string, unknown> = {}) => ({
    schemaVersion: 1,
    analysisHistory: true,
    total: 2,
    truncated: false,
    averageScore: 50,
    verdicts: { ...none, foge: 2 },
    dimensions: [{ dimension: 'stack', missed: 2, notInformed: 0 }],
    ...over,
  });
  const empty = { total: 0, averageScore: null, verdicts: none, dimensions: [] };

  test('a rota, com e sem análises', () => {
    expect(ACCOUNT_ROUTES.analysesSummary).toBe('/v1/account/analyses/summary');
    for (const ok of [summary(), summary(empty), summary({ ...empty, analysisHistory: false })]) expect(AccountAnalysesSummarySchema.safeParse(ok).success).toBe(true);
  });

  test.each<[string, Record<string, unknown>]>([
    ['desligado com análises', { analysisHistory: false }],
    ['a média sem análises', { ...empty, averageScore: 0 }],
    ['análises sem média', { averageScore: null }],
    ['os vereditos fora do total', { verdicts: { ...none, foge: 1 } }],
    ['um veredito faltando', { verdicts: { foge: 2 } }],
    ['o critério repetido', { dimensions: [{ dimension: 'stack', missed: 1, notInformed: 0 }, { dimension: 'stack', missed: 1, notInformed: 0 }] }],
    ['um texto a mais', { jobTitle: 'x' }],
    ['um texto no critério', { dimensions: [{ dimension: 'stack', missed: 1, notInformed: 0, text: 'x' }] }],
    ['acima do teto', { total: ACCOUNT_SUMMARY_MAX_ROWS + 1, verdicts: { ...none, foge: ACCOUNT_SUMMARY_MAX_ROWS + 1 } }],
  ])('%s: recusado', (_caso, over) => {
    expect(AccountAnalysesSummarySchema.safeParse(summary(over)).success).toBe(false);
  });
});

describe('o par da comparação (ADR-040 D6)', () => {
  const [a, b] = ['3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b', '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e'];
  const item = (id: string) => ({ id, createdAt: '2026-11-15T12:00:00.000Z', decisionPath: 'extracao_llm', verdict: 'neutro', score: 50, feedback: null });
  const result = (over: Record<string, unknown> = {}) => ({ schemaVersion: 1, analysisHistory: true, pair: [item(a), item(b)], ...over });

  test('os dois códigos, e só eles', () => {
    expect(AccountAnalysesPairQuerySchema.safeParse({ a, b }).success).toBe(true);
    for (const bad of [{}, { a }, { b }, { a, b: a }, { a, b: a.toUpperCase() }, { a, b: 'x' }, { a: `${a})`, b }, { a, b, c: a }, { a: [a, b], b }]) expect(AccountAnalysesPairQuerySchema.safeParse(bad).success).toBe(false);
  });

  test('o par ou o `null`; nunca um lado só, o mesmo dos dois lados nem o par com o histórico desligado', () => {
    for (const ok of [result(), result({ pair: null }), result({ analysisHistory: false, pair: null })]) expect(AccountAnalysesPairSchema.safeParse(ok).success).toBe(true);
    for (const bad of [{ pair: [item(a)] }, { pair: [item(a), null] }, { pair: [item(a), item(a)] }, { pair: [item(a), item(b), item(b)] }, { analysisHistory: false }, { motivo: 'outra_conta' }]) {
      expect(AccountAnalysesPairSchema.safeParse(result(bad)).success).toBe(false);
    }
  });
});
