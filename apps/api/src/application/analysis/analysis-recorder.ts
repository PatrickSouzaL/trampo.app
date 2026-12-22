// Gravador do histórico (ADR-031 D1 e D7; F1-API-06 fatia 3). A rota de análise o chama depois de o `result` sair no
// stream, sem esperar: ele copia do relatório só a linha mínima (o id do servidor, o caminho, o veredito e a nota),
// grava num prazo próprio de 2.000 ms e conta o resultado na telemetria. Nunca rejeita e nunca toca no relatório:
// a análise já saiu, e a falha da gravação não muda nada do que o usuário viu.
// Consentimento (ADR-031 §7.2 D6.4; condições 16 e 20): antes do insert, no mesmo prazo, a leitura da opção do dono;
// só com `ligado` o insert é tentado. Desligada é `sem_consentimento`; a leitura que falha, trava ou devolve lixo não
// grava (falha fechada, `indisponivel`). O gatilho do banco confere de novo (o 412 também é `sem_consentimento`).
// O sinal de "discordo" (ADR-031 §7.11, F1-OBS-04; O4 e O6): só depois do insert aceito, a meta da análise (a plataforma
// e a versão do prompt) vai ao Upstash num prazo próprio; a falha dela nunca muda o resultado nem a telemetria.
// A invalidação do cache (ADR-015, emenda da sessão 43; F1-OBS-02): depois da meta, nos caminhos com fatos de LLM, a
// ligação da análise ao sha256 do texto da vaga, por 24 h, num prazo próprio e com a mesma regra de falha.
// O resumo da nota e a identificação da vaga (ADR-037, fatia 3): o resumo sai só do `breakdown` que o servidor compôs, e
// o cargo só do título do relatório (D-37-1 A); do pedido vêm só a empresa e a URL canônica, já validadas na borda. O
// que não cabe na forma do contrato vira `null`, nunca derruba a linha.
import type { AnalysisReport } from "@trampo/contracts";
import { type JobIdentity, JobIdentityTitleSchema, type ScoreDetail, ScoreDetailSchema } from "@trampo/contracts/job-identity";

import {
  ANALYSIS_LOG_OUTCOMES,
  type AnalysisConsent,
  type AnalysisLog,
  type AnalysisLogEntry,
  type AnalysisLogOutcome,
  type AnalysisLogSubject,
} from "../ports/analysis-log.js";
import { FEEDBACK_SIGNAL_POLICY, feedbackMetaOf } from "../feedback/feedback-signal.js";
import type { Clock } from "../ports/clock.js";
import type { FeedbackMetaWrite, FeedbackSignalStore } from "../ports/feedback-signal-store.js";
import type { Telemetry } from "../ports/telemetry.js";
import { withDeadline } from "../shared/with-deadline.js";

export const ANALYSIS_RECORDER_POLICY = Object.freeze({
  /** O prazo da gravação inteira (ADR-031 D1): o cliente do PostgREST tem o próprio prazo por baixo dele. */
  timeoutMs: 2_000,
});

export interface AnalysisRecorderDeps {
  readonly log: AnalysisLog;
  readonly clock: Clock;
  readonly telemetry: Telemetry;
  /** Onde a meta do sinal de "discordo" é gravada (F1-OBS-04). */
  readonly signals: FeedbackSignalStore;
}

const OUTCOMES: ReadonlySet<unknown> = new Set(ANALYSIS_LOG_OUTCOMES);
/** Os caminhos cujos fatos vieram do LLM (da extração desta análise ou do cache): só eles ligam a análise à vaga (I-1). */
const CACHED_FACTS_PATHS: ReadonlySet<unknown> = new Set<AnalysisReport["decisionPath"]>(["extracao_llm", "cache_jobfacts"]);
/** O sha256 do texto normalizado, em hex minúsculo. */
const TEXT_HASH = /^[0-9a-f]{64}$/;

/** A porta é de outra camada: o que não é um dos quatro resultados conta como indisponível. */
function outcomeOf(value: unknown): AnalysisLogOutcome {
  return OUTCOMES.has(value) ? (value as AnalysisLogOutcome) : "indisponivel";
}

/** A porta é de outra camada: só a palavra `ligado` deixa gravar. */
async function attempt(log: AnalysisLog, subject: AnalysisLogSubject, report: AnalysisReport, identity: JobIdentity | null, signal: AbortSignal): Promise<AnalysisLogOutcome> {
  const consent: AnalysisConsent = await log.consent(subject, signal);
  if (consent === "desligado") return "sem_consentimento";
  if (consent !== "ligado") return "indisponivel";
  return outcomeOf(await log.append(subject, entryOf(report, identity), signal));
}

/** O resumo da nota: de cada linha do `breakdown` do servidor, só os três enums (ADR-037 D1). Nem peso, nem texto. */
function scoreDetailOf(report: AnalysisReport): ScoreDetail | null {
  const parsed = ScoreDetailSchema.safeParse(report.breakdown.map(({ dimension, outcome, importance }) => ({ dimension, outcome, importance })));
  return parsed.success ? parsed.data : null;
}

/** O cargo: o título do relatório numa linha só, em NFKC; o que ainda sai da forma do contrato vira `null` (D3). */
function jobTitleOf(report: AnalysisReport): string | null {
  const parsed = JobIdentityTitleSchema.safeParse(report.facts.title?.normalize("NFKC").replace(/\s+/gu, " ").trim());
  return parsed.success ? parsed.data : null;
}

/** Só os campos da linha mínima e os do ADR-037 saem do relatório; do pedido, só a empresa e a URL. */
function entryOf(report: AnalysisReport, identity: JobIdentity | null): AnalysisLogEntry {
  return {
    analysisId: report.analysisId,
    decisionPath: report.decisionPath,
    verdict: report.verdict,
    score: report.score,
    scoreDetail: scoreDetailOf(report),
    jobCompany: identity?.empresa ?? null,
    jobTitle: jobTitleOf(report),
    jobUrl: identity?.url ?? null,
  };
}

export class AnalysisRecorder {
  readonly #deps: AnalysisRecorderDeps;

  constructor(deps: AnalysisRecorderDeps) {
    this.#deps = deps;
  }

  /**
   * Nunca rejeita: devolve o resultado (o que não chegou a gravar é `indisponivel`). O `textHash` é o sha256 do texto
   * normalizado que o AnalyzeJob entregou nos caminhos com fatos de LLM (F1-OBS-02); sem ele, nenhuma ligação. A
   * `identity` é a do pedido (ADR-037 D5): `null` quando a extensão não a mandou.
   */
  async record(subject: AnalysisLogSubject, report: AnalysisReport, textHash: string | null = null, identity: JobIdentity | null = null): Promise<AnalysisLogOutcome> {
    const { log, clock, telemetry } = this.#deps;
    const outcome = await withDeadline(
      clock,
      ANALYSIS_RECORDER_POLICY.timeoutMs,
      (signal) => attempt(log, subject, report, identity, signal),
      "indisponivel" as AnalysisLogOutcome,
    );
    try {
      telemetry.record({ kind: "analysis_record", outcome });
    } catch {
      // A contabilidade nunca derruba nada (ADR-010 D5).
    }
    if (outcome === "gravada") {
      await this.#writeMeta(report);
      await this.#linkCache(report, textHash);
    }
    return outcome;
  }

  /**
   * F1-OBS-02 (ADR-015, emenda da sessão 43; I-1 e I-2): a ligação análise → vaga, só da linha aceita (com o
   * consentimento) e só nos caminhos com fatos de LLM, por 24 h. Nunca rejeita: a falha só deixa o voto sem efeito no
   * cache.
   */
  async #linkCache(report: AnalysisReport, textHash: string | null): Promise<void> {
    if (textHash === null || !TEXT_HASH.test(textHash)) return;
    const { signals, clock } = this.#deps;
    const { cacheLinkTtlSeconds, timeoutMs } = FEEDBACK_SIGNAL_POLICY;
    await withDeadline(
      clock,
      timeoutMs,
      async (signal) => {
        if (!CACHED_FACTS_PATHS.has(report.decisionPath)) return "indisponivel";
        return signals.linkCache(report.analysisId, textHash, cacheLinkTtlSeconds, signal);
      },
      "indisponivel" as FeedbackMetaWrite,
    );
  }

  /** A meta só da linha aceita (O4). Nunca rejeita: a falha só deixa o voto futuro em `sem_meta` (O6). */
  async #writeMeta(report: AnalysisReport): Promise<void> {
    const { signals, clock } = this.#deps;
    const { ttlSeconds, timeoutMs } = FEEDBACK_SIGNAL_POLICY;
    await withDeadline(
      clock,
      timeoutMs,
      async (signal) => {
        const meta = feedbackMetaOf(report);
        if (meta === null) return "indisponivel";
        return signals.writeMeta(report.analysisId, JSON.stringify(meta), ttlSeconds, signal);
      },
      "indisponivel" as FeedbackMetaWrite,
    );
  }
}
