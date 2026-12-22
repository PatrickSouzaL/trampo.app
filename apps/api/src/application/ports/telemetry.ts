// Porta de telemetria (ADR-001 §5.9; ADR-010 D5 e D6). Eventos só com enums e números: nenhum texto livre,
// nenhum dado de perfil, nenhum id de usuário e nenhum reqId (métrica é agregado, não rastro). O schema
// estrito é a definição; o adapter valida cada evento com ele e descarta o que não casar.
import {
  AnalysisFeedbackRequestSchema,
  AnalysisWarningSchema,
  DecisionPathSchema,
  LlmProviderIdSchema,
  PlatformSchema,
} from "@trampo/contracts";
import { uniqueArray } from "@trampo/contracts/primitives";
import { z } from "zod";

import type { AnalysisMode, InjectionLevel, PreFilterRule } from "../../domain/index.js";
import type { CacheMissReason } from "../cache/job-facts-cache.js";
import { FEEDBACK_NO_META, FEEDBACK_PROMPT_VERSIONS } from "../feedback/feedback-signal.js";
import { ANALYSIS_LOG_OUTCOMES } from "./analysis-log.js";
import type { RateLimitClass } from "./rate-limiter.js";
import type { ExtractionFailureReason, RouterTrailEntry } from "../llm/llm-provider-router.js";
import type { LlmOutputRejection, LlmOutputSanitization } from "../llm/llm-output-guard.js";

/** Limite da latência registrada: 10× o prazo da análise (ADR-009 D4). Acima disso é erro de medida. */
export const TELEMETRY_LATENCY_MAX_MS = 120_000;
/** Teto de passos da trilha: até 3 provedores (dev) com um retry cada. */
export const TELEMETRY_STEPS_MAX = 6;
/**
 * Saturação dos contadores do g3/g4 na cópia (ADR-022 D10). O teto de 8 KiB da guarda já limita a contagem real
 * abaixo disso.
 */
export const TELEMETRY_GUARD_NORMALIZATION_MAX = 8_192;

const ExtractionFailureReasonSchema = z.enum([
  "timeout",
  "limite_de_taxa",
  "saida_invalida",
  "erro_provedor",
  "circuito_aberto",
  "cota_esgotada",
]);
const ExtractionOutcomeSchema = z.union([z.literal("ok"), ExtractionFailureReasonSchema]);
const LlmOutputRejectionSchema = z.enum(["resposta_grande_demais", "json_invalido", "poluicao_de_prototipo", "schema_invalido"]);
const count = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
const normalizationCount = z.int().min(0).max(TELEMETRY_GUARD_NORMALIZATION_MAX);

export const LlmExtractionEventSchema = z.strictObject({
  kind: z.literal("llm_extraction"),
  platform: PlatformSchema,
  outcome: ExtractionOutcomeSchema,
  /** Quem respondeu ok; null na falha. */
  provider: LlmProviderIdSchema.nullable(),
  latencyMs: z.int().min(0).max(TELEMETRY_LATENCY_MAX_MS),
  /** Chamadas feitas (passos com `called`): no máximo 2 (ADR-009 D5). */
  llmCalls: z.int().min(0).max(2),
  inputTokens: count,
  outputTokens: count,
  steps: z
    .array(
      z.strictObject({
        provider: LlmProviderIdSchema,
        outcome: ExtractionOutcomeSchema,
        called: z.boolean(),
        guardRejection: LlmOutputRejectionSchema.optional(),
      }),
    )
    .max(TELEMETRY_STEPS_MAX),
  /**
   * Só três inteiros do `sanitization` da guarda (ADR-022 D10; emenda ao ADR-010 D5): nenhum texto, tag ou campo
   * dos fatos. Todos 0 na falha.
   */
  guardNormalizations: z.strictObject({
    /** g3: itens fora do enum removidos. */
    offEnumItemsRemoved: normalizationCount,
    /** g3: valores de ausência normalizados. */
    absentValuesNormalized: normalizationCount,
    /** g4: termos nas duas listas de stack resolvidos. */
    stackOverlapsResolved: normalizationCount,
  }),
});
export type LlmExtractionEvent = z.infer<typeof LlmExtractionEventSchema>;

const AnalysisModeSchema = z.enum(["auto", "aprofundada"]);
const PreFilterRuleSchema = z.enum(["R1", "R2", "R3", "R4"]);
const CacheMissReasonSchema = z.enum(["ausente", "corrompido", "obsoleto", "indisponivel"]);
const InjectionLevelSchema = z.enum(["baixa", "media", "alta"]);

/** `nao_consultado` (R1–R3 ou sem cache), `hit` ou o motivo do miss (ADR-015). */
export const AnalysisCacheStatusSchema = z.union([z.enum(["nao_consultado", "hit"]), CacheMissReasonSchema]);
export type AnalysisCacheStatus = z.infer<typeof AnalysisCacheStatusSchema>;

/**
 * Uma análise do funil (ADR-017 D5). Sem nota, veredito nem dimensão: derivam dos critérios do usuário, e a
 * telemetria não carrega nada derivado do perfil (minimização).
 */
export const AnalysisEventSchema = z.strictObject({
  kind: z.literal("analysis"),
  platform: PlatformSchema,
  mode: AnalysisModeSchema,
  rule: PreFilterRuleSchema,
  decisionPath: DecisionPathSchema,
  /** Condições do R3 sem a flag (ADR-016 D9): mede a D-H3 com dado real. */
  acceptEligible: z.boolean(),
  cache: AnalysisCacheStatusSchema,
  injectionLevel: InjectionLevelSchema,
  warnings: uniqueArray(AnalysisWarningSchema, AnalysisWarningSchema.options.length),
  durationMs: z.int().min(0).max(TELEMETRY_LATENCY_MAX_MS),
});
export type AnalysisEvent = z.infer<typeof AnalysisEventSchema>;

/** As 3 operações do BFF de autenticação (ADR-004 D4): uma métrica `auth_<operação>_total` para cada. */
export const AUTH_OPERATIONS = ["troca", "renovacao", "logout"] as const;
/** Os 4 valores do rótulo `resultado` (ADR-004 D8 item 7). `limitado` é o 429 do limitador local pré-JWT. */
export const AUTH_RESULTS = ["ok", "recusado", "indisponivel", "limitado"] as const;
export type AuthOperation = (typeof AUTH_OPERATIONS)[number];
export type AuthResult = (typeof AUTH_RESULTS)[number];

/**
 * Uma operação do BFF de autenticação (ADR-004 D8 item 7; F1-API-07 07i). Só os dois enums: o motivo fica na linha de
 * log amostrada, e nada da requisição, do usuário ou da sessão cabe aqui (SR-12).
 */
export const AuthEventSchema = z.strictObject({
  kind: z.literal("auth"),
  operation: z.enum(AUTH_OPERATIONS),
  result: z.enum(AUTH_RESULTS),
});
export type AuthEvent = z.infer<typeof AuthEventSchema>;

/**
 * A gravação da linha mínima de uma análise (ADR-031 D7): só o resultado. Nenhum id, nota, veredito ou dono (SR-12).
 */
export const AnalysisRecordEventSchema = z.strictObject({
  kind: z.literal("analysis_record"),
  outcome: z.enum(ANALYSIS_LOG_OUTCOMES),
});
export type AnalysisRecordEvent = z.infer<typeof AnalysisRecordEventSchema>;

/**
 * O 1º voto de uma análise (ADR-031 D7 e §7.11; F1-OBS-04): o `agreement`, o motivo (o enum, nunca texto), a plataforma
 * e a versão do prompt que só a API escreveu (`sem_meta` sem a meta). Nenhum id, dono ou `requestId` (SR-12; O5).
 */
export const AnalysisFeedbackEventSchema = z.strictObject({
  kind: z.literal("analysis_feedback"),
  agreement: AnalysisFeedbackRequestSchema.shape.agreement,
  reason: AnalysisFeedbackRequestSchema.shape.reason,
  platform: z.enum([...PlatformSchema.options, FEEDBACK_NO_META]),
  prompt: z.enum([...FEEDBACK_PROMPT_VERSIONS, FEEDBACK_NO_META]),
});
export type AnalysisFeedbackEvent = z.infer<typeof AnalysisFeedbackEventSchema>;

/** As operações da conta que a telemetria conta (F1-PORTAL-05 P4; ADR-029 §7). As leituras curtas ficam fora. */
export const ACCOUNT_OPERATIONS = ["exportar", "excluir", "historico_ligar", "historico_desligar", "identificacao_ligar", "identificacao_desligar"] as const;
/** O resultado de cada uma. `limitado` fica fora: o limitador recusa antes do serviço. */
export const ACCOUNT_RESULTS = ["ok", "recusado", "indisponivel"] as const;

/** Uma operação da conta (ADR-029 §7 P4): só os dois enums. Nenhum id, e-mail, provedor ou token (SR-12; P-6). */
export const AccountEventSchema = z.strictObject({
  kind: z.literal("account"),
  operation: z.enum(ACCOUNT_OPERATIONS),
  result: z.enum(ACCOUNT_RESULTS),
});
export type AccountEvent = z.infer<typeof AccountEventSchema>;

/** As classes que a telemetria conta no 429 (sessão 44; emenda ao ADR-010): as do rate limit e a cota diária. */
export const RATE_LIMITED_LIMITS = ["padrao", "analise", "criterios", "conta", "feedback", "historico", "cota_diaria"] as const;

/**
 * Um pedido recusado com 429 pelo rate limit ou pela cota diária (sessão 44; emenda ao ADR-010): só a classe. Nenhuma
 * rota crua, id, IP, `sub` ou `retryAfter` (SR-12). O evento `account` não vê o limitado (o limitador recusa antes do
 * serviço); este vê.
 */
export const RateLimitedEventSchema = z.strictObject({
  kind: z.literal("rate_limited"),
  limit: z.enum(RATE_LIMITED_LIMITS),
});
export type RateLimitedEvent = z.infer<typeof RateLimitedEventSchema>;

/**
 * Uma entrada do JobFactsCache derrubada por "discordo" recorrente (F1-OBS-02; ADR-015, emenda da sessão 43): só o
 * fato de ter acontecido. Nenhum id, vaga, hash, pseudônimo ou contagem (SR-12).
 */
export const CacheInvalidatedEventSchema = z.strictObject({
  kind: z.literal("analysis_cache_invalidated"),
});
export type CacheInvalidatedEvent = z.infer<typeof CacheInvalidatedEventSchema>;

/** O resultado da recifragem preguiçosa: o PATCH respondeu 204 (`aceita`) ou não saiu, falhou ou estourou o prazo. */
export const CRITERIA_REWRAP_OUTCOMES = ["aceita", "falhou"] as const;

/**
 * A pretensão aberta com uma chave antiga do anel e regravada com a ativa (F1-SEC-02; ADR-018, emenda da sessão 49):
 * só o resultado. Nenhum id, `kid`, envelope ou valor (SR-12; L-8).
 */
export const CriteriaRewrapEventSchema = z.strictObject({
  kind: z.literal("criteria_rewrap"),
  outcome: z.enum(CRITERIA_REWRAP_OUTCOMES),
});
export type CriteriaRewrapEvent = z.infer<typeof CriteriaRewrapEventSchema>;

/**
 * União fechada: um tipo novo de evento entra por ADR (ADR-010 D5; `analysis` pelo ADR-017 D5; `auth` pelo ADR-004 D8;
 * `analysis_record` e `analysis_feedback` pelo ADR-031 D7; `account` pelo ADR-029 §7; `analysis_cache_invalidated`
 * pelo ADR-015, emenda da sessão 43; `criteria_rewrap` pelo ADR-018, emenda da sessão 49).
 */
export const TelemetryEventSchema = z.discriminatedUnion("kind", [
  LlmExtractionEventSchema,
  AnalysisEventSchema,
  AuthEventSchema,
  AnalysisRecordEventSchema,
  AnalysisFeedbackEventSchema,
  AccountEventSchema,
  CacheInvalidatedEventSchema,
  RateLimitedEventSchema,
  CriteriaRewrapEventSchema,
]);
export type TelemetryEvent =
  | LlmExtractionEvent
  | AnalysisEvent
  | AuthEvent
  | AnalysisRecordEvent
  | AnalysisFeedbackEvent
  | AccountEvent
  | CacheInvalidatedEvent
  | RateLimitedEvent
  | CriteriaRewrapEvent;

export interface Telemetry {
  /** Nunca lança: a contabilidade não pode derrubar uma análise. */
  record(event: TelemetryEvent): void;
}

// Os enums acima são cópias dos tipos do router, da guarda, do cache e da Camada 1: a compilação quebra se divergirem.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameReason: Same<z.infer<typeof ExtractionFailureReasonSchema>, ExtractionFailureReason> = true;
const sameRejection: Same<z.infer<typeof LlmOutputRejectionSchema>, LlmOutputRejection> = true;
const sameStepKeys: Same<keyof LlmExtractionEvent["steps"][number], keyof RouterTrailEntry> = true;
// Os três contadores existem no `sanitization` da guarda com o mesmo nome.
const sameNormalizations: Same<
  Pick<LlmOutputSanitization, keyof LlmExtractionEvent["guardNormalizations"]>,
  LlmExtractionEvent["guardNormalizations"]
> = true;
const sameStepOutcome: Same<z.infer<typeof ExtractionOutcomeSchema>, RouterTrailEntry["outcome"]> = true;
const sameMode: Same<z.infer<typeof AnalysisModeSchema>, AnalysisMode> = true;
const sameRule: Same<z.infer<typeof PreFilterRuleSchema>, PreFilterRule> = true;
const sameMiss: Same<z.infer<typeof CacheMissReasonSchema>, CacheMissReason> = true;
const sameInjection: Same<z.infer<typeof InjectionLevelSchema>, InjectionLevel> = true;
const sameEvent: Same<z.infer<typeof TelemetryEventSchema>, TelemetryEvent> = true;
// As classes do rate limit estão todas na lista do evento (a compilação quebra com uma classe nova esquecida).
const sameLimitClasses: Same<Exclude<RateLimitedEvent["limit"], "cota_diaria">, RateLimitClass> = true;
void [sameLimitClasses, sameReason, sameRejection, sameStepKeys, sameNormalizations, sameStepOutcome, sameMode, sameRule, sameMiss, sameInjection, sameEvent];
