// A avaliação de uma análise (ADR-031 D4 e D7; F1-API-06 fatia 4). Grava pelo AnalysisFeedbackStore num prazo próprio,
// nunca rejeita e devolve só um dos três resultados. O upsert é idempotente: repetir depois de um `indisponivel` é seguro.
// O sinal de "discordo" (ADR-031 §7.11, F1-OBS-04; O1, O2, O3 e O6): só depois da gravação aceita (o dono já conferido
// pelo banco), o voto da análise no Upstash. Só o 1º voto vai à telemetria, com a plataforma e a versão que a API
// escreveu (nunca do pedido nem da linha de `analyses`); sem a meta, ou com ela forjada, `sem_meta`. O voto repetido,
// indisponível ou estranho não conta (nada é melhor que um voto contado duas vezes), e nada disso muda a resposta.
import type { AnalysisFeedbackRequest } from "@trampo/contracts";

import {
  FEEDBACK_SAVE_OUTCOMES,
  type AnalysisFeedbackStore,
  type FeedbackSaveOutcome,
} from "../ports/analysis-feedback-store.js";
import type { AnalysisLogSubject } from "../ports/analysis-log.js";
import type { Clock } from "../ports/clock.js";
import type { FeedbackSignalStore, FeedbackVote } from "../ports/feedback-signal-store.js";
import type { Telemetry } from "../ports/telemetry.js";
import { withDeadline } from "../shared/with-deadline.js";
import { FEEDBACK_NO_META, FEEDBACK_SIGNAL_POLICY, parseFeedbackMeta } from "./feedback-signal.js";

export const ANALYSIS_FEEDBACK_POLICY = Object.freeze({
  /** O prazo da gravação inteira: o cliente do PostgREST tem o próprio prazo por baixo dele. */
  timeoutMs: 2_000,
});

export interface AnalysisFeedbackServiceDeps {
  readonly store: AnalysisFeedbackStore;
  readonly clock: Clock;
  readonly telemetry: Telemetry;
  /** O voto único e a meta do sinal de "discordo" (F1-OBS-04). */
  readonly signals: FeedbackSignalStore;
}

const OUTCOMES: ReadonlySet<unknown> = new Set(FEEDBACK_SAVE_OUTCOMES);
const UNAVAILABLE: FeedbackVote = { vote: "indisponivel" };

export class AnalysisFeedbackService {
  readonly #deps: AnalysisFeedbackServiceDeps;

  constructor(deps: AnalysisFeedbackServiceDeps) {
    this.#deps = deps;
  }

  /** Nunca rejeita. Do corpo, só os dois campos do contrato seguem adiante. */
  async save(subject: AnalysisLogSubject, analysisId: string, feedback: AnalysisFeedbackRequest): Promise<FeedbackSaveOutcome> {
    const { store, clock } = this.#deps;
    const entry = { analysisId, agreement: feedback.agreement, reason: feedback.reason };
    const outcome = await withDeadline(
      clock,
      ANALYSIS_FEEDBACK_POLICY.timeoutMs,
      async (signal) => {
        const saved: unknown = await store.save(subject, entry, signal);
        return OUTCOMES.has(saved) ? (saved as FeedbackSaveOutcome) : "indisponivel";
      },
      "indisponivel" as FeedbackSaveOutcome,
    );
    if (outcome === "gravada") {
      // O sinal e a contabilidade nunca derrubam a resposta (O6; ADR-010 D5).
      await this.#countFirstVote(entry).catch(() => undefined);
    }
    return outcome;
  }

  /** O 1º voto da análise vai à telemetria uma vez (O3); o rótulo vem só da meta que a API gravou (O1 e O2). */
  async #countFirstVote(entry: FeedbackEntry): Promise<void> {
    const { signals, clock, telemetry } = this.#deps;
    const { ttlSeconds, timeoutMs } = FEEDBACK_SIGNAL_POLICY;
    // A porta é de outra camada: só o `primeiro` de um objeto conta.
    const result: unknown = await withDeadline(clock, timeoutMs, (signal) => signals.vote(entry.analysisId, ttlSeconds, signal), UNAVAILABLE);
    if (typeof result !== "object" || result === null) return;
    const { vote, meta: raw } = result as { readonly vote?: unknown; readonly meta?: unknown };
    if (vote !== "primeiro") return;
    const meta = parseFeedbackMeta(raw);
    telemetry.record({
      kind: "analysis_feedback",
      agreement: entry.agreement,
      reason: entry.reason,
      platform: meta?.platform ?? FEEDBACK_NO_META,
      prompt: meta?.prompt ?? FEEDBACK_NO_META,
    });
  }
}

type FeedbackEntry = Pick<AnalysisFeedbackRequest, "agreement" | "reason"> & { readonly analysisId: string };
