// F1-API-06 fatia 3 (ADR-031 D1 e D7; condições 1 a 3 e 14 do [APPSEC]): o AnalysisRecorder grava a linha mínima da
// análise que já saiu, com o id do servidor, num prazo próprio de 2.000 ms, nunca rejeita e conta o resultado na
// telemetria só pelo `outcome`. A porta que lança, rejeita, trava ou devolve lixo vira `indisponivel`.
// Fatia 6b (ADR-031 §7.2 D6.4; condições 16 e 20): antes do insert, a leitura da opção do dono no mesmo prazo; só com
// `ligado` grava. Desligada é `sem_consentimento`; a leitura que falha, trava ou devolve lixo não grava (falha fechada).
import type { AnalysisReport } from "@trampo/contracts";
import { ANALYSES_DAILY_ROW_CAP } from "@trampo/contracts/limits";
import type { JobIdentity } from "@trampo/contracts/job-identity";
import { beforeAll, describe, expect, test } from "vitest";

import {
  ANALYSIS_CONSENT_STATES,
  ANALYSIS_LOG_OUTCOMES,
  ANALYSIS_RECORDER_POLICY,
  AnalysisRecorder,
  DAILY_QUOTA_POLICY,
  FEEDBACK_SIGNAL_POLICY,
  type AnalysisConsent,
  type AnalysisLog,
  type AnalysisLogEntry,
  type AnalysisLogOutcome,
  type AnalysisLogSubject,
  type FeedbackSignalStore,
  type Telemetry,
  type TelemetryEvent,
} from "../../src/application/index.js";
import { criteria } from "../domain/fakes/scoring-fixtures.js";
import { JobHarness, request as jobRequest } from "./fakes/analyze-job-harness.js";
import { FakeClock } from "./fakes/fake-clock.js";

const SUBJECT: AnalysisLogSubject = {
  userId: "6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f",
  accessToken: "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ0ZXN0ZSJ9.c2lnbmF0dXJh",
};

let report: AnalysisReport;
beforeAll(async () => {
  report = (await new JobHarness({ groq: null }).analyze(jobRequest(), criteria())).report;
});

interface Appended {
  readonly subject: AnalysisLogSubject;
  readonly entry: AnalysisLogEntry;
  readonly signal: AbortSignal | undefined;
}

interface ConsentRead {
  readonly subject: AnalysisLogSubject;
  readonly signal: AbortSignal | undefined;
}

interface LinkWrite {
  readonly analysisId: string;
  readonly textHash: string;
  readonly ttlSeconds: number;
  readonly signal: AbortSignal;
}

interface MetaWrite {
  readonly analysisId: string;
  readonly value: string;
  readonly ttlSeconds: number;
  readonly signal: AbortSignal;
}

function harness(
  append: AnalysisLog["append"] = async () => "gravada",
  telemetry?: Telemetry,
  consent: AnalysisLog["consent"] = async () => "ligado",
  writeMeta: FeedbackSignalStore["writeMeta"] = async () => "gravada",
  linkCache: FeedbackSignalStore["linkCache"] = async () => "gravada",
) {
  const calls: Appended[] = [];
  const metas: MetaWrite[] = [];
  const links: LinkWrite[] = [];
  const reads: ConsentRead[] = [];
  const order: string[] = [];
  const events: TelemetryEvent[] = [];
  const clock = new FakeClock();
  const log: AnalysisLog = {
    consent(subject, signal) {
      reads.push({ subject, signal });
      order.push("consent");
      return consent(subject, signal);
    },
    append(subject, entry, signal) {
      calls.push({ subject, entry, signal });
      order.push("append");
      return append(subject, entry, signal);
    },
  };
  const signals: FeedbackSignalStore = {
    writeMeta(analysisId, value, ttlSeconds, signal) {
      metas.push({ analysisId, value, ttlSeconds, signal });
      order.push("meta");
      return writeMeta(analysisId, value, ttlSeconds, signal);
    },
    vote: () => Promise.reject(new Error("o gravador nunca vota")),
    linkCache(analysisId, textHash, ttlSeconds, signal) {
      links.push({ analysisId, textHash, ttlSeconds, signal });
      order.push("link");
      return linkCache(analysisId, textHash, ttlSeconds, signal);
    },
    flagCachedFacts: () => Promise.reject(new Error("o gravador nunca marca")),
    invalidateCachedFacts: () => Promise.reject(new Error("o gravador nunca invalida")),
  };
  const recorder = new AnalysisRecorder({ log, clock, signals, telemetry: telemetry ?? { record: (event) => events.push(event) } });
  return { recorder, calls, reads, metas, links, order, events, clock };
}

describe("política (ADR-031 D1 e D2)", () => {
  test("o prazo do gravador é de 2.000 ms, congelado", () => {
    expect(ANALYSIS_RECORDER_POLICY).toEqual({ timeoutMs: 2_000 });
    expect(Object.isFrozen(ANALYSIS_RECORDER_POLICY)).toBe(true);
  });

  test("os cinco resultados da gravação e os três estados da opção, congelados", () => {
    expect(ANALYSIS_LOG_OUTCOMES).toEqual(["gravada", "recusada", "limite", "sem_consentimento", "indisponivel"]);
    expect(Object.isFrozen(ANALYSIS_LOG_OUTCOMES)).toBe(true);
    expect(ANALYSIS_CONSENT_STATES).toEqual(["ligado", "desligado", "indisponivel"]);
    expect(Object.isFrozen(ANALYSIS_CONSENT_STATES)).toBe(true);
  });

  test("o teto do banco fica em pelo menos o dobro da cota diária (o dia de Brasília permite 2 × 50 em 24 h)", () => {
    expect(ANALYSES_DAILY_ROW_CAP).toBeGreaterThanOrEqual(2 * DAILY_QUOTA_POLICY.analysesPerDay);
  });
});

describe("a linha mínima (condições 1 e 2)", () => {
  test("só o id do servidor, o caminho, o veredito e a nota, com o dono do sujeito", async () => {
    const { recorder, calls, clock } = harness();
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("gravada");
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.subject).toEqual(SUBJECT);
    expect(call?.entry).toStrictEqual({
      analysisId: report.analysisId,
      decisionPath: report.decisionPath,
      verdict: report.verdict,
      score: report.score,
      scoreDetail: report.breakdown.map(({ dimension, outcome, importance }) => ({ dimension, outcome, importance })),
      jobCompany: null,
      jobTitle: report.facts.title,
      jobUrl: null,
    });
    // O id é o do servidor, nunca o requestId do cliente.
    expect(call?.entry.analysisId).not.toBe(report.requestId);
    const sent = JSON.stringify(call?.entry);
    for (const leak of [report.requestId, report.summary, report.createdAt, report.platform]) expect(sent).not.toContain(leak);
  });

  test("a porta recebe um signal, que fica abortado depois da resposta", async () => {
    const { recorder, calls, clock } = harness();
    await clock.run(recorder.record(SUBJECT, report));
    expect(calls[0]?.signal?.aborted).toBe(true);
  });
});

describe("o resumo da nota e a identificação (ADR-037 fatia 3; T73, SR-35)", () => {
  const entryFor = async (over: Partial<AnalysisReport>, identity?: JobIdentity | null) => {
    const { recorder, calls, events, clock } = harness();
    await expect(clock.run(recorder.record(SUBJECT, { ...report, ...over }, null, identity))).resolves.toBe("gravada");
    return { entry: calls[0]?.entry, events };
  };
  const titled = (title: string | null) => entryFor({ facts: { ...report.facts, title } });

  test("a empresa e o link vêm só do pedido, e nada disso vai à telemetria", async () => {
    const identity = { empresa: "Acme Ltda", url: "https://www.linkedin.com/jobs/view/4012345678/" };
    const { entry, events } = await entryFor({}, identity);
    expect(entry).toMatchObject({ jobCompany: identity.empresa, jobUrl: identity.url });
    expect(events).toStrictEqual([{ kind: "analysis_record", outcome: "gravada" }]);
    for (const empty of [null, undefined, { empresa: null, url: null }]) expect((await entryFor({}, empty)).entry).toMatchObject({ jobCompany: null, jobUrl: null });
  });

  test("o resumo só tem os três enums de cada linha: nem peso, nem texto da vaga", async () => {
    const { entry } = await entryFor({});
    expect(entry?.scoreDetail).toHaveLength(report.breakdown.length);
    for (const row of entry?.scoreDetail ?? []) expect(Object.keys(row).sort()).toEqual(["dimension", "importance", "outcome"]);
  });

  test("o `breakdown` fora da forma (a dimensão repetida, o enum estranho): o resumo é nulo e a linha sai", async () => {
    const [first] = report.breakdown;
    if (first === undefined) throw new Error("sem breakdown");
    expect((await entryFor({ breakdown: [first, first] })).entry?.scoreDetail).toBeNull();
    expect((await entryFor({ breakdown: [{ ...first, outcome: "texto da vaga" as typeof first.outcome }] })).entry?.scoreDetail).toBeNull();
  });

  test.each([
    ["espaços e quebras viram um espaço", "  Dev\t Backend\n\nPleno ", "Dev Backend Pleno"],
    ["a forma larga vira NFKC", "Ｄｅｖ", "Dev"],
    ["sem título", null, null],
    ["só espaço", "   ", null],
    ["com link", "Dev em acme.com.br", null],
    ["com oito dígitos", "Dev 1199999999", null],
    ["acima do teto", "a".repeat(161), null],
    ["no teto", "a".repeat(160), "a".repeat(160)],
  ])("o cargo: %s", async (_caso, title, expected) => {
    expect((await titled(title)).entry?.jobTitle).toBe(expected);
  });
});

describe("o resultado vai à telemetria só pelo `outcome` (D7; condição 14)", () => {
  test.each(["gravada", "recusada", "limite", "sem_consentimento", "indisponivel"] as const)("%s", async (outcome) => {
    const { recorder, events, clock } = harness(async () => outcome);
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe(outcome);
    expect(events).toStrictEqual([{ kind: "analysis_record", outcome }]);
    const counted = JSON.stringify(events);
    for (const leak of [SUBJECT.userId, report.analysisId, report.verdict]) expect(counted).not.toContain(leak);
  });
});

describe("nunca rejeita, e a falha vira `indisponivel` (condição 3)", () => {
  test.each<[string, AnalysisLog["append"]]>([
    ["porta que lança de forma síncrona", () => {
      throw new Error("x");
    }],
    ["porta que rejeita", () => Promise.reject(new Error("x"))],
    ["porta que devolve lixo (texto fora da lista)", async () => "ok" as unknown as AnalysisLogOutcome],
    ["porta que devolve undefined", async () => undefined as unknown as AnalysisLogOutcome],
    ["porta que devolve um objeto", async () => ({ outcome: "gravada" }) as unknown as AnalysisLogOutcome],
  ])("%s", async (_name, append) => {
    const { recorder, events, clock } = harness(append);
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("indisponivel");
    expect(events).toStrictEqual([{ kind: "analysis_record", outcome: "indisponivel" }]);
  });

  test("porta que trava: `indisponivel` aos 2.000 ms do relógio, com o signal abortado", async () => {
    const { recorder, events, calls, clock } = harness(() => new Promise<AnalysisLogOutcome>(() => undefined));
    const start = clock.nowMs();
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("indisponivel");
    expect(clock.nowMs() - start).toBe(ANALYSIS_RECORDER_POLICY.timeoutMs);
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(events).toStrictEqual([{ kind: "analysis_record", outcome: "indisponivel" }]);
    expect(clock.pendingTimers).toBe(0);
  });

  test("porta que responde antes do prazo: nenhum timer fica pendente", async () => {
    const { recorder, clock } = harness();
    await clock.run(recorder.record(SUBJECT, report));
    expect(clock.pendingTimers).toBe(0);
  });

  test("telemetria que lança: o resultado volta igual", async () => {
    const { recorder, clock } = harness(async () => "limite", {
      record: () => {
        throw new Error("telemetria fora do ar");
      },
    });
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("limite");
  });

  test("relatório hostil (um campo que lança ao ser lido): `indisponivel`, sem chamar a porta", async () => {
    const hostile = new Proxy(report, {
      get(target, key, receiver) {
        if (key === "verdict") throw new Error("hostil");
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const { recorder, calls, events, clock } = harness();
    await expect(clock.run(recorder.record(SUBJECT, hostile))).resolves.toBe("indisponivel");
    expect(calls).toHaveLength(0);
    expect(events).toStrictEqual([{ kind: "analysis_record", outcome: "indisponivel" }]);
  });
});

describe("a opção do dono antes do insert (ADR-031 §7.2 D6.4; condições 16 e 20)", () => {
  test("ligada: lê primeiro, com o mesmo sujeito e o mesmo signal, e depois grava", async () => {
    const { recorder, reads, calls, order, clock } = harness();
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("gravada");
    expect(order).toEqual(["consent", "append", "meta"]);
    expect(reads[0]?.subject).toEqual(SUBJECT);
    expect(reads[0]?.signal).toBe(calls[0]?.signal);
  });

  test("desligada (o padrão de quem nunca ligou): `sem_consentimento`, sem tentar o insert", async () => {
    const { recorder, calls, events, clock } = harness(undefined, undefined, async () => "desligado");
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("sem_consentimento");
    expect(calls).toHaveLength(0);
    expect(events).toStrictEqual([{ kind: "analysis_record", outcome: "sem_consentimento" }]);
  });

  test("o insert que volta com o 412 do gatilho (a opção desligada no meio): `sem_consentimento`", async () => {
    const { recorder, events, clock } = harness(async () => "sem_consentimento");
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("sem_consentimento");
    expect(events).toStrictEqual([{ kind: "analysis_record", outcome: "sem_consentimento" }]);
  });

  test.each<[string, AnalysisLog["consent"]]>([
    ["leitura indisponível", async () => "indisponivel"],
    ["leitura que lança de forma síncrona", () => {
      throw new Error("x");
    }],
    ["leitura que rejeita", () => Promise.reject(new Error("x"))],
    ["leitura que devolve lixo", async () => "sim" as unknown as AnalysisConsent],
    ["leitura que devolve true", async () => true as unknown as AnalysisConsent],
    ["leitura que devolve undefined", async () => undefined as unknown as AnalysisConsent],
  ])("falha fechada (%s): `indisponivel`, sem tentar o insert", async (_name, consent) => {
    const { recorder, calls, events, clock } = harness(undefined, undefined, consent);
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("indisponivel");
    expect(calls).toHaveLength(0);
    expect(events).toStrictEqual([{ kind: "analysis_record", outcome: "indisponivel" }]);
  });

  test("leitura que trava: `indisponivel` aos 2.000 ms, sem tentar o insert, com o signal abortado", async () => {
    const { recorder, calls, reads, clock } = harness(undefined, undefined, () => new Promise<AnalysisConsent>(() => undefined));
    const start = clock.nowMs();
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("indisponivel");
    expect(clock.nowMs() - start).toBe(ANALYSIS_RECORDER_POLICY.timeoutMs);
    expect(calls).toHaveLength(0);
    expect(reads[0]?.signal?.aborted).toBe(true);
    expect(clock.pendingTimers).toBe(0);
  });

  test("a leitura e o insert dividem o mesmo prazo de 2.000 ms", async () => {
    const consent: AnalysisLog["consent"] = (_subject, signal) =>
      new Promise((resolve) => {
        void clockRef.clock?.sleep(1_500, signal).then(() => resolve("ligado"));
      });
    const clockRef: { clock?: FakeClock } = {};
    const { recorder, calls, clock } = harness(() => new Promise<AnalysisLogOutcome>(() => undefined), undefined, consent);
    clockRef.clock = clock;
    const start = clock.nowMs();
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("indisponivel");
    expect(clock.nowMs() - start).toBe(ANALYSIS_RECORDER_POLICY.timeoutMs);
    expect(calls).toHaveLength(1);
  });
});

describe("a meta do sinal de discordo depois do insert aceito (F1-OBS-04; ADR-031 §7.11, O4 e O6)", () => {
  test("gravada: um SET NX com o id do servidor, só a plataforma e a versão (aqui `nenhum`, sem LLM) e o TTL da retenção", async () => {
    const { recorder, metas, clock } = harness();
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("gravada");
    expect(metas).toHaveLength(1);
    expect(metas[0]?.analysisId).toBe(report.analysisId);
    expect(JSON.parse(metas[0]?.value ?? "")).toStrictEqual({ platform: report.platform, prompt: "nenhum" });
    expect(metas[0]?.ttlSeconds).toBe(FEEDBACK_SIGNAL_POLICY.ttlSeconds);
    expect(metas[0]?.signal.aborted).toBe(true);
  });

  test.each(["recusada", "limite", "sem_consentimento", "indisponivel"] as const)("%s: nada vai ao Upstash (O4)", async (outcome) => {
    const { recorder, metas, clock } = harness(async () => outcome);
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe(outcome);
    expect(metas).toEqual([]);
  });

  test("sem consentimento na leitura: nada vai ao Upstash (O4)", async () => {
    const { recorder, metas, clock } = harness(undefined, undefined, async () => "desligado");
    await clock.run(recorder.record(SUBJECT, report));
    expect(metas).toEqual([]);
  });

  test.each<[string, FeedbackSignalStore["writeMeta"]]>([
    ["o Upstash indisponível", async () => "indisponivel"],
    ["a meta que já existia", async () => "ja_existia"],
    ["a porta que lança de forma síncrona", () => {
      throw new Error("x");
    }],
    ["a porta que rejeita", () => Promise.reject(new Error("x"))],
    ["a porta que devolve lixo", async () => 42 as unknown as "gravada"],
  ])("%s: o resultado continua `gravada`, e a telemetria igual (O6)", async (_name, writeMeta) => {
    const { recorder, events, clock } = harness(undefined, undefined, undefined, writeMeta);
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("gravada");
    expect(events).toStrictEqual([{ kind: "analysis_record", outcome: "gravada" }]);
  });

  test("a porta que trava: `gravada` no prazo próprio de 250 ms, com o signal abortado e nenhum timer pendente (O6)", async () => {
    const { recorder, metas, clock } = harness(undefined, undefined, undefined, () => new Promise<"gravada">(() => undefined));
    const start = clock.nowMs();
    await expect(clock.run(recorder.record(SUBJECT, report))).resolves.toBe("gravada");
    expect(clock.nowMs() - start).toBe(FEEDBACK_SIGNAL_POLICY.timeoutMs);
    expect(metas[0]?.signal.aborted).toBe(true);
    expect(clock.pendingTimers).toBe(0);
  });

  test("versão do extrator fora da lista: nenhuma meta (o rótulo nunca nasce fora da lista fechada)", async () => {
    const { recorder, metas, clock } = harness();
    const unknown = { ...report, meta: { ...report.meta, extractorVersion: "jf-p9-s1-n1-sel1-g4-b6000" } };
    await expect(clock.run(recorder.record(SUBJECT, unknown))).resolves.toBe("gravada");
    expect(metas).toEqual([]);
  });

  test("relatório hostil na leitura da meta (a plataforma que lança): `gravada`, sem meta (O6)", async () => {
    let reads = 0;
    const hostile = new Proxy(report, {
      get(target, key, receiver) {
        // A linha mínima não lê a plataforma; a meta lê, e ali o relatório lança.
        if (key === "platform") {
          reads += 1;
          throw new Error("hostil");
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const { recorder, metas, clock } = harness();
    await expect(clock.run(recorder.record(SUBJECT, hostile))).resolves.toBe("gravada");
    expect(reads).toBe(1);
    expect(metas).toEqual([]);
  });
});

// F1-OBS-02 (ADR-015, emenda da sessão 43; I-1 e I-2): a ligação análise → vaga (o sha256 do texto normalizado) por
// 24 h, só da análise gravada (com o consentimento) e só nos caminhos com fatos de LLM. A falha nunca muda nada.
describe("a ligação análise → vaga para a invalidação do cache (F1-OBS-02; I-1 e I-2)", () => {
  const HASH = "9f".repeat(32);
  const extraction = (): AnalysisReport => ({ ...report, decisionPath: "extracao_llm" });

  test.each(["extracao_llm", "cache_jobfacts"] as const)("%s gravada: o SET NX do sha256 por 24 h, depois da meta", async (path) => {
    const { recorder, links, order, clock } = harness();
    await expect(clock.run(recorder.record(SUBJECT, { ...report, decisionPath: path }, HASH))).resolves.toBe("gravada");
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ analysisId: report.analysisId, textHash: HASH, ttlSeconds: 86_400 });
    expect(FEEDBACK_SIGNAL_POLICY.cacheLinkTtlSeconds).toBe(86_400);
    expect(links[0]?.signal.aborted).toBe(true);
    expect(order).toEqual(["consent", "append", "meta", "link"]);
  });

  test.each(["triagem_deterministica", "fallback_deterministico"] as const)("%s: nenhuma ligação, mesmo com o hash (I-1)", async (path) => {
    const { recorder, links, clock } = harness();
    await expect(clock.run(recorder.record(SUBJECT, { ...report, decisionPath: path }, HASH))).resolves.toBe("gravada");
    expect(links).toEqual([]);
  });

  test.each([
    ["sem o hash", null],
    ["o hash em maiúsculas", "9F".repeat(32)],
    ["o hash curto", "9f".repeat(31)],
    ["a chave inteira do cache", `jobfacts:v1:jf-p3-s1-n1-sel1-g4-b6000:${HASH}`],
  ])("%s: nenhuma ligação", async (_name, hash) => {
    const { recorder, links, clock } = harness();
    await expect(clock.run(recorder.record(SUBJECT, extraction(), hash))).resolves.toBe("gravada");
    expect(links).toEqual([]);
  });

  test("sem o 3º argumento (as chamadas de antes): nenhuma ligação", async () => {
    const { recorder, links, clock } = harness();
    await clock.run(recorder.record(SUBJECT, extraction()));
    expect(links).toEqual([]);
  });

  test.each(["recusada", "limite", "sem_consentimento", "indisponivel"] as const)("%s: nenhuma ligação (I-1)", async (outcome) => {
    const { recorder, links, clock } = harness(async () => outcome);
    await clock.run(recorder.record(SUBJECT, extraction(), HASH));
    expect(links).toEqual([]);
  });

  test("a opção desligada na leitura: nenhuma ligação (I-1)", async () => {
    const { recorder, links, clock } = harness(undefined, undefined, async () => "desligado");
    await clock.run(recorder.record(SUBJECT, extraction(), HASH));
    expect(links).toEqual([]);
  });

  test("a meta que falha não impede a ligação", async () => {
    const { recorder, links, clock } = harness(undefined, undefined, undefined, () => Promise.reject(new Error("x")));
    await expect(clock.run(recorder.record(SUBJECT, extraction(), HASH))).resolves.toBe("gravada");
    expect(links).toHaveLength(1);
  });

  test.each<[string, FeedbackSignalStore["linkCache"]]>([
    ["o Upstash indisponível", async () => "indisponivel"],
    ["a porta que lança de forma síncrona", () => {
      throw new Error("x");
    }],
    ["a porta que rejeita", () => Promise.reject(new Error("x"))],
    ["a porta que devolve lixo", async () => 42 as unknown as "gravada"],
  ])("%s: o resultado continua `gravada`, e a telemetria igual", async (_name, linkCache) => {
    const { recorder, events, clock } = harness(undefined, undefined, undefined, undefined, linkCache);
    await expect(clock.run(recorder.record(SUBJECT, extraction(), HASH))).resolves.toBe("gravada");
    expect(events).toStrictEqual([{ kind: "analysis_record", outcome: "gravada" }]);
  });

  test("a porta que trava: `gravada` no prazo próprio de 250 ms, com o signal abortado e nenhum timer pendente", async () => {
    const { recorder, links, clock } = harness(undefined, undefined, undefined, undefined, () => new Promise<"gravada">(() => undefined));
    const start = clock.nowMs();
    await expect(clock.run(recorder.record(SUBJECT, extraction(), HASH))).resolves.toBe("gravada");
    expect(clock.nowMs() - start).toBe(FEEDBACK_SIGNAL_POLICY.timeoutMs);
    expect(links[0]?.signal.aborted).toBe(true);
    expect(clock.pendingTimers).toBe(0);
  });

  test("relatório hostil no caminho (a leitura que lança): `gravada`, sem ligação", async () => {
    let reads = 0;
    const throwing = new Proxy(extraction(), {
      get(target, key, receiver) {
        if (key === "decisionPath") {
          reads += 1;
          // A linha mínima lê o caminho uma vez; a ligação lê de novo, e ali o relatório lança.
          if (reads > 1) throw new Error("hostil");
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const { recorder, links, clock } = harness();
    await expect(clock.run(recorder.record(SUBJECT, throwing, HASH))).resolves.toBe("gravada");
    expect(links).toEqual([]);
  });
});
