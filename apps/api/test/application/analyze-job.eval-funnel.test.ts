// F1-EVL-01 (ADR-032 D1, condições 1 a 3): o funil de produção para o gate de evals. As mesmas peças do composeApp,
// com o relógio congelado, os ids e a data fixos, sem cache e com a Camada 2 só pelos extratores dados (o replay dos
// cassetes). Aqui os extratores são objetos simples: o ScriptedExtractor dorme no relógio, e o congelado não acorda.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { AnalysisReport, UserCriteria } from "@trampo/contracts";
import { describe, expect, test } from "vitest";

import { BREAKER_POLICY, extractorVersionTag } from "../../src/application/index.js";
import {
  EVAL_ANALYSIS_ID,
  EVAL_WALL_NOW,
  EXTRACTION_PROMPT_VERSION,
  JOB_TEXT_NORMALIZER_VERSION,
  LLM_INPUT_MAX_CHARS,
  LLM_OUTPUT_GUARD_VERSION,
  RELEVANT_SECTION_SELECTOR_VERSION,
  ScoringEngine,
  createEvalFunnel,
  type AttemptControl,
  type JobFactsExtractor,
  type LlmJobPayload,
  type ProviderCallOutcome,
  type TelemetryEvent,
} from "../../src/evals/index.js";
import { criteria } from "../domain/fakes/scoring-fixtures.js";
import { CLEAN_RAW, CLEAN_TEXT, INJECTION_TEXT, request } from "./fakes/analyze-job-harness.js";

const USAGE = { inputTokens: 10, outputTokens: 5 } as const;

/** Um extrator que responde pela função dada e guarda os payloads e os prazos recebidos. */
function extractor(respond: (call: number, payload: LlmJobPayload) => ProviderCallOutcome | Promise<ProviderCallOutcome>) {
  const calls: { payload: LlmJobPayload; attempt: AttemptControl }[] = [];
  const self: JobFactsExtractor & { calls: typeof calls } = {
    provider: "groq",
    model: "openai/gpt-oss-20b",
    calls,
    call: (payload, attempt) => {
      calls.push({ payload, attempt });
      return Promise.resolve(respond(calls.length, payload));
    },
  };
  return self;
}

const ok = (raw = CLEAN_RAW): ProviderCallOutcome => ({ ok: true, raw, usage: USAGE });
const NO_CRITERIA: UserCriteria = criteria();
const analysisEvents = (events: readonly TelemetryEvent[]) => events.filter((event) => event.kind === "analysis");

describe("createEvalFunnel: a Camada 2 só pelos extratores dados (ADR-032 D1)", () => {
  test("a saída aceita pelo g4 vira extracao_llm, com o provedor, a versão da produção e o evento da análise", async () => {
    const llm = extractor(() => ok());
    const funnel = createEvalFunnel([llm]);
    const { report, events } = await funnel.analyze(request({ text: CLEAN_TEXT, mode: "aprofundada" }), NO_CRITERIA);
    expect(report.decisionPath).toBe("extracao_llm");
    expect(report.meta).toMatchObject({ provider: "groq", extractorVersion: funnel.extractorVersion });
    expect(report.analysisId).toBe(EVAL_ANALYSIS_ID);
    expect(report.createdAt).toBe(new Date(EVAL_WALL_NOW).toISOString());
    expect(analysisEvents(events)).toMatchObject([{ kind: "analysis", rule: "R4", decisionPath: "extracao_llm", injectionLevel: "baixa" }]);
    expect(llm.calls).toHaveLength(1);
  });

  test("o payload é o sel1(n1(texto)) que o payloadOf devolve: a chave do cassete", async () => {
    const llm = extractor(() => ok());
    const funnel = createEvalFunnel([llm]);
    const req = request({ text: CLEAN_TEXT, mode: "aprofundada" });
    await funnel.analyze(req, NO_CRITERIA);
    expect(llm.calls.map((call) => call.payload.text)).toStrictEqual([funnel.payloadOf(req)]);
    expect(funnel.payloadOf(req)).toContain("TypeScript");
  });

  test("condição 3: a resposta passa pelo g4; a que ele recusa cai no fallback com a análise degradada", async () => {
    const llm = extractor(() => ok(JSON.stringify({ ...JSON.parse(CLEAN_RAW), chaveExtra: 1 })));
    const { report } = await createEvalFunnel([llm]).analyze(request({ text: CLEAN_TEXT, mode: "aprofundada" }), NO_CRITERIA);
    expect(report.decisionPath).toBe("fallback_deterministico");
    expect(report.warnings).toContain("analise_degradada");
    expect(report.meta.provider).toBeNull();
  });

  test("o erro permanente cai no fallback; sem extrator, o R4 também, sem chamada", async () => {
    const failing = extractor(() => ({ ok: false, failure: "erro_permanente" }));
    const first = await createEvalFunnel([failing]).analyze(request({ text: CLEAN_TEXT, mode: "aprofundada" }), NO_CRITERIA);
    expect(first.report.decisionPath).toBe("fallback_deterministico");
    const none = await createEvalFunnel([]).analyze(request({ text: CLEAN_TEXT, mode: "aprofundada" }), NO_CRITERIA);
    expect(none.report.decisionPath).toBe("fallback_deterministico");
    expect(none.report.warnings).toContain("analise_degradada");
    expect(analysisEvents(none.events)).toMatchObject([{ rule: "R4" }]);
  });

  test("o erro transitório tenta de novo depois do jitter, sem relógio real", async () => {
    const llm = extractor((call) => (call === 1 ? { ok: false, failure: "erro_transitorio" } : ok()));
    const { report } = await createEvalFunnel([llm]).analyze(request({ text: CLEAN_TEXT, mode: "aprofundada" }), NO_CRITERIA);
    expect(report.decisionPath).toBe("extracao_llm");
    expect(llm.calls).toHaveLength(2);
  });

  test("o 429 é anotado no ledger em memória (sem rede) e a análise cai no fallback", async () => {
    const llm = extractor(() => ({ ok: false, failure: "limite_de_taxa", retryAfterMs: 1_000 }));
    const { report } = await createEvalFunnel([llm]).analyze(request({ text: CLEAN_TEXT, mode: "aprofundada" }), NO_CRITERIA);
    expect(report.decisionPath).toBe("fallback_deterministico");
  });

  test("o relógio congelado: uma resposta que demora no relógio real ainda vence, e a duração é 0", async () => {
    let release: (() => void) | undefined;
    const llm = extractor(() => new Promise<ProviderCallOutcome>((resolve) => (release = () => resolve(ok()))));
    const pending = createEvalFunnel([llm]).analyze(request({ text: CLEAN_TEXT, mode: "aprofundada" }), NO_CRITERIA);
    await new Promise((resolve) => setTimeout(resolve, 40));
    release?.();
    const { report } = await pending;
    expect(report.decisionPath).toBe("extracao_llm");
    expect(report.meta.durationMs).toBe(0);
  });

  test("um router novo por análise: as falhas de um caso não abrem o disjuntor do seguinte", async () => {
    const failures = BREAKER_POLICY.consecutiveFailuresToOpen + 2;
    const llm = extractor((call) => (call <= failures ? { ok: false, failure: "erro_permanente" } : ok()));
    const funnel = createEvalFunnel([llm]);
    const reports: AnalysisReport[] = [];
    for (let index = 0; index <= failures; index += 1) {
      reports.push((await funnel.analyze(request({ text: CLEAN_TEXT, mode: "aprofundada" }), NO_CRITERIA)).report);
    }
    expect(reports.map((report) => report.decisionPath)).toStrictEqual([
      ...Array.from({ length: failures }, () => "fallback_deterministico"),
      "extracao_llm",
    ]);
  });

  test("a injection alta nunca chama a Camada 2 (R2), com o nível no evento", async () => {
    const llm = extractor(() => ok());
    const { report, events } = await createEvalFunnel([llm]).analyze(request({ text: INJECTION_TEXT, mode: "aprofundada" }), NO_CRITERIA);
    expect(llm.calls).toHaveLength(0);
    expect(report.decisionPath).toBe("fallback_deterministico");
    expect(analysisEvents(events)).toMatchObject([{ rule: "R2", injectionLevel: "alta" }]);
  });
});

describe("condição 2: as mesmas peças e a mesma versão da produção", () => {
  test("a versão do extrator é a do composeApp com o prompt de produção", () => {
    const expected = extractorVersionTag({
      prompt: EXTRACTION_PROMPT_VERSION,
      normalizer: JOB_TEXT_NORMALIZER_VERSION,
      selector: RELEVANT_SECTION_SELECTOR_VERSION,
      guard: LLM_OUTPUT_GUARD_VERSION,
      budgetChars: LLM_INPUT_MAX_CHARS,
    });
    expect(createEvalFunnel([]).extractorVersion).toBe(expected);
    expect(expected).toBe("jf-p4-s1-n1-sel1-g4-b6000");
  });

  test("o subcaminho reexporta o domínio puro (a Camada 1 do layer1-acceptance)", () => {
    expect(new ScoringEngine()).toBeInstanceOf(ScoringEngine);
  });
});

describe("condição 1: nenhum adapter de rede no subcaminho dos evals", () => {
  const dir = join(import.meta.dirname, "..", "..", "src", "evals");
  const files = readdirSync(dir).filter((name) => name.endsWith(".ts"));

  test("os arquivos do subcaminho não importam infraestrutura de rede nem chamam fetch", () => {
    expect(files.sort()).toStrictEqual(["eval-funnel.ts", "index.ts"]);
    for (const name of files) {
      const source = readFileSync(join(dir, name), "utf8");
      expect(source, name).not.toMatch(/infrastructure\/(?!crypto\/node-text-hasher)/u);
      expect(source, name).not.toMatch(/\bfetch\s*\(|node:(?:http|https|net|tls|dns)/u);
    }
  });

  test("controle positivo: o detector acha um import de adapter de rede", () => {
    expect('import { createGroqExtractor } from "../infrastructure/llm/groq-extractor.js";').toMatch(/infrastructure\/(?!crypto\/node-text-hasher)/u);
    expect("await fetch(url)").toMatch(/\bfetch\s*\(|node:(?:http|https|net|tls|dns)/u);
  });
});
