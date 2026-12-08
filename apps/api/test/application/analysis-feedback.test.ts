// F1-API-06 fatia 4 (ADR-031 D4 e D7): o AnalysisFeedbackService grava a avaliação do dono num prazo próprio, nunca
// rejeita e devolve só `gravada`, `negada` (análise inexistente ou de outro dono, sem distinção) ou `indisponivel`.
// F1-OBS-04 fatia 2 (ADR-031 §7.11; O1, O2, O3 e O6): só depois da gravação aceita, o voto da análise no Upstash (o
// `SET NX` do `fb:voto` e a leitura da `fb:meta`, num prazo próprio). Só o 1º voto vai à telemetria, com a plataforma e a
// versão que a API escreveu; sem a meta, ou com a meta forjada, `sem_meta`. A falha do Upstash nunca muda a resposta.
import { describe, expect, test } from "vitest";

import {
  ANALYSIS_FEEDBACK_POLICY,
  AnalysisFeedbackService,
  FEEDBACK_SAVE_OUTCOMES,
  FEEDBACK_SIGNAL_POLICY,
  type AnalysisFeedbackEntry,
  type AnalysisFeedbackStore,
  type AnalysisLogSubject,
  type FeedbackSaveOutcome,
  type FeedbackSignalStore,
  type FeedbackVote,
  type Telemetry,
  type TelemetryEvent,
} from "../../src/application/index.js";
import { FakeClock } from "./fakes/fake-clock.js";

const SUBJECT: AnalysisLogSubject = {
  userId: "6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f",
  accessToken: "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ0ZXN0ZSJ9.c2lnbmF0dXJh",
};
const ANALYSIS_ID = "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d";
const META = '{"platform":"linkedin","prompt":"p3"}';

interface Saved {
  readonly subject: AnalysisLogSubject;
  readonly entry: AnalysisFeedbackEntry;
  readonly signal: AbortSignal | undefined;
}

interface Voted {
  readonly analysisId: string;
  readonly ttlSeconds: number;
  readonly signal: AbortSignal;
}

function harness(
  save: AnalysisFeedbackStore["save"] = async () => "gravada",
  telemetry?: Telemetry,
  vote: FeedbackSignalStore["vote"] = async () => ({ vote: "primeiro", meta: META }),
) {
  const calls: Saved[] = [];
  const votes: Voted[] = [];
  const order: string[] = [];
  const events: TelemetryEvent[] = [];
  const clock = new FakeClock();
  const store: AnalysisFeedbackStore = {
    save(subject, entry, signal) {
      calls.push({ subject, entry, signal });
      order.push("save");
      return save(subject, entry, signal);
    },
  };
  const signals: FeedbackSignalStore = {
    writeMeta: () => Promise.reject(new Error("a rota de feedback nunca grava a meta")),
    vote(analysisId, ttlSeconds, signal) {
      votes.push({ analysisId, ttlSeconds, signal });
      order.push("vote");
      return vote(analysisId, ttlSeconds, signal);
    },
  };
  const service = new AnalysisFeedbackService({ store, clock, signals, telemetry: telemetry ?? { record: (event) => events.push(event) } });
  return { service, calls, votes, order, events, clock };
}

const concordo = { agreement: "concordo", reason: null } as const;

describe("política (ADR-031 D4)", () => {
  test("prazo de 2.000 ms e os três resultados, congelados", () => {
    expect(ANALYSIS_FEEDBACK_POLICY).toEqual({ timeoutMs: 2_000 });
    expect(Object.isFrozen(ANALYSIS_FEEDBACK_POLICY)).toBe(true);
    expect(FEEDBACK_SAVE_OUTCOMES).toEqual(["gravada", "negada", "indisponivel"]);
    expect(Object.isFrozen(FEEDBACK_SAVE_OUTCOMES)).toBe(true);
  });
});

describe("grava a avaliação do dono", () => {
  test("só os três campos, com o dono do sujeito; o 1º voto vai à telemetria com o motivo e a meta da API", async () => {
    const { service, calls, events, clock } = harness();
    const request = { agreement: "discordo", reason: "nota_alta_demais", userId: "CANARIO" } as const;
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, request))).resolves.toBe("gravada");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.subject).toEqual(SUBJECT);
    expect(calls[0]?.entry).toStrictEqual({ analysisId: ANALYSIS_ID, agreement: "discordo", reason: "nota_alta_demais" });
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(events).toStrictEqual([{ kind: "analysis_feedback", agreement: "discordo", reason: "nota_alta_demais", platform: "linkedin", prompt: "p3" }]);
  });

  test.each(["negada", "indisponivel"] as const)("%s: devolve igual, sem votar e sem telemetria", async (outcome) => {
    const { service, events, votes, clock } = harness(async () => outcome);
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, concordo))).resolves.toBe(outcome);
    expect(votes).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe("o voto único e a meta da API (F1-OBS-04; O1, O2 e O3)", () => {
  test("o voto sai depois da gravação, com o id da análise, o TTL da retenção e um signal próprio, abortado no fim", async () => {
    const { service, calls, votes, order, clock } = harness();
    await clock.run(service.save(SUBJECT, ANALYSIS_ID, concordo));
    expect(order).toEqual(["save", "vote"]);
    expect(votes).toHaveLength(1);
    expect(votes[0]?.analysisId).toBe(ANALYSIS_ID);
    expect(votes[0]?.ttlSeconds).toBe(FEEDBACK_SIGNAL_POLICY.ttlSeconds);
    expect(votes[0]?.signal.aborted).toBe(true);
    expect(votes[0]?.signal).not.toBe(calls[0]?.signal);
  });

  test("voto repetido da mesma análise: `gravada` (o banco vale para o dono), sem telemetria (O3)", async () => {
    const { service, events, clock } = harness(undefined, undefined, async () => ({ vote: "repetido", meta: META }));
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, { agreement: "discordo", reason: "outro" }))).resolves.toBe("gravada");
    expect(events).toEqual([]);
  });

  test("sem a meta (a linha que a API nunca gravou, ou a chave vencida): `sem_meta` nos dois rótulos (O1)", async () => {
    const { service, events, clock } = harness(undefined, undefined, async () => ({ vote: "primeiro", meta: null }));
    await clock.run(service.save(SUBJECT, ANALYSIS_ID, concordo));
    expect(events).toStrictEqual([{ kind: "analysis_feedback", agreement: "concordo", reason: null, platform: "sem_meta", prompt: "sem_meta" }]);
  });

  test.each([
    ["plataforma forjada", '{"platform":"twitter","prompt":"p3"}'],
    ["versão forjada", '{"platform":"linkedin","prompt":"p9"}'],
    ["chave a mais", '{"platform":"linkedin","prompt":"p3","x":1}'],
    ["lixo", "nao-e-json"],
  ])("meta forjada (%s): `sem_meta` (O2)", async (_name, meta) => {
    const { service, events, clock } = harness(undefined, undefined, async () => ({ vote: "primeiro", meta }));
    await clock.run(service.save(SUBJECT, ANALYSIS_ID, concordo));
    expect(events).toStrictEqual([{ kind: "analysis_feedback", agreement: "concordo", reason: null, platform: "sem_meta", prompt: "sem_meta" }]);
  });
});

describe("a falha do Upstash nunca muda a resposta (O6)", () => {
  test.each<[string, FeedbackSignalStore["vote"]]>([
    ["voto indisponível", async () => ({ vote: "indisponivel" })],
    ["porta que lança", () => {
      throw new Error("x");
    }],
    ["porta que rejeita", () => Promise.reject(new Error("x"))],
    ["porta que devolve lixo", async () => ({ vote: "talvez" }) as unknown as FeedbackVote],
    ["porta que devolve nulo", async () => null as unknown as FeedbackVote],
    ["porta que devolve texto", async () => "primeiro" as unknown as FeedbackVote],
    ["porta que devolve um objeto hostil (getter que lança)", async () =>
      Object.defineProperty({}, "vote", {
        get() {
          throw new Error("hostil");
        },
      }) as FeedbackVote],
  ])("%s: `gravada`, sem telemetria (nada é melhor que um voto contado duas vezes)", async (_name, vote) => {
    const { service, events, clock } = harness(undefined, undefined, vote);
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, concordo))).resolves.toBe("gravada");
    expect(events).toEqual([]);
  });

  test("porta que trava: `gravada` aos 250 ms do prazo próprio, com o signal abortado e nenhum timer pendente", async () => {
    const { service, events, votes, clock } = harness(undefined, undefined, () => new Promise<FeedbackVote>(() => undefined));
    const start = clock.nowMs();
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, concordo))).resolves.toBe("gravada");
    expect(clock.nowMs() - start).toBe(FEEDBACK_SIGNAL_POLICY.timeoutMs);
    expect(votes[0]?.signal.aborted).toBe(true);
    expect(clock.pendingTimers).toBe(0);
    expect(events).toEqual([]);
  });
});

describe("nunca rejeita (a falha é `indisponivel`)", () => {
  test.each<[string, AnalysisFeedbackStore["save"]]>([
    ["porta que lança", () => {
      throw new Error("x");
    }],
    ["porta que rejeita", () => Promise.reject(new Error("x"))],
    ["porta que devolve lixo", async () => "ok" as unknown as FeedbackSaveOutcome],
  ])("%s", async (_name, save) => {
    const { service, clock } = harness(save);
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, concordo))).resolves.toBe("indisponivel");
  });

  test("porta que trava: `indisponivel` aos 2.000 ms, sem timer pendente", async () => {
    const { service, clock } = harness(() => new Promise<FeedbackSaveOutcome>(() => undefined));
    const start = clock.nowMs();
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, concordo))).resolves.toBe("indisponivel");
    expect(clock.nowMs() - start).toBe(ANALYSIS_FEEDBACK_POLICY.timeoutMs);
    expect(clock.pendingTimers).toBe(0);
  });

  test("telemetria que lança: a gravação continua `gravada`", async () => {
    const { service, clock } = harness(async () => "gravada", {
      record: () => {
        throw new Error("x");
      },
    });
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, concordo))).resolves.toBe("gravada");
  });
});
