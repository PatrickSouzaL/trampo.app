// O funil de produção para o gate de evals (F1-EVL-01, ADR-032 D1, condições 1 a 3). As mesmas peças do composeApp, e
// só o que é do mundo fica determinístico: o relógio congelado, o random, os ids e a data fixos, o ledger que sempre
// permite e nenhum cache. A Camada 2 entra só pelos extratores dados (o replay dos cassetes, no pacote evals): sem
// extrator, o R4 cai no fallback, como em produção sem LLM. Nenhum adapter de rede é importado aqui.
import type { AnalysisReport, AnalyzeJobRequest, UserCriteria } from "@trampo/contracts";
import { JOB_TITLE_MAX_CHARS } from "@trampo/contracts/limits";
import { safeText, truncateCodePoints } from "@trampo/contracts/primitives";

import { AnalyzeJob } from "../application/analysis/analyze-job.js";
import { extractorVersionTag } from "../application/cache/cache-policy.js";
import { InMemoryProviderStateStore } from "../application/llm/circuit-breaker.js";
import { EXTRACTION_PROMPT_VERSION } from "../application/llm/extraction-prompt.js";
import { LLM_OUTPUT_GUARD_VERSION } from "../application/llm/llm-output-guard.js";
import { LlmProviderRouter } from "../application/llm/llm-provider-router.js";
import type { Clock } from "../application/ports/clock.js";
import type { JobFactsExtractor } from "../application/ports/job-facts-extractor.js";
import type { QuotaLedger } from "../application/ports/quota-ledger.js";
import type { TelemetryEvent } from "../application/ports/telemetry.js";
import {
  DeterministicPreFilter,
  FactResolver,
  JOB_TEXT_NORMALIZER_VERSION,
  JobTextNormalizer,
  LLM_INPUT_MAX_CHARS,
  PreFilterRouter,
  RELEVANT_SECTION_SELECTOR_VERSION,
  RelevantSectionSelector,
  ReportComposer,
  ScoringEngine,
} from "../domain/index.js";
import { nodeTextHasher } from "../infrastructure/crypto/node-text-hasher.js";

/** A data de parede de toda análise dos evals: o `createdAt` não entra na linha de base. */
export const EVAL_WALL_NOW = Date.parse("2026-01-01T00:00:00.000Z");
/** O id de toda análise dos evals (um UUID v4 válido e fixo). */
export const EVAL_ANALYSIS_ID = "00000000-0000-4000-8000-000000000001";

/**
 * O relógio congelado: o prazo nunca vence. A espera com sinal (o prazo da tentativa e o do ledger) só termina no
 * aborto, então a resposta do replay sempre ganha a corrida; a espera sem sinal (o jitter entre tentativas) termina
 * na hora.
 */
const FROZEN_CLOCK: Clock = {
  nowMs: () => 0,
  sleep: (_ms, signal) =>
    signal === undefined
      ? Promise.resolve()
      : new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true })),
};

/** O ledger que sempre permite e não anota nada: a cota não existe no replay. */
const PERMISSIVE_LEDGER: QuotaLedger = {
  reserve: () => Promise.resolve("permitido"),
  recordUsage: () => Promise.resolve(),
  recordRateLimit: () => Promise.resolve(),
};

/** O progresso e os alertas do stream não existem nos evals (o alerta só sai do cache, que aqui é nulo). */
const ignore = (): void => undefined;

export interface EvalAnalysis {
  readonly report: AnalysisReport;
  /** Os eventos de telemetria desta análise (o da análise traz a regra do `rt1` e o nível de injection). */
  readonly events: readonly TelemetryEvent[];
}

export interface EvalFunnel {
  /** A `extractorVersionTag` da produção (ADR-015 D2), com o prompt de produção. */
  readonly extractorVersion: string;
  /** O texto exato que a Camada 2 recebe (`sel1(n1(texto))`): a chave do cassete (ADR-032 D2). */
  payloadOf(request: AnalyzeJobRequest): string;
  analyze(request: AnalyzeJobRequest, criteria: UserCriteria): Promise<EvalAnalysis>;
}

export function createEvalFunnel(extractors: readonly JobFactsExtractor[]): EvalFunnel {
  const titleSchema = safeText(JOB_TITLE_MAX_CHARS);
  const normalizer = new JobTextNormalizer({ hasher: nodeTextHasher, truncateCodePoints });
  const selector = new RelevantSectionSelector({ truncateCodePoints });
  const preFilter = new DeterministicPreFilter();
  const resolver = new FactResolver({ isSafeTitle: (value) => titleSchema.safeParse(value).success });
  const engine = new ScoringEngine();
  // Política padrão do rt1, como na produção: aceite antecipado desligado (D-H3).
  const router = new PreFilterRouter({ resolver, engine });
  const composer = new ReportComposer();
  const extractorVersion = extractorVersionTag({
    prompt: EXTRACTION_PROMPT_VERSION,
    normalizer: JOB_TEXT_NORMALIZER_VERSION,
    selector: RELEVANT_SECTION_SELECTOR_VERSION,
    guard: LLM_OUTPUT_GUARD_VERSION,
    budgetChars: LLM_INPUT_MAX_CHARS,
  });

  return {
    extractorVersion,
    payloadOf: (request) => selector.select(normalizer.normalize(request.job.text.text)).text,
    async analyze(request, criteria) {
      const events: TelemetryEvent[] = [];
      // Um router novo por análise: o disjuntor e o resfriamento de um caso não contaminam o seguinte.
      const extraction =
        extractors.length === 0
          ? null
          : new LlmProviderRouter({
              chain: extractors.map((extractor) => extractor.provider),
              extractors,
              clock: FROZEN_CLOCK,
              random: { next: () => 0.5 },
              ledger: PERMISSIVE_LEDGER,
              states: new InMemoryProviderStateStore(),
            });
      const job = new AnalyzeJob({
        normalizer,
        selector,
        preFilter,
        router,
        resolver,
        engine,
        composer,
        cache: null,
        extraction,
        extractorVersion,
        telemetry: { record: (event) => events.push(event) },
        clock: FROZEN_CLOCK,
        now: () => EVAL_WALL_NOW,
        ids: { uuid: () => EVAL_ANALYSIS_ID },
      });
      const report = await job.run({ request, criteria, onStage: ignore, onAlert: ignore });
      return { report, events };
    },
  };
}
