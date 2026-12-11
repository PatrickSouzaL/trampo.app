// O rótulo do sinal de "discordo" (ADR-031 §7.11; F1-OBS-04; condições O2 e O4 do [APPSEC]). A meta de uma análise é
// só a plataforma do relatório e a versão do prompt que a API usou (`nenhum` nos caminhos sem LLM), em listas
// fechadas, com o TTL da retenção do contrato. O valor que volta do Upstash é dado hostil: só a forma exata vira meta; o
// resto é nulo, e o evento sai com `sem_meta`, fora da taxa.
import { PlatformSchema, type AnalysisReport } from "@trampo/contracts";
import { ANALYSES_RETENTION_DAYS } from "@trampo/contracts/limits";
import { z } from "zod";

import { CACHE_POLICY, promptOfExtractorVersion } from "../cache/cache-policy.js";
import type { EXTRACTION_PROMPT_VERSION } from "../llm/extraction-prompt.js";

export const FEEDBACK_SIGNAL_POLICY = Object.freeze({
  /** O TTL da meta e do voto: a retenção das análises (90 dias), para os dois morrerem com a linha (O4). */
  ttlSeconds: ANALYSES_RETENTION_DAYS * 86_400,
  /** O prazo de cada operação, o mesmo dos guardas do Redis (ADR-014): o cliente REST tem o próprio por baixo. */
  timeoutMs: 250,
  /**
   * F1-OBS-02 (ADR-015, emenda da sessão 43; I-2): a ligação análise → vaga vive 24 h, nunca os 90 dias da análise. O
   * voto quase sempre sai do painel na hora; depois disso, o "discordo" conta só no sinal da F1-OBS-04.
   */
  cacheLinkTtlSeconds: 86_400,
  /** O conjunto dos pseudônimos de uma vaga vive o mesmo que a entrada do cache (10 dias). */
  flaggedTtlSeconds: CACHE_POLICY.ttlSeconds,
  /** I-4: quantos usuários distintos derrubam a entrada do cache (um usuário com várias análises conta uma vez). */
  invalidationVoters: 3,
});

/**
 * As versões do prompt que o rótulo aceita (O2): a do código e `nenhum`. Uma versão nova entra aqui junto com o prompt;
 * a antiga só sai depois da retenção (90 dias), para as metas já gravadas continuarem legíveis.
 */
export const FEEDBACK_PROMPT_VERSIONS = Object.freeze(["p4", "p3", "nenhum"] as const);

/** O rótulo do voto sem meta (a linha gravada direto no PostgREST, a chave vencida ou forjada, o Upstash fora do ar). */
export const FEEDBACK_NO_META = "sem_meta";

export const FeedbackMetaSchema = z.strictObject({
  platform: PlatformSchema,
  prompt: z.enum(FEEDBACK_PROMPT_VERSIONS),
});
export type FeedbackMeta = z.infer<typeof FeedbackMetaSchema>;

/** A meta de uma análise gravada; `null` quando a versão do extrator não está na lista (o rótulo nunca nasce fora dela). */
export function feedbackMetaOf(report: AnalysisReport): FeedbackMeta | null {
  const version = report.meta.extractorVersion;
  const prompt = version === null ? "nenhum" : promptOfExtractorVersion(version);
  const parsed = FeedbackMetaSchema.safeParse({ platform: report.platform, prompt });
  return parsed.success ? parsed.data : null;
}

/** O valor cru do Upstash: só o JSON da forma exata vira meta (O2). */
export function parseFeedbackMeta(raw: unknown): FeedbackMeta | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = FeedbackMetaSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// A versão do prompt de produção precisa estar na lista: sem isso, toda meta gravada seria descartada.
type Listed<A, B> = [A] extends [B] ? true : false;
const productionPromptListed: Listed<typeof EXTRACTION_PROMPT_VERSION, FeedbackMeta["prompt"]> = true;
void productionPromptListed;
