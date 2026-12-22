// Sessão 44 (emenda ao ADR-010 D6; F1-OBS-03): o teto de séries da linha `telemetria_resumo` cobre o catálogo inteiro.
// Cada contador do METRIC_CATALOG tem aqui os valores possíveis de cada rótulo, em listas literais (cuidado 46),
// conferidas contra os schemas dos eventos; a soma dos produtos é o número máximo de séries que o resumo pode ter. Um
// rótulo ou um valor de enum novo muda a soma: o teste falha se ela passar do teto, e o número fica preso aqui.
import { AnalysisFeedbackRequestSchema, AnalysisWarningSchema, DecisionPathSchema, LlmProviderIdSchema, PlatformSchema } from "@trampo/contracts";
import { describe, expect, test } from "vitest";

import {
  ACCOUNT_OPERATIONS,
  ACCOUNT_RESULTS,
  ANALYSIS_LOG_OUTCOMES,
  AUTH_RESULTS,
  AnalysisCacheStatusSchema,
  AnalysisEventSchema,
  FEEDBACK_PROMPT_VERSIONS,
  LlmExtractionEventSchema,
  METRIC_CATALOG,
  RATE_LIMITED_LIMITS,
  CRITERIA_REWRAP_OUTCOMES,
} from "../src/application/index.js";
import { SUMMARY_MAX_SERIES } from "../src/presentation/logging/log-policy.js";

const PLATFORM = ["linkedin", "gupy", "solides", "generico", "texto_colado"];
const PROVIDER = ["groq", "cloudflare_workers_ai", "google_ai_studio", "ollama"];
const LLM_OUTCOME = ["ok", "timeout", "limite_de_taxa", "saida_invalida", "erro_provedor", "circuito_aberto", "cota_esgotada"];
const REJECTION = ["resposta_grande_demais", "json_invalido", "poluicao_de_prototipo", "schema_invalido"];
const MODE = ["auto", "aprofundada"];
const RULE = ["R1", "R2", "R3", "R4"];
const DECISION_PATH = ["triagem_deterministica", "cache_jobfacts", "extracao_llm", "fallback_deterministico"];
const CACHE = ["nao_consultado", "hit", "ausente", "corrompido", "obsoleto", "indisponivel"];
const LEVEL = ["baixa", "media", "alta"];
const WARNING = ["possivel_prompt_injection", "informacao_contraditoria", "baixa_confianca_extracao", "texto_truncado", "analise_degradada", "decisao_sem_ia"];
const AUTH_RESULT = ["ok", "recusado", "indisponivel", "limitado"];
const AGREEMENT = ["concordo", "discordo"];
const REASON = ["nota_alta_demais", "nota_baixa_demais", "fato_extraido_errado", "veredito_errado", "outro"];

/** Os valores possíveis de cada rótulo de cada contador (os histogramas não entram no resumo). */
const DOMAINS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  llm_extraction_total: { platform: PLATFORM, outcome: LLM_OUTCOME, provider: [...PROVIDER, "nenhum"] },
  llm_provider_step_total: { provider: PROVIDER, outcome: LLM_OUTCOME, called: ["sim", "nao"] },
  llm_guard_rejection_total: { provider: PROVIDER, rejection: REJECTION },
  llm_tokens_total: { provider: PROVIDER, direction: ["input", "output"] },
  llm_guard_normalization_total: { provider: PROVIDER, kind: ["fora_do_enum", "ausencia_normalizada", "sobreposicao_de_stack"] },
  analysis_total: { platform: PLATFORM, mode: MODE, rule: RULE, decision_path: DECISION_PATH },
  analysis_cache_total: { cache: CACHE },
  analysis_injection_level_total: { level: LEVEL },
  analysis_accept_eligible_total: { eligible: ["sim", "nao"] },
  analysis_warning_total: { platform: PLATFORM, warning: WARNING },
  auth_troca_total: { resultado: AUTH_RESULT },
  auth_renovacao_total: { resultado: AUTH_RESULT },
  auth_logout_total: { resultado: AUTH_RESULT },
  analysis_record_total: { outcome: ["gravada", "recusada", "limite", "sem_consentimento", "indisponivel"] },
  analysis_feedback_total: { agreement: AGREEMENT, reason: [...REASON, "sem_motivo"] },
  feedback_total: { agreement: AGREEMENT, platform: [...PLATFORM, "sem_meta"], prompt: ["p3", "nenhum", "sem_meta"] },
  account_total: {
    operation: ["exportar", "excluir", "historico_ligar", "historico_desligar", "identificacao_ligar", "identificacao_desligar"],
    result: ["ok", "recusado", "indisponivel"],
  },
  analysis_cache_invalidated_total: {},
  rate_limited_total: { limit: ["padrao", "analise", "criterios", "conta", "feedback", "historico", "cota_diaria"] },
  // F1-SEC-02 (ADR-018, emenda da sessão 49): a recifragem preguiçosa da pretensão, só pelo resultado.
  criteria_rewrap_total: { outcome: ["aceita", "falhou"] },
};

/** Os valores de um enum, literal, união ou opcional do Zod 4 (só para conferir as listas literais). */
function valuesOf(schema: unknown): string[] {
  const node = schema as { readonly options?: readonly unknown[]; readonly values?: ReadonlySet<unknown>; readonly unwrap?: () => unknown };
  if (node.values instanceof Set) return [...node.values].map(String);
  if (Array.isArray(node.options)) return node.options.flatMap((option) => (typeof option === "string" ? [option] : valuesOf(option)));
  return typeof node.unwrap === "function" ? valuesOf(node.unwrap()) : [];
}

const counters = Object.entries(METRIC_CATALOG).filter(([, definition]) => definition.type === "counter");

describe("o teto do resumo cobre o catálogo inteiro (emenda da sessão 44 ao ADR-010 D6)", () => {
  test("cada contador do catálogo está na tabela, com os mesmos rótulos, e nada a mais", () => {
    expect(Object.keys(DOMAINS).sort()).toEqual(counters.map(([name]) => name).sort());
    for (const [name, definition] of counters) expect(Object.keys(DOMAINS[name] ?? {})).toEqual([...definition.labels]);
  });

  test("as listas literais são as dos schemas dos eventos e dos contratos", () => {
    expect(PLATFORM).toEqual(PlatformSchema.options);
    expect(PROVIDER).toEqual(LlmProviderIdSchema.options);
    expect(LLM_OUTCOME).toEqual(valuesOf(LlmExtractionEventSchema.shape.outcome));
    expect(REJECTION).toEqual(valuesOf(LlmExtractionEventSchema.shape.steps.element.shape.guardRejection));
    expect(MODE).toEqual(valuesOf(AnalysisEventSchema.shape.mode));
    expect(RULE).toEqual(valuesOf(AnalysisEventSchema.shape.rule));
    expect(DECISION_PATH).toEqual(DecisionPathSchema.options);
    expect(CACHE).toEqual(valuesOf(AnalysisCacheStatusSchema));
    expect(LEVEL).toEqual(valuesOf(AnalysisEventSchema.shape.injectionLevel));
    expect(WARNING).toEqual(AnalysisWarningSchema.options);
    expect(AUTH_RESULT).toEqual([...AUTH_RESULTS]);
    expect(DOMAINS["analysis_record_total"]?.["outcome"]).toEqual([...ANALYSIS_LOG_OUTCOMES]);
    expect(AGREEMENT).toEqual(valuesOf(AnalysisFeedbackRequestSchema.shape.agreement));
    expect(REASON).toEqual(valuesOf(AnalysisFeedbackRequestSchema.shape.reason));
    expect(DOMAINS["feedback_total"]?.["prompt"]).toEqual([...FEEDBACK_PROMPT_VERSIONS, "sem_meta"]);
    expect(DOMAINS["account_total"]?.["operation"]).toEqual([...ACCOUNT_OPERATIONS]);
    expect(DOMAINS["account_total"]?.["result"]).toEqual([...ACCOUNT_RESULTS]);
    expect(DOMAINS["rate_limited_total"]?.["limit"]).toEqual([...RATE_LIMITED_LIMITS]);
    expect(DOMAINS["criteria_rewrap_total"]?.["outcome"]).toEqual([...CRITERIA_REWRAP_OUTCOMES]);
  });

  test("a soma das séries possíveis (561: com as duas operações da identificação da vaga, ADR-037) cabe no teto de 768, com folga para crescer", () => {
    const total = Object.values(DOMAINS).reduce((sum, labels) => sum + Object.values(labels).reduce((product, values) => product * values.length, 1), 0);
    expect(total).toBe(561);
    expect(SUMMARY_MAX_SERIES).toBe(768);
    expect(total).toBeLessThanOrEqual(SUMMARY_MAX_SERIES);
  });
});
