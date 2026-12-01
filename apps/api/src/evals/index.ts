// O subcaminho dos evals (ADR-032 D1 e D5): tudo o que o pacote evals (src e test) usa da API. O domínio puro, para a
// Camada 1 do layer1-acceptance, e o funil de produção com a Camada 2 pelo replay dos cassetes. Nenhum adapter de rede.
export * from "../domain/index.js";
export { EVAL_ANALYSIS_ID, EVAL_WALL_NOW, createEvalFunnel, type EvalAnalysis, type EvalFunnel } from "./eval-funnel.js";
export { ANALYZE_JOB_VERSION } from "../application/analysis/analyze-job.js";
export { EXTRACTION_PROMPT_VERSION } from "../application/llm/extraction-prompt.js";
export { LLM_OUTPUT_GUARD_VERSION } from "../application/llm/llm-output-guard.js";
export type { AttemptControl, JobFactsExtractor, LlmJobPayload, ProviderCallOutcome } from "../application/ports/job-facts-extractor.js";
export type { TelemetryEvent } from "../application/ports/telemetry.js";
