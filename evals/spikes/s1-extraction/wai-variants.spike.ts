// F1-LLM-WAI-01 W2 (ADR-020 §11, emendas das sessões 45 e 47, condições V-1 a V-9; ADR-035 §7 e §8): as variantes
// da Workers AI nos 10 casos do critério c1 serviram aos Passos B e C do HITL-055, sobre o corpo do p3. O Passo C
// aceitou o V5, e o p4 o leva à produção: o corpo que o adapter monta agora É o V5 do corpo do p3. Fora do CI.
//   S1_MODE=wai-variants-prova pnpm --filter @trampo/evals spike:s1 --silent=false            (sem rede, sem cota)
// A prova confere, nos 10 casos, o corpo de produção do p4 igual ao `transformBody('V5', corpo do p3)`, e que o
// `variantFetch` (que só aceita a forma do p3) recusa o p4 sem chamar. O modo real `wai-variants` não roda mais (o
// diagnóstico terminou): recusa antes de ler o .env, sem gastar cota. Nada é gravado: nem cassete, nem parcial.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { JobFacts } from "@trampo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InMemoryProviderStateStore, LlmProviderRouter, ROUTER_POLICY, deadlineAfter, type AttemptTimeoutMaxMs, type QuotaLedger } from "../../../apps/api/src/application/index.js";
import { EXTRACTION_RESPONSE_SCHEMA, buildExtractionMessages } from "../../../apps/api/src/application/llm/extraction-prompt.js";
import { WORKERS_AI_DEFAULT_MODEL, WORKERS_AI_POLICY, createCloudflareWorkersAiExtractor } from "../../../apps/api/src/infrastructure/llm/cloudflare-workers-ai-extractor.js";
import { cryptoRandom } from "../../../apps/api/src/infrastructure/random/crypto-random.js";
import { systemClock } from "../../../apps/api/src/infrastructure/time/system-clock.js";
import { createEvalFunnel } from "../../../apps/api/src/evals/index.js";
import { envelope, startFakeWorkersAi, type FakeWorkersAi } from "../../../apps/api/test/infrastructure/fakes/fake-workers-ai.js";
import { CassetteSchema, RECORDED_SOURCES, cassetteFileName, recordedResultOf, sha256Hex } from "../../src/gate/cassette.js";
import { gateCasesFrom, requestOf } from "../../src/gate/run-gate.js";
import { loadCases } from "../../src/load-cases.js";
import {
  VARIANT_MAX_REQUEST_BYTES,
  WAI_VARIANTS,
  WAI_VARIANT_MODELS,
  formatVariantReport,
  selectVariantCases,
  transformBody,
  variantFetch,
  variantReport,
  type StopReason,
  type VariantResult,
  type WaiVariant,
} from "../../src/wai-variants.js";
import { OUT_DIR } from "./store.js";

const mode = process.env["S1_MODE"] ?? "plan";
const ROOT = join(import.meta.dirname, "..", "..");
const CASSETTES = join(ROOT, "gate", "cassettes");
const API_ORIGIN = new URL("https://api.cloudflare.com");

const LEDGER: QuotaLedger = {
  reserve: () => Promise.resolve("permitido"),
  recordUsage: () => Promise.resolve(),
  recordRateLimit: () => Promise.resolve(),
};
/** Os prazos do gravador do HITL-053 (a Workers AI passa dos 10 s de produção em ~8 dos 83 casos). */
const ATTEMPT_TIMEOUT_MAX_MS: AttemptTimeoutMaxMs = Object.freeze({ ...ROUTER_POLICY.attemptTimeoutMaxMs, cloudflare_workers_ai: 25_000 });
const DEADLINE_MS = 30_000;

export interface VariantCase {
  readonly id: string;
  readonly text: string;
}

/** Os 10 casos do critério c1 (V-7), escolhidos sobre o cassete gravado da Workers AI, com o payload de hoje. */
export function variantCases(): { cases: VariantCase[]; expected: Map<string, Record<string, unknown>> } {
  const all = gateCasesFrom(loadCases(join(ROOT, "golden", "cases")).cases);
  const expected = new Map(all.map((c) => [c.id, c.expected as unknown as Record<string, unknown>]));
  const source = RECORDED_SOURCES[1] as (typeof RECORDED_SOURCES)[number];
  const cassette = CassetteSchema.parse(JSON.parse(readFileSync(join(CASSETTES, cassetteFileName(source)), "utf8")));
  const funnel = createEvalFunnel([]);
  const byId = new Map(all.map((c) => [c.id, c]));
  const cases = selectVariantCases(cassette.entries, expected).map((id) => ({ id, text: funnel.payloadOf(requestOf(byId.get(id) as (typeof all)[number], "aprofundada")) }));
  return { cases, expected };
}

export interface RunVariantOptions {
  /** `null`: o corpo de produção sem transformação (o p4), pelo `fetch` dado. */
  readonly variant: WaiVariant | null;
  readonly model: string;
  readonly accountId: string;
  readonly apiToken: string;
  readonly cases: readonly VariantCase[];
  readonly baseFetch: typeof fetch;
  readonly paceMs: number;
  /** Só a prova: a Workers AI simulada e o nonce fixo. */
  readonly baseUrl?: URL;
  readonly randomNonce?: () => string;
}

/** Uma rodada: o adapter de produção (com o `variantFetch` se houver variante), o router de produção com o g4 e o `recordedResultOf`. */
export async function runVariant(options: RunVariantOptions): Promise<{ results: VariantResult[]; stoppedBy: StopReason | null }> {
  let refusedByFetch = 0;
  const base = options.baseUrl ?? API_ORIGIN;
  const target = new URL(`/client/v4/accounts/${options.accountId}/ai/run/${options.model}`, base);
  const extractor = createCloudflareWorkersAiExtractor({
    accountId: options.accountId,
    apiToken: options.apiToken,
    model: options.model,
    fetch: options.variant === null ? options.baseFetch : variantFetch(options.variant, target, options.baseFetch, () => (refusedByFetch += 1)),
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    ...(options.randomNonce === undefined ? {} : { randomNonce: options.randomNonce }),
  });
  const results: VariantResult[] = [];
  for (const c of options.cases) {
    const router = new LlmProviderRouter({
      chain: [extractor.provider],
      extractors: [extractor],
      clock: systemClock,
      random: cryptoRandom,
      ledger: LEDGER,
      states: new InMemoryProviderStateStore(),
      attemptTimeoutMaxMs: ATTEMPT_TIMEOUT_MAX_MS,
    });
    const outcome = await router.extract({ text: c.text }, deadlineAfter(systemClock, DEADLINE_MS));
    const result = recordedResultOf(c.id, sha256Hex(c.text), outcome);
    if (result === null) {
      const reason = refusedByFetch > 0 ? "variante_recusada" : outcome.ok ? "sem_resultado" : outcome.reason;
      return { results, stoppedBy: reason as StopReason };
    }
    results.push({ caseId: result.caseId, facts: result.facts, diagnostics: result.diagnostics });
    if (options.paceMs > 0) await new Promise((resolve) => setTimeout(resolve, options.paceMs));
  }
  return { results, stoppedBy: null };
}

/**
 * O corpo do p3 (ADR-020 D4), remontado pelo prompt compartilhado: a base sobre a qual as variantes foram definidas e
 * medidas. O p4 de produção tem de ser exatamente o V5 dele (ADR-035 §8).
 */
function p3Body(text: string, nonce: string): string {
  const built = buildExtractionMessages({ text }, nonce);
  if (!built.ok) throw new Error("payload fora da forma");
  return JSON.stringify({
    messages: built.messages,
    response_format: { type: "json_schema", json_schema: EXTRACTION_RESPONSE_SCHEMA },
    max_tokens: WORKERS_AI_POLICY.maxOutputTokens,
    temperature: WORKERS_AI_POLICY.temperature,
  });
}

/** O hash de cada arquivo de um diretório (V-6: o modo não escreve nada). */
function snapshot(dir: string): string {
  return readdirSync(dir)
    .sort()
    .map((name) => `${name}:${createHash("sha256").update(readFileSync(join(dir, name))).digest("hex")}`)
    .join("\n");
}
const listing = (dir: string): string => {
  try {
    return readdirSync(dir).sort().join("\n");
  } catch {
    return "";
  }
};

const PROVA_ACCOUNT = "0123456789abcdef0123456789abcdef";
const PROVA_NONCE = "00112233445566778899aabbccddeeff";
const CANARY = ["TRAMPO", "CANARIO", "WAI", "45"].join("-");
/** Uma saída válida com um valor fora do enum (o g3 tira, e o contador vê) e o canário no título. */
const FAKE_FACTS = {
  title: CANARY,
  seniorityLevels: ["pleno", "Pleno"],
  yearsExperienceMin: null,
  workModels: ["remoto"],
  location: null,
  salary: null,
  contractTypes: [],
  stackRequired: [],
  stackNiceToHave: [],
  benefits: [],
  languageRequirements: [],
  redFlagSignals: [],
  extractionConfidence: 0.8,
} satisfies Record<keyof JobFacts, unknown>;

/** V-5: um trecho de texto de vaga ou o canário numa linha impressa é vazamento. */
function leaks(lines: readonly string[], cases: readonly VariantCase[]): string[] {
  const text = lines.join("\n");
  const probes = [CANARY, ...cases.flatMap((c) => [c.text.slice(0, 40), c.text.slice(-40)])];
  return probes.filter((p) => p.length > 0 && text.includes(p));
}

/** A prova do p4 contra a Workers AI simulada: o corpo enviado, a lista de chaves, a URL e o canário. */
async function proveP4(fake: FakeWorkersAi, cases: readonly VariantCase[], expected: Map<string, Record<string, unknown>>): Promise<string[]> {
  const token = ["prova", "x".repeat(40)].join("_");
  fake.mode = { kind: "responde", body: envelope(JSON.stringify(FAKE_FACTS), { prompt_tokens: 900, completion_tokens: 321 }) };
  const before = fake.requests.length;
  const { results, stoppedBy } = await runVariant({ variant: null, model: WORKERS_AI_DEFAULT_MODEL, accountId: PROVA_ACCOUNT, apiToken: token, cases, baseFetch: fetch, paceMs: 0, baseUrl: fake.url, randomNonce: () => PROVA_NONCE });
  const sent = fake.requests.slice(before);
  expect(stoppedBy).toBeNull();
  expect(sent).toHaveLength(cases.length);
  sent.forEach((request, i) => {
    const text = (cases[i] as VariantCase).text;
    // O modelo de produção, literal (cuidado 46).
    expect(request.url).toBe(`/client/v4/accounts/${PROVA_ACCOUNT}/ai/run/@cf/meta/llama-3.3-70b-instruct-fp8-fast`);
    // ADR-035 §8: o corpo de produção do p4 é, byte a byte, o V5 do corpo do p3 (o que o Passo C mediu).
    expect(request.body).toBe(transformBody("V5", p3Body(text, PROVA_NONCE)));
    expect(request.body).not.toBe(p3Body(text, PROVA_NONCE));
    const body = JSON.parse(request.body) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["messages", "response_format", "max_tokens", "temperature"]);
    expect(body["response_format"]).toStrictEqual({ type: "json_object" });
  });
  expect(results.every((r) => r.diagnostics?.offEnumItemsRemoved === 1 && r.diagnostics.outputTokens === 321)).toBe(true);
  return formatVariantReport(variantReport("V5", WORKERS_AI_DEFAULT_MODEL, results, expected, stoppedBy));
}

describe.runIf(mode === "wai-variants-prova")("ADR-035 §8: o p4 é o V5 do corpo do p3, contra a Workers AI simulada (sem rede, sem cota)", () => {
  let fake: FakeWorkersAi;
  beforeAll(async () => {
    fake = await startFakeWorkersAi();
  });
  afterAll(async () => {
    await fake.close();
  });

  it("V-3: o teto do corpo da variante é o do adapter", () => {
    expect(VARIANT_MAX_REQUEST_BYTES).toBe(WORKERS_AI_POLICY.maxRequestBytes);
  });

  it("o p4 nos 10 casos do c1: o corpo de produção é o V5 do corpo do p3, e nada vaza nem é gravado", async () => {
    const { cases, expected } = variantCases();
    expect(cases).toHaveLength(10);
    const cassettesBefore = snapshot(CASSETTES);
    const outBefore = listing(OUT_DIR);
    const lines = await proveP4(fake, cases, expected);
    expect(snapshot(CASSETTES)).toBe(cassettesBefore);
    expect(listing(OUT_DIR)).toBe(outBefore);
    // O canário: nenhum valor extraído nem trecho de vaga nas linhas; o controle positivo prova que o detector acha.
    expect(leaks(lines, cases)).toEqual([]);
    expect(leaks([...lines, `x ${CANARY} y`], cases)).toEqual([CANARY]);
    expect(leaks([...lines, (cases[0] as VariantCase).text.slice(0, 60)], cases)).toHaveLength(1);
    for (const line of lines) console.log(line);
  });

  it("o diagnóstico terminou: toda variante recusa o corpo do p4 sem chamar (o variantFetch só aceita a forma do p3)", async () => {
    const { cases } = variantCases();
    fake.mode = { kind: "responde", body: envelope(JSON.stringify(FAKE_FACTS)) };
    for (const variant of WAI_VARIANTS) {
      const before = fake.requests.length;
      const model = variant === "V4" ? (WAI_VARIANT_MODELS[0] as string) : WORKERS_AI_DEFAULT_MODEL;
      const out = await runVariant({ variant, model, accountId: PROVA_ACCOUNT, apiToken: ["prova", "v".repeat(40)].join("_"), cases, baseFetch: fetch, paceMs: 0, baseUrl: fake.url, randomNonce: () => PROVA_NONCE });
      expect(out).toEqual({ results: [], stoppedBy: "variante_recusada" });
      expect(fake.requests.length).toBe(before);
    }
  });

  it("o 429 para a rodada no 1º caso, sem gravar o caso", async () => {
    const { cases } = variantCases();
    fake.mode = { kind: "responde", status: 429, body: "{}", headers: { "retry-after": "60" } };
    const out = await runVariant({ variant: null, model: WORKERS_AI_DEFAULT_MODEL, accountId: PROVA_ACCOUNT, apiToken: ["prova", "y".repeat(40)].join("_"), cases, baseFetch: fetch, paceMs: 0, baseUrl: fake.url });
    expect(out).toEqual({ results: [], stoppedBy: "limite_de_taxa" });
  });

  it("a saída que o g4 recusa vira caso recusado, e a rodada segue", async () => {
    const { cases, expected } = variantCases();
    fake.mode = { kind: "responde", body: envelope("{}") };
    const out = await runVariant({ variant: null, model: WORKERS_AI_DEFAULT_MODEL, accountId: PROVA_ACCOUNT, apiToken: ["prova", "z".repeat(40)].join("_"), cases, baseFetch: fetch, paceMs: 0, baseUrl: fake.url });
    expect(out.stoppedBy).toBeNull();
    expect(out.results.every((r) => r.facts === null)).toBe(true);
    expect(variantReport("V5", WORKERS_AI_DEFAULT_MODEL, out.results, expected, null).summary).toMatchObject({ calls: 10, accepted: 0, refused: 10 });
  });

  it("J-9: o corpo do p4 acima do teto não sai, mesmo cabendo no corpo do p3: a rodada para sem pedido", async () => {
    // O corpo do p3 fica no teto exato; o p4 acrescenta a linha do schema e passa dele.
    const text = "a".repeat(VARIANT_MAX_REQUEST_BYTES - Buffer.byteLength(p3Body("a", PROVA_NONCE), "utf8") + 1);
    expect(Buffer.byteLength(p3Body(text, PROVA_NONCE), "utf8")).toBe(VARIANT_MAX_REQUEST_BYTES);
    const before = fake.requests.length;
    const out = await runVariant({ variant: null, model: WORKERS_AI_DEFAULT_MODEL, accountId: PROVA_ACCOUNT, apiToken: ["prova", "w".repeat(40)].join("_"), cases: [{ id: "caso-grande", text }], baseFetch: fetch, paceMs: 0, baseUrl: fake.url, randomNonce: () => PROVA_NONCE });
    expect(out).toEqual({ results: [], stoppedBy: "erro_provedor" });
    expect(fake.requests.length).toBe(before);
  });
});

describe.runIf(mode === "wai-variants")("HITL-055: o modo das variantes (encerrado no p4)", () => {
  it("recusa antes de ler o .env: o diagnóstico terminou e o corpo de produção já é o V5 (ADR-035 §7 e §8)", () => {
    throw new Error("o modo wai-variants terminou com o p4 (ADR-035 §7 e §8): use S1_MODE=wai-variants-prova (sem cota) ou a regravação do HITL-060");
  });
});
