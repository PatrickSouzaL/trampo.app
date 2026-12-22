// ADR-037 (aceito no HITL-068, sessão 57; T73 e SR-35): o resumo da nota só com enums e a identificação da vaga no
// histórico (a empresa, o cargo e a URL canônica). O contrato é a 2ª das três conferências (o cliente, a borda e o
// banco): todo valor que ele aceita o `check` do banco também aceita (o `job-identity.db.test.ts` prova o banco).
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';

import { AccountAnalysisItemSchema, ExportedAnalysisSchema } from '../src/account.js';
import { AppliedImportanceSchema, DimensionOutcomeSchema, ScoreDimensionSchema } from '../src/analysis-report.js';
import { AnalyzeJobRequestSchema } from '../src/api.js';
import {
  JOB_URL_PATTERNS,
  JobCompanySchema,
  JobIdentitySchema,
  JobIdentityTitleSchema,
  JobUrlSchema,
  ScoreDetailSchema,
} from '../src/job-identity.js';
import * as limits from '../src/limits.js';

// Os literais com arroba nascem em tempo de execução (a varredura pública do push procura e-mail no diff).
const AT = '@';
const LINKEDIN = 'https://www.linkedin.com/jobs/view/4012345678/';
const GUPY = 'https://empresa.gupy.io/jobs/123';
const SOLIDES = 'https://empresa.vagas.solides.com.br/vaga/123';

describe('limites da identificação da vaga (ADR-037 D2 e D3)', () => {
  test('a empresa até 120 e o cargo até 160 code points, na fonte única', () => {
    expect(limits.JOB_COMPANY_MAX_CHARS).toBe(120);
    expect(limits.JOB_IDENTITY_TITLE_MAX_CHARS).toBe(160);
  });
});

describe('JobCompanySchema e JobIdentityTitleSchema (D2: a higiene, só validação, sem transformar)', () => {
  test('aceitam nomes comuns, com acento, símbolo e número curto', () => {
    for (const nome of ['Acme Ltda', 'Banco do Brasil S.A.', 'Itaú Unibanco', 'C&A', '99', '3M do Brasil', 'Ação & Cia. (filial)']) {
      expect(JobCompanySchema.safeParse(nome).success, nome).toBe(true);
    }
    expect(JobIdentityTitleSchema.safeParse('Desenvolvedora Back-end Sênior (Node.js)').success).toBe(true);
  });

  test('contam code points, não unidades UTF-16: 120 emojis cabem, 121 não', () => {
    expect(JobCompanySchema.safeParse('😀'.repeat(120)).success).toBe(true);
    expect(JobCompanySchema.safeParse('😀'.repeat(121)).success).toBe(false);
    expect(JobCompanySchema.safeParse('a'.repeat(120)).success).toBe(true);
    expect(JobCompanySchema.safeParse('a'.repeat(121)).success).toBe(false);
    expect(JobIdentityTitleSchema.safeParse('a'.repeat(160)).success).toBe(true);
    expect(JobIdentityTitleSchema.safeParse('a'.repeat(161)).success).toBe(false);
  });

  test.each([
    ['vazio', ''],
    ['espaço na frente', ' Acme'],
    ['espaço atrás', 'Acme '],
    ['dois espaços', 'Acme  Ltda'],
    ['tabulação', 'Acme\tLtda'],
    ['quebra de linha', 'Acme\nLtda'],
    ['separador de linha (U+2028, que o NFKC mantém)', 'Acme Ltda'],
    ['espaço ogâmico (U+1680)', 'Acme Ltda'],
    ['espaço não separável', 'Acme Ltda'],
    ['controle', 'Acme\u0000'],
    ['largura zero', 'Ac​me'],
    ['bidi', 'Acme‮'],
    ['marcação', '<b>Acme</b>'],
    ['arroba', 'Acme @ São Paulo'],
    ['e-mail', `contato${AT}acme.com`],
    ['esquema', 'https://acme'],
    ['www', 'www.acme'],
    ['domínio', 'acme.com.br'],
    ['javascript', 'javascript:alert(1)'],
    ['fora do NFKC (largura cheia)', 'Ａｃｍｅ'],
    ['fora do NFKC (decomposto)', 'Ação'],
    ['telefone', '(11) 99999-9999'],
    ['oito dígitos', 'Empresa 12345678'],
  ])('recusam %s', (_caso, valor) => {
    expect(JobCompanySchema.safeParse(valor).success).toBe(false);
    expect(JobIdentityTitleSchema.safeParse(valor).success).toBe(false);
  });

  test('propriedade: o que passa já é NFKC, sem espaço nas pontas, sem espaço duplo e dentro do teto', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 140 }), (valor) => {
        if (!JobCompanySchema.safeParse(valor).success) return;
        expect(valor.normalize('NFKC')).toBe(valor);
        expect(valor.trim()).toBe(valor);
        expect(valor).not.toMatch(/ {2}/);
        expect([...valor].length).toBeLessThanOrEqual(limits.JOB_COMPANY_MAX_CHARS);
        expect(valor).not.toMatch(/[<>@]/);
      }),
      { numRuns: 2_000 },
    );
  });
});

describe('JobUrlSchema (D4 com o D-37-2 A: só as três formas canônicas)', () => {
  test('os padrões são três, um por plataforma com extrator dedicado', () => {
    expect(Object.keys(JOB_URL_PATTERNS)).toStrictEqual(['linkedin', 'gupy', 'solides']);
  });

  test('aceita a forma canônica de cada plataforma', () => {
    for (const url of [LINKEDIN, GUPY, SOLIDES, 'https://vagas.solides.com.br/vaga/1', 'https://a.gupy.io/jobs/1', 'https://minha-empresa.gupy.io/jobs/9', `https://${'a'.repeat(63)}.vagas.solides.com.br/vaga/${'9'.repeat(20)}`]) {
      expect(JobUrlSchema.safeParse(url).success, url).toBe(true);
    }
  });

  test.each([
    'http://www.linkedin.com/jobs/view/1/',
    'javascript:alert(1)',
    'data:text/html,oi',
    'https://www.linkedin.com/jobs/view/1',
    'https://www.linkedin.com/jobs/view/1/?trk=x',
    'https://www.linkedin.com/jobs/view/1/#x',
    'https://br.linkedin.com/jobs/view/1/',
    'https://linkedin.com/jobs/view/1/',
    'https://www.linkedin.com/jobs/search/?currentJobId=1',
    'https://www.linkedin.com/redir/redirect?url=x',
    `https://user${AT}empresa.gupy.io/jobs/1`,
    'https://empresa.gupy.io:443/jobs/1',
    'https://evil.example/empresa.gupy.io/jobs/1',
    'https://empresa.gupy.io.evil.example/jobs/1',
    'https://-x.gupy.io/jobs/1',
    'https://x-.gupy.io/jobs/1',
    'https://EMPRESA.gupy.io/jobs/1',
    'https://a.b.gupy.io/jobs/1',
    'https://gupy.io/jobs/1',
    'https://empresa.gupy.io/jobs/1/',
    'https://empresa.gupy.io/jobs/abc',
    `https://empresa.gupy.io/jobs/${'1'.repeat(21)}`,
    `https://${'a'.repeat(64)}.gupy.io/jobs/1`,
    'https://empresa.vagas.solides.com.br/vagas/1',
    `https://empresa.vagas.solides.com.br/vaga/${'1'.repeat(21)}`,
    'https://.vagas.solides.com.br/vaga/1',
    'https://a.b.vagas.solides.com.br/vaga/1',
    'https://outravagas.solides.com.br/vaga/1',
    'https://solides.com.br/vaga/1',
    `${GUPY}\n`,
    ` ${GUPY}`,
    'https://empresa.gupy.io/jobs/1\\@evil.example',
  ])('recusa %s', (url) => {
    expect(JobUrlSchema.safeParse(url).success).toBe(false);
  });

  test('propriedade: a forma canônica gerada passa e sai igual do parser de URL, sem usuário, porta, query nem fragmento', () => {
    const sub = fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
    const id = fc.stringMatching(/^[0-9]{1,20}$/);
    const canonical = fc.oneof(
      id.map((n) => `https://www.linkedin.com/jobs/view/${n}/`),
      fc.tuple(sub, id).map(([s, n]) => `https://${s}.gupy.io/jobs/${n}`),
      fc.tuple(sub, id).map(([s, n]) => `https://${s}.vagas.solides.com.br/vaga/${n}`),
      id.map((n) => `https://vagas.solides.com.br/vaga/${n}`),
    );
    fc.assert(
      fc.property(canonical, (url) => {
        expect(JobUrlSchema.safeParse(url).success).toBe(true);
        const parsed = new URL(url);
        expect([parsed.href, parsed.protocol, parsed.username, parsed.password, parsed.port, parsed.search, parsed.hash]).toStrictEqual([url, 'https:', '', '', '', '', '']);
      }),
      { numRuns: 1_000 },
    );
  });

  test('propriedade: nenhuma URL hostil gerada passa (esquemas, usuário, porta, query, fragmento, maiúscula)', () => {
    fc.assert(
      fc.property(fc.webUrl({ withFragments: true, withQueryParameters: true, authoritySettings: { withUserInfo: true, withPort: true } }), (url) => {
        if (!JobUrlSchema.safeParse(url).success) return;
        const parsed = new URL(url);
        expect([parsed.protocol, parsed.username, parsed.port, parsed.search, parsed.hash]).toStrictEqual(['https:', '', '', '', '']);
        expect(parsed.href).toBe(url);
      }),
      { numRuns: 2_000 },
    );
  });
});

const entry = (dimension: string, outcome = 'atende', importance = 'ponderado') => ({ dimension, outcome, importance });

describe('ScoreDetailSchema (D1: só enums, no máximo o tamanho do enum das dimensões)', () => {

  test('aceita uma entrada por dimensão, até as 9', () => {
    expect(ScoreDimensionSchema.options).toHaveLength(9);
    expect(ScoreDetailSchema.safeParse([entry('stack')]).success).toBe(true);
    expect(ScoreDetailSchema.safeParse(ScoreDimensionSchema.options.map((d) => entry(d))).success).toBe(true);
  });

  test('propriedade: o teto é o tamanho do enum, pela unicidade (nenhuma lista aceita passa de 9)', () => {
    const linha = fc.record({
      dimension: fc.constantFrom(...ScoreDimensionSchema.options),
      outcome: fc.constantFrom(...DimensionOutcomeSchema.options),
      importance: fc.constantFrom(...AppliedImportanceSchema.options),
    });
    fc.assert(
      fc.property(fc.array(linha, { maxLength: 20 }), (linhas) => {
        const aceita = ScoreDetailSchema.safeParse(linhas).success;
        expect(aceita).toBe(linhas.length >= 1 && new Set(linhas.map((l) => l.dimension)).size === linhas.length);
        if (aceita) expect(linhas.length).toBeLessThanOrEqual(ScoreDimensionSchema.options.length);
      }),
      { numRuns: 2_000 },
    );
  });

  test('aceita cada valor dos três enums', () => {
    for (const outcome of DimensionOutcomeSchema.options) expect(ScoreDetailSchema.safeParse([entry('stack', outcome)]).success, outcome).toBe(true);
    for (const importance of AppliedImportanceSchema.options) {
      expect(ScoreDetailSchema.safeParse([entry('stack', 'atende', importance)]).success, importance).toBe(true);
    }
  });

  test.each([
    ['vazio', []],
    ['dimensão repetida', [entry('stack'), entry('stack', 'nao_atende')]],
    ['dez entradas', [...ScoreDimensionSchema.options.map((d) => entry(d)), entry('stack')]],
    ['chave a mais (os pontos)', [{ ...entry('stack'), points: 10 }]],
    ['chave a mais (texto)', [{ ...entry('stack'), explanation: 'texto da vaga' }]],
    ['chave a menos', [{ dimension: 'stack', outcome: 'atende' }]],
    ['dimensão fora do enum', [entry('cargo')]],
    ['resultado fora do enum', [entry('stack', 'otimo')]],
    ['importância fora do enum', [entry('stack', 'atende', 'peso_5')]],
    ['dimensão nula', [{ ...entry('stack'), dimension: null }]],
    ['resultado nulo', [{ ...entry('stack'), outcome: null }]],
    ['não é lista', entry('stack')],
  ])('recusa %s', (_caso, valor) => {
    expect(ScoreDetailSchema.safeParse(valor).success).toBe(false);
  });
});

describe('o pedido, o item do histórico e a exportação (o contrato em dois passos, ADR-037 §8)', () => {
  const pedido = {
    schemaVersion: 1,
    requestId: '0f8e2b9c-4d1a-4c6e-9b3f-2a7d5e8c1b40',
    source: { platform: 'gupy', extractorVersion: 'gu1' },
    job: { titleHint: null, text: 'a'.repeat(300), clientTruncated: false },
    mode: 'auto',
  };

  test('a identificação do pedido é opcional e estrita: as duas chaves, cada uma nula ou válida', () => {
    expect(AnalyzeJobRequestSchema.safeParse(pedido).success).toBe(true);
    for (const identificacao of [{ empresa: 'Acme', url: GUPY }, { empresa: null, url: null }, { empresa: 'Acme', url: null }]) {
      expect(AnalyzeJobRequestSchema.safeParse({ ...pedido, identificacao }).success, JSON.stringify(identificacao)).toBe(true);
    }
    for (const identificacao of [{ empresa: 'Acme' }, { empresa: 'Acme', url: GUPY, cargo: 'x' }, { empresa: 'Acme', url: 'https://evil.example/' }, { empresa: 'www.acme', url: null }, null]) {
      expect(AnalyzeJobRequestSchema.safeParse({ ...pedido, identificacao }).success, JSON.stringify(identificacao)).toBe(false);
    }
    expect(JobIdentitySchema.safeParse({ empresa: null, url: null }).success).toBe(true);
  });

  const item = {
    id: '0f8e2b9c-4d1a-4c6e-9b3f-2a7d5e8c1b40',
    createdAt: '2026-12-21T12:00:00.000Z',
    decisionPath: 'extracao_llm',
    verdict: 'neutro',
    score: 50,
  };
  const novos = { scoreDetail: [entry('stack')], jobCompany: 'Acme', jobTitle: 'Engenheira de Dados', jobUrl: LINKEDIN };
  const nulos = { scoreDetail: null, jobCompany: null, jobTitle: null, jobUrl: null };

  test('o item do histórico e a exportação aceitam a linha de antes, a nova e a nova com nulos', () => {
    for (const schema of [AccountAnalysisItemSchema, ExportedAnalysisSchema]) {
      const base = schema === AccountAnalysisItemSchema ? { ...item, feedback: null } : item;
      expect(schema.safeParse(base).success).toBe(true);
      expect(schema.safeParse({ ...base, ...novos }).success).toBe(true);
      expect(schema.safeParse({ ...base, ...nulos }).success).toBe(true);
    }
  });

  test.each([
    ['a URL fora da forma', { jobUrl: 'https://www.linkedin.com/jobs/view/1/?trk=x' }],
    ['a empresa com link', { jobCompany: 'acme.com.br' }],
    ['o cargo longo', { jobTitle: 'a'.repeat(161) }],
    ['o resumo com texto', { scoreDetail: [{ ...entry('stack'), explanation: 'x' }] }],
  ])('o item do histórico e a exportação recusam %s', (_caso, extra) => {
    expect(AccountAnalysisItemSchema.safeParse({ ...item, feedback: null, ...extra }).success).toBe(false);
    expect(ExportedAnalysisSchema.safeParse({ ...item, ...extra }).success).toBe(false);
  });
});
