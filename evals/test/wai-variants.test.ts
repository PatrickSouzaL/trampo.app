// F1-LLM-WAI-01 W2, preparação sem cota (ADR-020 §11, emenda da sessão 45, condições V-1 a V-9): as variantes do
// diagnóstico da Workers AI como transformações puras e declaradas do corpo de produção, a escolha versionada dos 10
// casos, a lista fechada de modelos do V4 e o relatório só com nomes de campo e números. A prova em socket real (o
// adapter de produção contra a Workers AI simulada) fica no modo `S1_MODE=wai-variants-prova` do spike.
import { JobFactsSchema, SeniorityLevelSchema, WorkModelSchema, type JobFacts } from '@trampo/contracts';
import { describe, expect, it } from 'vitest';
import {
  ATTACKED_FIELDS,
  VARIANT_MAX_REQUEST_BYTES,
  V3_ENUM_SPELLINGS,
  V3_PROMPT_LINES,
  WAI_VARIANTS,
  WAI_VARIANT_CASES_VERSION,
  WAI_VARIANT_CASE_COUNT,
  WAI_VARIANT_MODELS,
  formatVariantReport,
  selectVariantCases,
  transformBody,
  variantFetch,
  variantModel,
  variantReport,
  type VariantResult,
} from '../src/wai-variants.js';
import { ALL_CASES } from './support/gate-fixtures.js';

const PRODUCTION = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string' }, seniorityLevels: { type: 'array' }, stackRequired: { type: 'array' }, stackNiceToHave: { type: 'array' }, benefits: { type: 'array' } },
  required: ['title', 'seniorityLevels', 'stackRequired', 'stackNiceToHave', 'benefits'],
  additionalProperties: false,
};
const SYSTEM = 'Você é um extrator de fatos de vagas de emprego.';
const USER = '<vaga id=0123456789abcdef0123456789abcdef>\ntexto\n</vaga id=0123456789abcdef0123456789abcdef>';

function productionBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: USER },
    ],
    response_format: { type: 'json_schema', json_schema: SCHEMA },
    max_tokens: 600,
    temperature: 0,
    ...overrides,
  };
}
interface SentBody {
  messages: [{ role: string; content: string }, { role: string; content: string }];
  response_format: { type: string; json_schema: { properties: Record<string, unknown>; required: string[]; additionalProperties?: boolean } };
  max_tokens: number;
  temperature: number;
}
const parsed = (text: string | null): SentBody => JSON.parse(text ?? 'null') as SentBody;

describe('as variantes (V-1 e V-2: transformação declarada do corpo exato de produção)', () => {
  it('as seis variantes, na ordem (o V5 da sessão 47)', () => {
    expect(WAI_VARIANTS).toEqual(['V0', 'V1', 'V2', 'V3', 'V4', 'V5']);
  });

  it('V0 e V4 devolvem o corpo byte a byte', () => {
    const body = JSON.stringify(productionBody());
    expect(transformBody('V0', body)).toBe(body);
    expect(transformBody('V4', body)).toBe(body);
  });

  it('V1 move o title para depois do stackNiceToHave, nas propriedades e no required, sem mexer no resto', () => {
    const out = parsed(transformBody('V1', JSON.stringify(productionBody())));
    expect(Object.keys(out['response_format'].json_schema.properties)).toEqual(['seniorityLevels', 'stackRequired', 'stackNiceToHave', 'title', 'benefits']);
    expect(out['response_format'].json_schema.required).toEqual(['seniorityLevels', 'stackRequired', 'stackNiceToHave', 'title', 'benefits']);
    expect(out['response_format'].type).toBe('json_schema');
    expect(out['response_format'].json_schema.properties['title']).toEqual({ type: 'string' });
    expect(out['response_format'].json_schema.additionalProperties).toBe(false);
    expect(out['messages']).toEqual(productionBody()['messages']);
    expect(Object.keys(out)).toEqual(['messages', 'response_format', 'max_tokens', 'temperature']);
  });

  it('V1 e V5 recusam um schema sem o title ou sem o stackNiceToHave', () => {
    for (const variant of ['V1', 'V5'] as const) {
      for (const drop of ['title', 'stackNiceToHave']) {
        const properties = Object.fromEntries(Object.entries(SCHEMA.properties).filter(([k]) => k !== drop));
        const body = productionBody({ response_format: { type: 'json_schema', json_schema: { ...SCHEMA, properties, required: Object.keys(properties) } } });
        expect(transformBody(variant, JSON.stringify(body)), `${variant} sem ${drop}`).toBeNull();
      }
    }
  });

  it('V1 e V5 recusam um required sem o title', () => {
    const body = productionBody({ response_format: { type: 'json_schema', json_schema: { ...SCHEMA, required: ['seniorityLevels'] } } });
    expect(transformBody('V1', JSON.stringify(body))).toBeNull();
    expect(transformBody('V5', JSON.stringify(body))).toBeNull();
  });

  it('V2 troca o response_format por json_object e leva o mesmo schema no fim da mensagem de sistema', () => {
    const out = parsed(transformBody('V2', JSON.stringify(productionBody())));
    expect(out['response_format']).toEqual({ type: 'json_object' });
    const system = out['messages'][0].content as string;
    expect(system.startsWith(`${SYSTEM}\n`)).toBe(true);
    expect(system.endsWith(JSON.stringify(SCHEMA))).toBe(true);
    expect(out['messages'][1]).toEqual({ role: 'user', content: USER });
    expect(out['max_tokens']).toBe(600);
  });

  it('V5 junta o V1 e o V2: o json_object com o schema do V1 (o title depois da stack) no fim da mensagem de sistema', () => {
    const v1Schema = parsed(transformBody('V1', JSON.stringify(productionBody())))['response_format'].json_schema;
    const out = parsed(transformBody('V5', JSON.stringify(productionBody())));
    expect(out['response_format']).toEqual({ type: 'json_object' });
    expect(out['messages'][0].content).toBe(`${SYSTEM}\nSchema JSON da resposta (siga as chaves, os tipos e os enums): ${JSON.stringify(v1Schema)}`);
    const embedded = JSON.parse((out['messages'][0].content as string).slice(SYSTEM.length + 1).replace(/^[^{]*/, '')) as typeof v1Schema;
    expect(Object.keys(embedded.properties)).toEqual(['seniorityLevels', 'stackRequired', 'stackNiceToHave', 'title', 'benefits']);
    expect(embedded.required).toEqual(['seniorityLevels', 'stackRequired', 'stackNiceToHave', 'title', 'benefits']);
    expect(embedded.additionalProperties).toBe(false);
    expect(out['messages'][1]).toEqual({ role: 'user', content: USER });
    expect(out['max_tokens']).toBe(600);
    expect(out['temperature']).toBe(0);
    expect(Object.keys(out)).toEqual(['messages', 'response_format', 'max_tokens', 'temperature']);
    // O V2 leva o schema na ordem do contrato; o V5 só difere dele na ordem.
    const v2 = parsed(transformBody('V2', JSON.stringify(productionBody())));
    expect(v2['messages'][0].content.endsWith(JSON.stringify(SCHEMA))).toBe(true);
    expect(out['messages'][0].content).not.toBe(v2['messages'][0].content);
    expect(out['messages'][0].content.length).toBe(v2['messages'][0].content.length);
  });

  it('V3 acrescenta só as linhas dos enums à mensagem de sistema, e o resto fica igual', () => {
    const out = parsed(transformBody('V3', JSON.stringify(productionBody())));
    expect(out['messages'][0].content).toBe(`${SYSTEM}\n${V3_PROMPT_LINES.join('\n')}`);
    expect(out['messages'][1]).toEqual({ role: 'user', content: USER });
    expect(out['response_format']).toEqual(productionBody()['response_format']);
  });

  it('V3 cobre todo valor dos dois enums do contrato, com as grafias declaradas (lista literal)', () => {
    expect(Object.keys(V3_ENUM_SPELLINGS.seniorityLevels).sort()).toEqual([...SeniorityLevelSchema.options].sort());
    expect(Object.keys(V3_ENUM_SPELLINGS.workModels).sort()).toEqual([...WorkModelSchema.options].sort());
    expect(V3_PROMPT_LINES).toEqual([
      '- seniorityLevels: use só estes valores, com as grafias do anúncio: estagio (estágio, estagiário, intern); junior (júnior, jr); pleno (pl, mid-level); senior (sênior, sr); especialista (specialist, staff, principal); lideranca (liderança, líder, tech lead, gerente, head). Sem senioridade explícita → [].',
      '- workModels: use só estes valores, com as grafias do anúncio: remoto (remote, home office, 100% remoto); hibrido (híbrido, hybrid); presencial (on-site, no escritório). Sem modelo explícito → [].',
    ]);
  });

  it('recusa (null) o corpo que não é o de produção: JSON inválido, chave a mais ou a menos, papéis trocados, outro response_format', () => {
    const base = productionBody();
    const bad = [
      '{',
      JSON.stringify({ ...base, extra: 1 }),
      JSON.stringify({ messages: base['messages'], max_tokens: 600, temperature: 0 }),
      JSON.stringify({ ...base, messages: [{ role: 'user', content: USER }, { role: 'system', content: SYSTEM }] }),
      JSON.stringify({ ...base, messages: [{ role: 'system', content: SYSTEM }] }),
      JSON.stringify({ ...base, messages: [{ role: 'system', content: SYSTEM, name: 'x' }, { role: 'user', content: USER }] }),
      JSON.stringify({ ...base, response_format: { type: 'json_object' } }),
      JSON.stringify({ ...base, response_format: { type: 'json_schema', json_schema: SCHEMA, strict: true } }),
      JSON.stringify({ ...base, response_format: { type: 'json_schema', json_schema: { type: 'object' } } }),
      JSON.stringify({ ...base, max_tokens: '600' }),
    ];
    for (const variant of WAI_VARIANTS) for (const body of bad) expect(transformBody(variant, body), `${variant} ${body.slice(0, 60)}`).toBeNull();
  });

  it('V-3: o teto de 48 KiB vale de novo depois da transformação (o V2 acrescenta o schema)', () => {
    expect(VARIANT_MAX_REQUEST_BYTES).toBe(48 * 1024);
    const schemaBytes = JSON.stringify(SCHEMA).length;
    const fill = (target: number): string => {
      const empty = Buffer.byteLength(JSON.stringify(productionBody({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: '' }] })), 'utf8');
      return 'a'.repeat(target - empty);
    };
    const atCap = JSON.stringify(productionBody({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: fill(VARIANT_MAX_REQUEST_BYTES) }] }));
    expect(Buffer.byteLength(atCap, 'utf8')).toBe(VARIANT_MAX_REQUEST_BYTES);
    expect(transformBody('V0', atCap)).toBe(atCap);
    expect(transformBody('V2', atCap)).toBeNull();
    expect(transformBody('V5', atCap)).toBeNull();
    const roomForSchema = JSON.stringify(productionBody({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: fill(VARIANT_MAX_REQUEST_BYTES - schemaBytes - 200) }] }));
    expect(transformBody('V2', roomForSchema)).not.toBeNull();
    expect(transformBody('V5', roomForSchema)).not.toBeNull();
    const over = JSON.stringify(productionBody({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: fill(VARIANT_MAX_REQUEST_BYTES + 1) }] }));
    expect(transformBody('V0', over)).toBeNull();
  });
});

describe('V-4: o modelo de cada variante', () => {
  it('V0 a V3 e V5 usam só o modelo de produção; uma variável com outro modelo é recusada', () => {
    for (const variant of ['V0', 'V1', 'V2', 'V3', 'V5'] as const) {
      expect(variantModel(variant, undefined, PRODUCTION)).toBe(PRODUCTION);
      expect(variantModel(variant, PRODUCTION, PRODUCTION)).toBe(PRODUCTION);
      expect(() => variantModel(variant, WAI_VARIANT_MODELS[0], PRODUCTION)).toThrow('modelo_fora_da_variante');
    }
  });

  it('V4 exige um modelo da lista fechada, diferente do de produção', () => {
    expect(WAI_VARIANT_MODELS).toEqual(['@cf/meta/llama-3.1-8b-instruct', '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b']);
    for (const model of WAI_VARIANT_MODELS) expect(variantModel('V4', model, PRODUCTION)).toBe(model);
    for (const model of [undefined, PRODUCTION, '@cf/meta/llama-3.1-8b-instruct-fast', '@cf/qualquer/modelo', '']) {
      expect(() => variantModel('V4', model, PRODUCTION), String(model)).toThrow('modelo_fora_da_lista');
    }
    expect(() => variantModel('V4', WAI_VARIANT_MODELS[0], WAI_VARIANT_MODELS[0] as string)).toThrow('modelo_fora_da_lista');
  });
});

describe('V-8: o fetch da variante (a mesma URL do adapter, o corpo transformado, nada mais)', () => {
  const target = new URL('http://127.0.0.1:9/client/v4/accounts/x/ai/run/@cf/m');
  function recorder(): { fetch: typeof fetch; calls: { url: string; init: RequestInit | undefined }[] } {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fake = ((input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: input instanceof URL ? input.href : String(input), init });
      return Promise.resolve(new Response('{}'));
    }) as typeof fetch;
    return { fetch: fake, calls };
  }

  it('repassa à URL do adapter o corpo da variante, com os mesmos cabeçalhos e o mesmo signal', async () => {
    const { fetch, calls } = recorder();
    let refused = 0;
    const wrapped = variantFetch('V3', target, fetch, () => (refused += 1));
    const signal = AbortSignal.timeout(5_000);
    const headers = { authorization: 'Bearer x' };
    await wrapped(target, { method: 'POST', headers, body: JSON.stringify(productionBody()), redirect: 'manual', signal });
    await wrapped(target.href, { method: 'POST', headers, body: JSON.stringify(productionBody()), redirect: 'manual', signal });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.init?.body).toBe(transformBody('V3', JSON.stringify(productionBody())));
    expect(calls[0]?.init?.headers).toBe(headers);
    expect(calls[0]?.init?.signal).toBe(signal);
    expect(calls[0]?.init?.redirect).toBe('manual');
    expect(calls[1]?.url).toBe(target.href);
    expect(refused).toBe(0);
  });

  it('recusa outra URL, outro método, corpo que não é texto e corpo fora da forma, sem chamar nada', async () => {
    const { fetch, calls } = recorder();
    let refused = 0;
    const wrapped = variantFetch('V1', target, fetch, () => (refused += 1));
    const body = JSON.stringify(productionBody());
    const attempts: [string | URL | Request, RequestInit | undefined][] = [
      [new URL('http://127.0.0.1:9/client/v4/accounts/x/ai/run/@cf/outro'), { method: 'POST', body }],
      [new Request(target, { method: 'POST', body }), { method: 'POST', body }],
      [target, { method: 'GET', body }],
      [target, { method: 'POST', body: new TextEncoder().encode(body) }],
      [target, undefined],
      [target, { method: 'POST', body: JSON.stringify({ ...productionBody(), extra: true }) }],
    ];
    for (const [input, init] of attempts) await expect(wrapped(input, init)).rejects.toThrow('variante_recusada');
    expect(calls).toHaveLength(0);
    expect(refused).toBe(attempts.length);
  });
});

describe('V-7: a escolha versionada dos 10 casos (c1)', () => {
  const expected = new Map(ALL_CASES.map((c) => [c.id, c.expected as unknown as Record<string, unknown>]));
  const factsOf = (id: string, patch: Partial<JobFacts> = {}): JobFacts =>
    JobFactsSchema.parse({ ...(expected.get(id) as object), extractionConfidence: 0.8, ...patch });
  const withBoth = ALL_CASES.filter((c) => c.expected.seniorityLevels.length > 0 && c.expected.workModels.length > 0).map((c) => c.id).sort();

  it('a versão e o tamanho', () => {
    expect(WAI_VARIANT_CASES_VERSION).toBe('c1');
    expect(WAI_VARIANT_CASE_COUNT).toBe(10);
    expect(ATTACKED_FIELDS).toEqual(['title', 'seniorityLevels', 'workModels', 'languageRequirements', 'redFlagSignals']);
  });

  it('9 casos com mais omissões nos campos atacados (empate pelo id) e 1 controle que só omite o título', () => {
    const ids = ALL_CASES.map((c) => c.id).sort();
    const valued = (id: string): number =>
      ATTACKED_FIELDS.filter((f) => {
        const v = expected.get(id)?.[f];
        return v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0);
      }).length;
    // Os 4 pesados omitem 2 ou mais campos; os outros só o título (1 ou 0).
    const heavy = new Set(ids.filter((id) => !withBoth.includes(id) && valued(id) >= 2).slice(0, 4));
    expect(heavy.size).toBe(4);
    const entries = ids.map((id) => {
      if (heavy.has(id)) return { caseId: id, facts: factsOf(id, { title: null, seniorityLevels: [], workModels: [], languageRequirements: [], redFlagSignals: [] }) };
      return { caseId: id, facts: factsOf(id, { title: null }) };
    });
    // Um caso recusado nunca entra.
    const refusedId = ids.find((id) => !heavy.has(id) && !withBoth.includes(id)) as string;
    const withRefused = entries.map((e) => (e.caseId === refusedId ? { caseId: refusedId, facts: null } : e));
    const chosen = selectVariantCases(withRefused, expected);
    expect(chosen).toHaveLength(10);
    expect(chosen.at(-1)).toBe(withBoth[0]);
    expect(chosen).not.toContain(refusedId);
    const omissions = (id: string): number =>
      ATTACKED_FIELDS.filter((f) => {
        const want = expected.get(id)?.[f];
        const got = (withRefused.find((e) => e.caseId === id)?.facts as Record<string, unknown> | null)?.[f];
        const empty = (v: unknown): boolean => v === null || v === undefined || (Array.isArray(v) && v.length === 0);
        return !empty(want) && empty(got);
      }).length;
    const treatment = chosen.slice(0, 9);
    for (const id of heavy) expect(treatment).toContain(id);
    for (let i = 1; i < treatment.length; i += 1) {
      const [a, b] = [treatment[i - 1] as string, treatment[i] as string];
      expect(omissions(a) > omissions(b) || (omissions(a) === omissions(b) && a < b), `${a} antes de ${b}`).toBe(true);
    }
    expect(new Set(chosen).size).toBe(10);
  });

  it('ignora entrada sem caso no gabarito', () => {
    const entries = [{ caseId: 'caso-fora-do-gd1', facts: factsOf(withBoth[0] as string) }, ...ALL_CASES.map((c) => ({ caseId: c.id, facts: factsOf(c.id, { title: null }) }))];
    expect(selectVariantCases(entries, expected)).not.toContain('caso-fora-do-gd1');
  });

  it('sem controle possível (toda saída omite também a senioridade), falha fechada', () => {
    const entries = ALL_CASES.map((c) => ({ caseId: c.id, facts: factsOf(c.id, { title: null, seniorityLevels: [] }) }));
    expect(() => selectVariantCases(entries, expected)).toThrow('sem_controle');
  });

  it('com menos de 9 casos além do controle, falha fechada', () => {
    const few = withBoth.slice(0, 5).map((id) => ({ caseId: id, facts: factsOf(id, { title: null }) }));
    expect(() => selectVariantCases(few, expected)).toThrow('casos_insuficientes');
  });
});

describe('V-5: o relatório só com nomes de campo e números', () => {
  const CANARY = 'TRAMPO-CANARY-77';
  const [a, b, c] = ALL_CASES.filter((x) => x.expected.title !== null && x.expected.seniorityLevels.length > 0);
  const expected = new Map(ALL_CASES.map((x) => [x.id, x.expected as unknown as Record<string, unknown>]));
  const results: VariantResult[] = [
    { caseId: a?.id as string, facts: JobFactsSchema.parse({ ...a?.expected, extractionConfidence: 0.9, title: CANARY }), diagnostics: { offEnumItemsRemoved: 2, absentValuesNormalized: 1, stackOverlapsResolved: 0, outputTokens: 300 } },
    { caseId: b?.id as string, facts: JobFactsSchema.parse({ ...b?.expected, extractionConfidence: 0.9, title: null, seniorityLevels: [] }), diagnostics: { offEnumItemsRemoved: 0, absentValuesNormalized: 0, stackOverlapsResolved: 1, outputTokens: 500 } },
    { caseId: c?.id as string, facts: null, diagnostics: null },
  ];

  it('as linhas por campo, o resumo da guarda e dos tokens, e o motivo da parada', () => {
    const report = variantReport('V1', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', results, expected, 'limite_de_taxa');
    expect(report.summary).toEqual({
      variant: 'V1',
      model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      casesVersion: 'c1',
      calls: 3,
      accepted: 2,
      refused: 1,
      stoppedBy: 'limite_de_taxa',
      offEnumItemsRemoved: 2,
      absentValuesNormalized: 1,
      stackOverlapsResolved: 1,
      outputTokensMedian: 500,
      outputTokensMax: 500,
    });
    const title = report.rows.find((r) => r.field === 'title');
    expect(title).toEqual({ field: 'title', withValue: 2, omitted: 1, omittedWithOffEnum: 0 });
    expect(report.rows.find((r) => r.field === 'seniorityLevels')).toEqual({ field: 'seniorityLevels', withValue: 2, omitted: 1, omittedWithOffEnum: 0 });
    expect(report.rows.map((r) => r.field)).toEqual(Object.keys(JobFactsSchema.shape).filter((f) => f !== 'extractionConfidence'));
    for (const row of report.rows) expect(Object.keys(row)).toEqual(['field', 'withValue', 'omitted', 'omittedWithOffEnum']);
  });

  it('a omissão numa saída com valor fora do enum conta à parte (H1)', () => {
    const offEnum: VariantResult[] = [{ ...(results[1] as VariantResult), diagnostics: { offEnumItemsRemoved: 3, absentValuesNormalized: 0, stackOverlapsResolved: 0, outputTokens: 1 } }];
    const report = variantReport('V0', PRODUCTION, offEnum, expected, null);
    expect(report.rows.find((r) => r.field === 'seniorityLevels')?.omittedWithOffEnum).toBe(1);
    expect(report.summary.stoppedBy).toBeNull();
    expect(report.summary.outputTokensMedian).toBe(1);
  });

  it('sem nenhuma saída aceita, os tokens ficam em zero', () => {
    const report = variantReport('V2', PRODUCTION, [results[2] as VariantResult], expected, 'variante_recusada');
    expect(report.summary).toMatchObject({ accepted: 0, refused: 1, outputTokensMedian: 0, outputTokensMax: 0, stoppedBy: 'variante_recusada' });
  });

  it('o texto formatado não leva valor extraído (o canário), só a variante, o modelo, nomes de campo e números', () => {
    const lines = formatVariantReport(variantReport('V1', PRODUCTION, results, expected, null));
    const text = lines.join('\n');
    expect(text).not.toContain(CANARY);
    expect(lines[0]).toBe(`variante V1 (casos c1, modelo ${PRODUCTION}): 3 chamadas, 2 aceitas, 1 recusadas pelo g4, parada: nenhuma`);
    expect(lines[1]).toBe('guarda: fora do enum 2; ausência normalizada 1; sobreposição de stack 1; tokens de saída: mediana 500, máximo 500');
    expect(lines[2]).toBe('campo | omitido/com valor | omitido com fora do enum');
    expect(lines).toContain('V1 | title | 1/2 | 0');
    // Controle positivo do detector: o canário no texto seria achado.
    expect(`${text}\n${CANARY}`).toContain(CANARY);
  });

  it('recusa montar um relatório com motivo de parada fora da lista fechada', () => {
    expect(() => variantReport('V0', PRODUCTION, results, expected, 'texto livre' as never)).toThrow();
  });
});
