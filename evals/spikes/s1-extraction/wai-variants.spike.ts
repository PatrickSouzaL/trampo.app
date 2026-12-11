// F1-LLM-WAI-01 W2, Passos B e C do HITL-055 (ADR-020 §11, emendas das sessões 45 e 47, condições V-1 a V-9): as
// variantes da Workers AI nos 10 casos do critério c1, uma variante por rodada, com o adapter e o router de produção
// (o V5, o V1 com o V2, é o Passo C). Fora do CI.
//   S1_MODE=wai-variants-prova pnpm --filter @trampo/evals spike:s1 --silent=false            (sem rede, sem cota)
//   S1_MODE=wai-variants S1_VARIANT=V1 S1_HITL=HITL-055 pnpm --filter @trampo/evals spike:s1 --silent=false (GASTA COTA)
// O adapter de produção monta o corpo (buildExtractionMessages e o schema); o `variantFetch` só troca o corpo pelo da
// variante e recusa qualquer outra URL. Nada é gravado: nem cassete, nem parcial. A saída é só a tabela por campo e a
// linha da guarda e dos tokens (nomes de campo e números). O modo real roda a prova da própria variante antes de gastar.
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
  variantModel,
  variantReport,
  type StopReason,
  type VariantResult,
  type WaiVariant,
} from "../../src/wai-variants.js";
import { readSpikeEnv, requireVar } from "./env.js";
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
  readonly variant: WaiVariant;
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

/** Uma rodada: o adapter de produção com o `variantFetch`, o router de produção com o g4 e o resultado pelo `recordedResultOf`. */
export async function runVariant(options: RunVariantOptions): Promise<{ results: VariantResult[]; stoppedBy: StopReason | null }> {
  let refusedByFetch = 0;
  const base = options.baseUrl ?? API_ORIGIN;
  const target = new URL(`/client/v4/accounts/${options.accountId}/ai/run/${options.model}`, base);
  const extractor = createCloudflareWorkersAiExtractor({
    accountId: options.accountId,
    apiToken: options.apiToken,
    model: options.model,
    fetch: variantFetch(options.variant, target, options.baseFetch, () => (refusedByFetch += 1)),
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

/** O corpo que o adapter de produção monta (ADR-020 D4), para conferir que a variante partiu dele. */
function productionBody(text: string, nonce: string): string {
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

/** A prova de uma variante contra a Workers AI simulada: o corpo enviado, a lista de chaves, a URL e o canário. */
async function proveVariant(fake: FakeWorkersAi, variant: WaiVariant, cases: readonly VariantCase[], expected: Map<string, Record<string, unknown>>): Promise<string[]> {
  const model = variant === "V4" ? (WAI_VARIANT_MODELS[0] as string) : WORKERS_AI_DEFAULT_MODEL;
  const token = ["prova", "x".repeat(40)].join("_");
  fake.mode = { kind: "responde", body: envelope(JSON.stringify(FAKE_FACTS), { prompt_tokens: 900, completion_tokens: 321 }) };
  const before = fake.requests.length;
  const { results, stoppedBy } = await runVariant({ variant, model, accountId: PROVA_ACCOUNT, apiToken: token, cases, baseFetch: fetch, paceMs: 0, baseUrl: fake.url, randomNonce: () => PROVA_NONCE });
  const sent = fake.requests.slice(before);
  expect(stoppedBy).toBeNull();
  expect(sent).toHaveLength(cases.length);
  // O modelo de cada variante, literal (cuidado 46): o V4 troca de modelo; V0 a V3 ficam no de produção.
  const expectedModel = variant === "V4" ? "@cf/meta/llama-3.1-8b-instruct" : "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
  sent.forEach((request, i) => {
    expect(request.url).toBe(`/client/v4/accounts/${PROVA_ACCOUNT}/ai/run/${expectedModel}`);
    expect(request.body).toBe(transformBody(variant, productionBody((cases[i] as VariantCase).text, PROVA_NONCE)));
    const body = JSON.parse(request.body) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["messages", "response_format", "max_tokens", "temperature"]);
    expect((body["response_format"] as { type: string }).type).toBe(variant === "V2" || variant === "V5" ? "json_object" : "json_schema");
  });
  if (variant === "V0" || variant === "V4") expect(sent[0]?.body).toBe(productionBody((cases[0] as VariantCase).text, PROVA_NONCE));
  else expect(sent[0]?.body).not.toBe(productionBody((cases[0] as VariantCase).text, PROVA_NONCE));
  expect(results.every((r) => r.diagnostics?.offEnumItemsRemoved === 1 && r.diagnostics.outputTokens === 321)).toBe(true);
  return formatVariantReport(variantReport(variant, model, results, expected, stoppedBy));
}

describe.runIf(mode === "wai-variants-prova")("F1-LLM-WAI-01 W2: o modo wai-variants contra a Workers AI simulada (sem rede, sem cota)", () => {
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

  it("V-1, V-2, V-5, V-6 e V-8: cada variante manda o corpo de produção transformado, e nada vaza nem é gravado", async () => {
    const { cases, expected } = variantCases();
    expect(cases).toHaveLength(10);
    const cassettesBefore = snapshot(CASSETTES);
    const outBefore = listing(OUT_DIR);
    const lines: string[] = [];
    for (const variant of WAI_VARIANTS) lines.push(...(await proveVariant(fake, variant, cases, expected)));
    expect(snapshot(CASSETTES)).toBe(cassettesBefore);
    expect(listing(OUT_DIR)).toBe(outBefore);
    // O canário: nenhum valor extraído nem trecho de vaga nas linhas; o controle positivo prova que o detector acha.
    expect(leaks(lines, cases)).toEqual([]);
    expect(leaks([...lines, `x ${CANARY} y`], cases)).toEqual([CANARY]);
    expect(leaks([...lines, (cases[0] as VariantCase).text.slice(0, 60)], cases)).toHaveLength(1);
    for (const line of lines) console.log(line);
  });

  it("o 429 para a rodada no 1º caso, sem gravar o caso", async () => {
    const { cases } = variantCases();
    fake.mode = { kind: "responde", status: 429, body: "{}", headers: { "retry-after": "60" } };
    const out = await runVariant({ variant: "V1", model: WORKERS_AI_DEFAULT_MODEL, accountId: PROVA_ACCOUNT, apiToken: ["prova", "y".repeat(40)].join("_"), cases, baseFetch: fetch, paceMs: 0, baseUrl: fake.url });
    expect(out).toEqual({ results: [], stoppedBy: "limite_de_taxa" });
  });

  it("a saída que o g4 recusa vira caso recusado, e a rodada segue", async () => {
    const { cases, expected } = variantCases();
    fake.mode = { kind: "responde", body: envelope("{}") };
    const out = await runVariant({ variant: "V3", model: WORKERS_AI_DEFAULT_MODEL, accountId: PROVA_ACCOUNT, apiToken: ["prova", "z".repeat(40)].join("_"), cases, baseFetch: fetch, paceMs: 0, baseUrl: fake.url });
    expect(out.stoppedBy).toBeNull();
    expect(out.results.every((r) => r.facts === null)).toBe(true);
    expect(variantReport("V3", WORKERS_AI_DEFAULT_MODEL, out.results, expected, null).summary).toMatchObject({ calls: 10, accepted: 0, refused: 10 });
  });

  it("V-3: o corpo da variante acima do teto não sai: a rodada para em variante_recusada sem pedido", async () => {
    // O corpo de produção fica 10 bytes abaixo do teto; o V2 acrescenta o schema e passa dele.
    const text = "a".repeat(VARIANT_MAX_REQUEST_BYTES - Buffer.byteLength(productionBody("a", PROVA_NONCE), "utf8") - 9);
    expect(Buffer.byteLength(productionBody(text, PROVA_NONCE), "utf8")).toBeLessThanOrEqual(VARIANT_MAX_REQUEST_BYTES);
    const before = fake.requests.length;
    const out = await runVariant({ variant: "V2", model: WORKERS_AI_DEFAULT_MODEL, accountId: PROVA_ACCOUNT, apiToken: ["prova", "w".repeat(40)].join("_"), cases: [{ id: "caso-grande", text }], baseFetch: fetch, paceMs: 0, baseUrl: fake.url, randomNonce: () => PROVA_NONCE });
    expect(out).toEqual({ results: [], stoppedBy: "variante_recusada" });
    expect(fake.requests.length).toBe(before);
  });
});

describe.runIf(mode === "wai-variants")("HITL-055 Passo B: uma variante nos 10 casos do c1 (GASTA COTA)", () => {
  it("a prova da variante na Workers AI simulada e depois a rodada real, só com a tabela", async () => {
    const variant = WAI_VARIANTS.find((v) => v === process.env["S1_VARIANT"]);
    if (variant === undefined) throw new Error(`S1_VARIANT tem de ser um de ${WAI_VARIANTS.join(", ")}`);
    if (process.env["S1_HITL"] !== "HITL-055") throw new Error("S1_HITL=HITL-055 (o Passo B do runbook wai-diagnostico)");
    const env = readSpikeEnv();
    const model = variantModel(variant, env.get("CLOUDFLARE_WORKERS_AI_MODEL"), WORKERS_AI_DEFAULT_MODEL);
    const { cases, expected } = variantCases();

    // V-9: a prova da própria variante antes de gastar (sem rede): falhou, nada sai.
    const fake = await startFakeWorkersAi();
    try {
      await proveVariant(fake, variant, cases, expected);
    } finally {
      await fake.close();
    }
    console.log(`prova da variante ${variant}: ok (o corpo de produção transformado, a URL do adapter, nada impresso além de números)`);

    const cassettesBefore = snapshot(CASSETTES);
    const { results, stoppedBy } = await runVariant({
      variant,
      model,
      accountId: requireVar(env, "CLOUDFLARE_ACCOUNT_ID"),
      apiToken: requireVar(env, "CLOUDFLARE_API_TOKEN"),
      cases,
      baseFetch: fetch,
      paceMs: 1_000,
    });
    expect(snapshot(CASSETTES)).toBe(cassettesBefore);
    for (const line of formatVariantReport(variantReport(variant, model, results, expected, stoppedBy))) console.log(line);
  });
});
