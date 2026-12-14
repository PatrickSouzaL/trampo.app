// HITL-053 (ADR-032 D6): grava o cassete do gate de evals para um provedor, com o adapter de produção, o router de
// produção com o g4 e o payload exato do funil dos evals (`sel1(n1(texto))`). GASTA COTA: só pelo runbook gate-evals.
//   S1_MODE=cassette S1_PROVIDERS=groq S1_HITL=HITL-053 pnpm --filter @trampo/evals spike:s1 --silent=false
// Retomável: o progresso fica em out/cassette.<fonte>.parcial.json (ignorado pelo git); uma falha que não é a recusa
// do g4 (prazo, 429, erro do provedor) para a rodada sem gravar nada no caso, e a próxima rodada continua dali.
// O cassete só sai em evals/gate/cassettes/ com os 83 casos. Nada de texto de vaga, saída bruta ou chave no terminal.
// Versão 2 do cassete (F1-LLM-WAI-01 W1, ADR-020 §11): cada saída aceita leva os três contadores da guarda e os tokens
// de saída (só inteiros, pelo recordedResultOf); um parcial de outra versão do cassete recomeça do zero.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { InMemoryProviderStateStore, LlmProviderRouter, ROUTER_POLICY, deadlineAfter, type AttemptTimeoutMaxMs, type JobFactsExtractor, type QuotaLedger } from "../../../apps/api/src/application/index.js";
import { WORKERS_AI_DEFAULT_MODEL, createCloudflareWorkersAiExtractor } from "../../../apps/api/src/infrastructure/llm/cloudflare-workers-ai-extractor.js";
import { createGroqExtractor } from "../../../apps/api/src/infrastructure/llm/groq-extractor.js";
import { cryptoRandom } from "../../../apps/api/src/infrastructure/random/crypto-random.js";
import { systemClock } from "../../../apps/api/src/infrastructure/time/system-clock.js";
import {
  EXTRACTION_PROMPT_VERSION,
  JOB_TEXT_NORMALIZER_VERSION,
  LLM_OUTPUT_GUARD_VERSION,
  RELEVANT_SECTION_SELECTOR_VERSION,
  createEvalFunnel,
} from "../../../apps/api/src/evals/index.js";
import {
  CASSETTE_SCHEMA_VERSION,
  RECORDED_SOURCES,
  RECORDING_HITL,
  buildCassette,
  cassetteFileName,
  recordedResultOf,
  sha256Hex,
  sourceName,
  type CassetteVersions,
  type RecordedResult,
} from "../../src/gate/cassette.js";
import { gateCasesFrom, requestOf } from "../../src/gate/run-gate.js";
import { loadCases } from "../../src/load-cases.js";
import { readSpikeEnv, requireVar } from "./env.js";
import { OUT_DIR } from "./store.js";

const mode = process.env["S1_MODE"] ?? "plan";
const providerKey = process.env["S1_PROVIDERS"] ?? "";
const hitl = process.env["S1_HITL"] ?? RECORDING_HITL;
/**
 * Intervalo entre chamadas. No Groq gratuito quem limita é o teto de 8.000 tokens por minuto, não as 30 chamadas: com
 * perto de 2.300 tokens por chamada cabem 3 por minuto, e os 2,5 s de antes pararam no 5º caso por `limite_de_taxa`
 * (sessão 49, HITL-060). 20 s ficam abaixo do teto com folga (83 casos em perto de 30 min).
 */
const paceMs = Number(process.env["S1_CASSETTE_PACE_MS"] ?? (providerKey === "groq" ? "20000" : "1000"));

const ROOT = join(import.meta.dirname, "..", "..");
const VERSIONS: CassetteVersions = {
  normalizer: JOB_TEXT_NORMALIZER_VERSION,
  selector: RELEVANT_SECTION_SELECTOR_VERSION,
  prompt: EXTRACTION_PROMPT_VERSION,
  guard: LLM_OUTPUT_GUARD_VERSION,
};

/** O ledger da gravação: a cota é a do provedor (o 429 para a rodada), não a do serviço. */
const LEDGER: QuotaLedger = {
  reserve: () => Promise.resolve("permitido"),
  recordUsage: () => Promise.resolve(),
  recordRateLimit: () => Promise.resolve(),
};

/**
 * Prazos exclusivos do gravador do HITL-053 (preservam intactos os prazos de produção de 3 s / 10 s / 12 s em `apps/api`).
 * Na Workers AI o p95 medido no S-1 (HITL-029) é 11,3 s e ~8 dos 83 casos passam naturalmente dos 10 s; Groq segue em 3 s.
 */
const RECORDING_ATTEMPT_TIMEOUT_MAX_MS: AttemptTimeoutMaxMs = Object.freeze({
  ...ROUTER_POLICY.attemptTimeoutMaxMs,
  cloudflare_workers_ai: 25_000,
});
const RECORDING_DEADLINE_MS = 30_000;

interface CallTokens {
  readonly caseId: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/** Soma, média, p95 (o mais próximo acima) e máximo, só inteiros: nada do texto nem da saída. */
function tokenSummary(values: readonly number[]): string {
  if (values.length === 0) return "sem chamadas";
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
  return `soma ${sum}, média ${Math.round(sum / sorted.length)}, p95 ${p95}, máximo ${sorted[sorted.length - 1]}`;
}

function productionExtractor(): JobFactsExtractor {
  const env = readSpikeEnv();
  if (providerKey === "groq") return createGroqExtractor({ apiKey: requireVar(env, "GROQ_API_KEY") });
  if (providerKey === "cloudflare_workers_ai") {
    return createCloudflareWorkersAiExtractor({
      accountId: requireVar(env, "CLOUDFLARE_ACCOUNT_ID"),
      apiToken: requireVar(env, "CLOUDFLARE_API_TOKEN"),
      model: env.get("CLOUDFLARE_WORKERS_AI_MODEL") ?? WORKERS_AI_DEFAULT_MODEL,
    });
  }
  throw new Error("S1_PROVIDERS tem de ser groq ou cloudflare_workers_ai (um por rodada)");
}

describe.runIf(mode === "cassette")("HITL-053: grava o cassete do gate de evals (gasta cota)", () => {
  it("grava os 83 casos pelo router de produção, retomável", async () => {
    const extractor = productionExtractor();
    const source = RECORDED_SOURCES.find((s) => s.provider === extractor.provider && s.model === extractor.model);
    // O modelo de produção mudou: o RECORDED_SOURCES e o ADR-032 mudam antes (o modelo é parte da chave).
    expect(source, `o modelo ${extractor.model} não está no RECORDED_SOURCES`).toBeDefined();
    if (source === undefined) return;
    const name = sourceName(source);
    const partialPath = join(OUT_DIR, `cassette.${name}.parcial.json`);
    mkdirSync(OUT_DIR, { recursive: true });
    const saved = existsSync(partialPath)
      ? (JSON.parse(readFileSync(partialPath, "utf8")) as { cassetteSchemaVersion?: number; versions: CassetteVersions; results: RecordedResult[] })
      : null;
    const resumed = saved !== null && saved.cassetteSchemaVersion === CASSETTE_SCHEMA_VERSION && JSON.stringify(saved.versions) === JSON.stringify(VERSIONS);
    const results: RecordedResult[] = resumed ? saved.results : [];
    // Os tokens de entrada e de saída de cada chamada aceita (só inteiros, fora do cassete): a medida do rpd da Workers
    // AI no aceite de um prompt novo (ADR-035 D4), sem ler o painel do provedor.
    const usagePath = join(OUT_DIR, `cassette.${name}.tokens.json`);
    const usage: CallTokens[] = resumed && existsSync(usagePath) ? (JSON.parse(readFileSync(usagePath, "utf8")) as CallTokens[]) : [];

    const cases = gateCasesFrom(loadCases(join(ROOT, "golden", "cases")).cases);
    const funnel = createEvalFunnel([]);
    const done = new Set(results.map((r) => r.caseId));
    let stopped: string | null = null;
    for (const c of cases) {
      if (done.has(c.id)) continue;
      const text = funnel.payloadOf(requestOf(c, "aprofundada"));
      const router = new LlmProviderRouter({
        chain: [extractor.provider],
        extractors: [extractor],
        clock: systemClock,
        random: cryptoRandom,
        ledger: LEDGER,
        states: new InMemoryProviderStateStore(),
        attemptTimeoutMaxMs: RECORDING_ATTEMPT_TIMEOUT_MAX_MS,
      });
      const outcome = await router.extract({ text }, deadlineAfter(systemClock, RECORDING_DEADLINE_MS));
      const result = recordedResultOf(c.id, sha256Hex(text), outcome);
      if (result === null) {
        stopped = outcome.ok ? "sem_resultado" : outcome.reason;
        break;
      }
      results.push(result);
      if (outcome.ok) {
        usage.push({ caseId: c.id, inputTokens: outcome.usage.inputTokens, outputTokens: outcome.usage.outputTokens });
        writeFileSync(usagePath, JSON.stringify(usage), "utf8");
      }
      writeFileSync(partialPath, JSON.stringify({ cassetteSchemaVersion: CASSETTE_SCHEMA_VERSION, versions: VERSIONS, results }), "utf8");
      await new Promise((resolve) => setTimeout(resolve, paceMs));
    }
    const refused = results.filter((r) => r.facts === null).length;
    console.log(`cassete ${name}: ${results.length} de ${cases.length} casos (recusados pelo g4: ${refused})${stopped === null ? "" : `; parou por ${stopped}: rode de novo depois`}`);
    console.log(`tokens ${name}: ${usage.length} chamadas aceitas; entrada ${tokenSummary(usage.map((u) => u.inputTokens))}; saída ${tokenSummary(usage.map((u) => u.outputTokens))}`);
    if (results.length < cases.length) return;
    const cassette = buildCassette({ ...source, versions: VERSIONS, recordedBy: hitl, recordedOn: new Date().toISOString().slice(0, 10) }, results);
    const file = join(ROOT, "gate", "cassettes", cassetteFileName(source));
    writeFileSync(file, `${JSON.stringify(cassette, null, 2)}\n`, "utf8");
    console.log(`gravado: evals/gate/cassettes/${cassetteFileName(source)}`);
  });
});
