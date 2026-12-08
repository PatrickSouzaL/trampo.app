// F1-API-06 fatia 4 (ADR-031 D4 e D7): o AnalysisFeedbackService grava a avaliação do dono num prazo próprio, nunca
// rejeita e devolve só `gravada`, `negada` (análise inexistente ou de outro dono, sem distinção) ou `indisponivel`.
// F1-OBS-04 fatia 2 (ADR-031 §7.11; O1, O2, O3 e O6): só depois da gravação aceita, o voto da análise no Upstash (o
// `SET NX` do `fb:voto` e a leitura da `fb:meta`, num prazo próprio). Só o 1º voto vai à telemetria, com a plataforma e a
// versão que a API escreveu; sem a meta, ou com a meta forjada, `sem_meta`. A falha do Upstash nunca muda a resposta.
import { createHash } from "node:crypto";

import { describe, expect, test } from "vitest";

import {
  ANALYSIS_FEEDBACK_POLICY,
  AnalysisFeedbackService,
  FEEDBACK_SAVE_OUTCOMES,
  FEEDBACK_SIGNAL_POLICY,
  type AnalysisFeedbackEntry,
  type AnalysisFeedbackStore,
  type AnalysisLogSubject,
  type CacheInvalidationDeps,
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

interface Flagged {
  readonly analysisId: string;
  readonly voter: string;
  readonly ttlSeconds: number;
  readonly signal: AbortSignal;
}

interface Invalidated {
  readonly cacheKey: string;
  readonly textHash: string;
  readonly signal: AbortSignal;
}

/** O pseudônimo falso: 32 hex derivados do `sub` (o real é o HMAC com o pepper, domínio `voto`). */
const voterOf = (userId: string): string => createHash("sha256").update(`voto:${userId}`).digest("hex").slice(0, 32);
const INVALIDATION: CacheInvalidationDeps = { voterOf, cacheKeyOf: (textHash) => `jobfacts:v1:jf-p3-s1-n1-sel1-g4-b6000:${textHash}` };
const HASH = "7e".repeat(32);

interface Voted {
  readonly analysisId: string;
  readonly ttlSeconds: number;
  readonly signal: AbortSignal;
}

function harness(
  save: AnalysisFeedbackStore["save"] = async () => "gravada",
  telemetry?: Telemetry,
  vote: FeedbackSignalStore["vote"] = async () => ({ vote: "primeiro", meta: META }),
  extra: {
    readonly flag?: FeedbackSignalStore["flagCachedFacts"];
    readonly invalidate?: FeedbackSignalStore["invalidateCachedFacts"];
    readonly invalidation?: CacheInvalidationDeps | null;
  } = {},
) {
  const calls: Saved[] = [];
  const votes: Voted[] = [];
  const flags: Flagged[] = [];
  const invalidations: Invalidated[] = [];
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
    linkCache: () => Promise.reject(new Error("a rota de feedback nunca liga a análise")),
    flagCachedFacts(analysisId, voter, ttlSeconds, signal) {
      flags.push({ analysisId, voter, ttlSeconds, signal });
      order.push("flag");
      return (extra.flag ?? (async () => ({ flag: "sem_ligacao" })))(analysisId, voter, ttlSeconds, signal);
    },
    invalidateCachedFacts(cacheKey, textHash, signal) {
      invalidations.push({ cacheKey, textHash, signal });
      order.push("invalidate");
      return (extra.invalidate ?? (async () => "removida"))(cacheKey, textHash, signal);
    },
  };
  const invalidation = extra.invalidation === undefined ? INVALIDATION : extra.invalidation;
  const service = new AnalysisFeedbackService({
    store,
    clock,
    signals,
    invalidation,
    telemetry: telemetry ?? { record: (event) => events.push(event) },
  });
  return { service, calls, votes, flags, invalidations, order, events, clock };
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

// F1-OBS-02 (ADR-015, emenda da sessão 43; I-1, I-3, I-4 e I-6): no 1º voto de uma análise com `discordo` e
// `fato_extraido_errado`, o pseudônimo do dono (nunca o `sub` cru) entra no conjunto da vaga; com 3 usuários distintos,
// a entrada do cache e o conjunto saem, e o evento vai ao resumo. Tudo melhor esforço: nada muda a resposta.
describe("a invalidação do cache por discordo recorrente (F1-OBS-02)", () => {
  const wrongFact = { agreement: "discordo", reason: "fato_extraido_errado" } as const;
  const marked = (voters: number): FeedbackSignalStore["flagCachedFacts"] => async () => ({ flag: "marcada", textHash: HASH, voters });

  test("1º voto com fato errado: a marcação com o pseudônimo, o TTL do cache e um signal próprio, depois do voto", async () => {
    const { service, flags, invalidations, order, events, clock } = harness(undefined, undefined, undefined, { flag: marked(1) });
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact))).resolves.toBe("gravada");
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ analysisId: ANALYSIS_ID, voter: voterOf(SUBJECT.userId), ttlSeconds: 864_000 });
    expect(FEEDBACK_SIGNAL_POLICY.flaggedTtlSeconds).toBe(864_000);
    expect(flags[0]?.signal.aborted).toBe(true);
    // I-3: o `sub` cru nunca sai do serviço.
    expect(JSON.stringify(flags)).not.toContain(SUBJECT.userId);
    expect(invalidations).toEqual([]);
    expect(order).toEqual(["save", "vote", "flag"]);
    expect(events.map((e) => e.kind)).toEqual(["analysis_feedback"]);
  });

  test.each([1, 2])("%i usuário(s) distinto(s): nada sai do cache (I-4)", async (voters) => {
    const { service, invalidations, events, clock } = harness(undefined, undefined, undefined, { flag: marked(voters) });
    await clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact));
    expect(invalidations).toEqual([]);
    expect(events.map((e) => e.kind)).toEqual(["analysis_feedback"]);
  });

  test.each([3, 4])("%i usuários distintos: o DEL da chave que a API montou e o evento no resumo", async (voters) => {
    const { service, invalidations, order, events, clock } = harness(undefined, undefined, undefined, { flag: marked(voters) });
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact))).resolves.toBe("gravada");
    expect(FEEDBACK_SIGNAL_POLICY.invalidationVoters).toBe(3);
    expect(invalidations).toHaveLength(1);
    expect(invalidations[0]).toMatchObject({ cacheKey: INVALIDATION.cacheKeyOf(HASH), textHash: HASH });
    expect(invalidations[0]?.signal.aborted).toBe(true);
    expect(order).toEqual(["save", "vote", "flag", "invalidate"]);
    expect(events).toStrictEqual([
      { kind: "analysis_feedback", agreement: "discordo", reason: "fato_extraido_errado", platform: "linkedin", prompt: "p3" },
      { kind: "analysis_cache_invalidated" },
    ]);
  });

  test.each(["ausente", "indisponivel", 42] as const)("o DEL que devolve %j: nenhum evento de invalidação", async (result) => {
    const invalidate = async () => result as unknown as "removida";
    const { service, invalidations, events, clock } = harness(undefined, undefined, undefined, { flag: marked(3), invalidate });
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact))).resolves.toBe("gravada");
    expect(invalidations).toHaveLength(1);
    expect(events.map((e) => e.kind)).toEqual(["analysis_feedback"]);
  });

  test.each([
    ["concordo", { agreement: "concordo", reason: null }],
    ["discordo sem motivo", { agreement: "discordo", reason: null }],
    ["discordo da nota", { agreement: "discordo", reason: "nota_alta_demais" }],
    ["discordo do veredito", { agreement: "discordo", reason: "veredito_errado" }],
    ["discordo por outro motivo", { agreement: "discordo", reason: "outro" }],
  ] as const)("%s: nenhuma marcação", async (_name, request) => {
    const { service, flags, clock } = harness(undefined, undefined, undefined, { flag: marked(3) });
    await clock.run(service.save(SUBJECT, ANALYSIS_ID, request));
    expect(flags).toEqual([]);
  });

  test.each<[string, FeedbackVote]>([
    ["voto repetido", { vote: "repetido", meta: META }],
    ["voto indisponível", { vote: "indisponivel" }],
  ])("%s: nenhuma marcação (um usuário nunca vota duas vezes na mesma análise)", async (_name, result) => {
    const { service, flags, clock } = harness(undefined, undefined, async () => result, { flag: marked(3) });
    await clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact));
    expect(flags).toEqual([]);
  });

  test.each(["negada", "indisponivel"] as const)("avaliação %s: nem voto nem marcação", async (outcome) => {
    const { service, votes, flags, clock } = harness(async () => outcome, undefined, undefined, { flag: marked(3) });
    await clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact));
    expect(votes).toEqual([]);
    expect(flags).toEqual([]);
  });

  test("sem o cache na composição (sem LLM): nenhuma marcação (I-1)", async () => {
    const { service, flags, events, clock } = harness(undefined, undefined, undefined, { flag: marked(3), invalidation: null });
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact))).resolves.toBe("gravada");
    expect(flags).toEqual([]);
    expect(events.map((e) => e.kind)).toEqual(["analysis_feedback"]);
  });

  test.each<[string, FeedbackSignalStore["flagCachedFacts"]]>([
    ["sem a ligação", async () => ({ flag: "sem_ligacao" })],
    ["Upstash indisponível", async () => ({ flag: "indisponivel" })],
    ["a porta que lança de forma síncrona", () => {
      throw new Error("x");
    }],
    ["a porta que rejeita", () => Promise.reject(new Error("x"))],
    ["a porta que devolve lixo", async () => 42 as unknown as { flag: "sem_ligacao" }],
    ["a contagem que não é número", async () => ({ flag: "marcada", textHash: HASH, voters: "3" as unknown as number })],
    ["o hash que não é texto", async () => ({ flag: "marcada", textHash: 7 as unknown as string, voters: 3 })],
  ])("%s: `gravada`, sem DEL e sem evento de invalidação (I-4 do desenho: melhor esforço)", async (_name, flag) => {
    const { service, invalidations, events, clock } = harness(undefined, undefined, undefined, { flag });
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact))).resolves.toBe("gravada");
    expect(invalidations).toEqual([]);
    expect(events.map((e) => e.kind)).toEqual(["analysis_feedback"]);
  });

  test("a marcação que trava: `gravada` aos 250 ms do prazo próprio, sem DEL e sem timer pendente", async () => {
    const flag = () => new Promise<never>(() => undefined);
    const { service, flags, invalidations, clock } = harness(undefined, undefined, undefined, { flag });
    const start = clock.nowMs();
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact))).resolves.toBe("gravada");
    expect(clock.nowMs() - start).toBe(FEEDBACK_SIGNAL_POLICY.timeoutMs);
    expect(flags[0]?.signal.aborted).toBe(true);
    expect(invalidations).toEqual([]);
    expect(clock.pendingTimers).toBe(0);
  });

  test("o DEL que trava ou lança: `gravada`, no prazo próprio, sem evento", async () => {
    for (const invalidate of [() => new Promise<never>(() => undefined), () => Promise.reject(new Error("x"))]) {
      const { service, invalidations, events, clock } = harness(undefined, undefined, undefined, { flag: marked(3), invalidate });
      await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact))).resolves.toBe("gravada");
      expect(invalidations[0]?.signal.aborted).toBe(true);
      expect(events.map((e) => e.kind)).toEqual(["analysis_feedback"]);
      expect(clock.pendingTimers).toBe(0);
    }
  });

  test("o pseudônimo que lança: `gravada`, sem marcação", async () => {
    const invalidation: CacheInvalidationDeps = {
      voterOf: () => {
        throw new Error("x");
      },
      cacheKeyOf: INVALIDATION.cacheKeyOf,
    };
    const { service, flags, clock } = harness(undefined, undefined, undefined, { flag: marked(3), invalidation });
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact))).resolves.toBe("gravada");
    expect(flags).toEqual([]);
  });

  test("a telemetria que lança no evento de invalidação: `gravada`, com o DEL feito", async () => {
    const telemetry: Telemetry = {
      record: (event) => {
        if (event.kind === "analysis_cache_invalidated") throw new Error("x");
      },
    };
    const { service, invalidations, clock } = harness(undefined, telemetry, undefined, { flag: marked(3) });
    await expect(clock.run(service.save(SUBJECT, ANALYSIS_ID, wrongFact))).resolves.toBe("gravada");
    expect(invalidations).toHaveLength(1);
  });
});
