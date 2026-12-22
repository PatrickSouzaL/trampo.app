// AccountService (ADR-029 D3 e D4): a porta que lança, rejeita, trava, demora ou devolve lixo dá `indisponivel`,
// nunca uma exclusão confirmada nem um arquivo pela metade. A entrada é conferida antes de tocar na porta, a resposta
// é revalidada, `ja_excluida` conta como `excluida`, e a exportação só sai inteira e reparseada pelo contrato.
// A opção do histórico (ADR-031 §7.2 D6.5): a leitura revalidada (nunca "desligada" por falha) e o ligar/desligar com
// a palavra do pedido; o resto é `indisponivel`, que NÃO prova que nada mudou.
import { AccountExportSchema } from "@trampo/contracts/account";
import { ACCOUNT_EXPORT_MAX_ROWS } from "@trampo/contracts/limits";
import { describe, expect, test } from "vitest";

import {
  ACCOUNT_SERVICE_POLICY,
  AccountService,
  type AccountIdentityReader,
  type AccountStore,
  type Telemetry,
  type TelemetryEvent,
  type AccountSubject,
  type CriteriaLookup,
  type CriteriaReader,
} from "../../src/application/index.js";
import { TEST_TOKEN } from "../auth-fakes.js";
import { criteria } from "../domain/fakes/scoring-fixtures.js";
import { FakeClock } from "./fakes/fake-clock.js";
import { NO_IDENTITY } from "../support/identity-fixtures.js";

const USER = "6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f";
const SUBJECT: AccountSubject = { userId: USER, accessToken: TEST_TOKEN };
const NOW = Date.UTC(2026, 10, 15, 12, 0, 0);
const ID = "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b";
const analysis = { id: ID, createdAt: "2026-11-15T11:00:00.000Z", decisionPath: "extracao_llm", verdict: "neutro", score: 50 } as const;
const feedback = { analysisId: ID, agreement: "concordo", reason: null, updatedAt: "2026-11-15T11:30:00.000Z" } as const;
const RECORDS = { found: true, analyses: [analysis], analysesTruncated: false, feedback: [feedback], feedbackTruncated: true } as const;
const EXPORT_UNAVAILABLE = { ok: false };

type Behavior =
  | { readonly kind: "valor"; readonly value: unknown; readonly latencyMs?: number }
  | { readonly kind: "lanca" | "rejeita" | "trava" }
  | { readonly kind: "rejeita_tarde"; readonly latencyMs: number };

interface HarnessOptions {
  readonly deletion?: Behavior;
  readonly records?: Behavior;
  readonly settings?: Behavior;
  readonly change?: Behavior;
  readonly lookup?: CriteriaLookup | "rejeita" | "lanca";
  readonly identity?: Behavior;
  readonly telemetry?: Telemetry;
  readonly now?: () => number;
}

// Montado em tempo de execução (cuidado 35): a varredura pública do repositório não vê um e-mail.
const IDENTITY = { email: ["pessoa", "exemplo.invalid"].join("@"), providers: ["github"], createdAt: "2026-11-01T10:00:00.000Z" } as const;

function harness(options: HarnessOptions = {}) {
  const clock = new FakeClock();
  const calls: { readonly op: string; readonly subject: AccountSubject; readonly signal: AbortSignal | undefined; readonly enabled?: boolean }[] = [];
  const respond = (behavior: Behavior, signal: AbortSignal | undefined): Promise<never> => {
    switch (behavior.kind) {
      case "lanca":
        throw new Error("banco fora do ar");
      case "rejeita":
        return Promise.reject(new Error("banco fora do ar"));
      case "trava":
        return new Promise<never>(() => undefined);
      case "rejeita_tarde":
        // Ignora o signal de propósito: a rejeição chega depois do prazo e precisa ser absorvida.
        return clock.sleep(behavior.latencyMs).then(() => Promise.reject(new Error("tarde")));
      default:
        return clock.sleep(behavior.latencyMs ?? 0, signal).then(() => behavior.value as never);
    }
  };
  const store: AccountStore = {
    deleteOwn: (subject, signal) => {
      calls.push({ op: "deleteOwn", subject, signal });
      return respond(options.deletion ?? { kind: "valor", value: { done: true, result: "excluida" } }, signal);
    },
    records: (subject, signal) => {
      calls.push({ op: "records", subject, signal });
      return respond(options.records ?? { kind: "valor", value: RECORDS }, signal);
    },
    settings: (subject, signal) => {
      calls.push({ op: "settings", subject, signal });
      return respond(options.settings ?? { kind: "valor", value: { found: true, settings: { analysisHistory: true, jobIdentity: false } } }, signal);
    },
    setAnalysisHistory: (subject, enabled, signal) => {
      calls.push({ op: "setAnalysisHistory", subject, signal, enabled });
      return respond(options.change ?? { kind: "valor", value: { done: true, result: enabled ? "ligado" : "desligado" } }, signal);
    },
    setJobIdentity: (subject, enabled, signal) => {
      calls.push({ op: "setJobIdentity", subject, signal, enabled });
      return respond(options.change ?? { kind: "valor", value: { done: true, result: enabled ? "ligado" : "desligado" } }, signal);
    },
    // O histórico no portal tem o teste próprio (account-analyses.test.ts).
    analysesPage: () => Promise.resolve({ found: false, unavailable: true }),
    analysesByIds: () => Promise.resolve({ found: false, unavailable: true }),
    analysisScores: () => Promise.resolve({ found: false, unavailable: true }),
  };
  const lookups: AccountSubject[] = [];
  const lookup = options.lookup ?? { found: true, criteria: criteria() };
  const reader: CriteriaReader = {
    load: (subject) => {
      lookups.push(subject);
      if (lookup === "lanca") throw new Error("critérios fora do ar");
      return lookup === "rejeita" ? Promise.reject(new Error("critérios fora do ar")) : Promise.resolve(lookup);
    },
  };
  const identityReads: { readonly accessToken: string; readonly signal: AbortSignal }[] = [];
  const identity: AccountIdentityReader = {
    read: (accessToken, signal) => {
      identityReads.push({ accessToken, signal });
      return respond(options.identity ?? { kind: "valor", value: { ok: true, identity: IDENTITY } }, signal);
    },
  };
  const service = new AccountService({
    store,
    criteria: reader,
    identity,
    clock,
    now: options.now ?? (() => NOW),
    ...(options.telemetry === undefined ? {} : { telemetry: options.telemetry }),
  });
  return { clock, calls, lookups, identityReads, service };
}

const BAD_SUBJECTS: ReadonlyArray<readonly [string, unknown]> = [
  ["userId que não é UUID", { userId: "x", accessToken: TEST_TOKEN }],
  ["token sem as três partes", { userId: USER, accessToken: "a.b" }],
  ["token acima do teto", { userId: USER, accessToken: `a.b.${"c".repeat(ACCOUNT_SERVICE_POLICY.accessTokenMaxChars)}` }],
  ["chave a mais", { ...SUBJECT, alvo: "outro" }],
  ["sem token", { userId: USER }],
  ["nulo", null],
];

describe("política (ADR-029 D3)", () => {
  test("prazos de 2 s e o teto do token do contrato", () => {
    expect(ACCOUNT_SERVICE_POLICY).toEqual({
      deleteTimeoutMs: 2_000,
      identityTimeoutMs: 1_500,
      recordsTimeoutMs: 10_000,
      settingsTimeoutMs: 2_000,
      historyTimeoutMs: 2_000,
      analysesTimeoutMs: 5_000,
      summaryTimeoutMs: 2_500,
      pairTimeoutMs: 2_500,
      accessTokenMaxChars: 8_192,
    });
  });
});

describe("delete", () => {
  test.each([
    ["excluida", "excluida"],
    ["ja_excluida", "excluida"],
    ["login_antigo", "login_antigo"],
  ] as const)("a palavra %s do banco vira %s", async (result, outcome) => {
    const { clock, service, calls } = harness({ deletion: { kind: "valor", value: { done: true, result } } });
    expect(await clock.run(service.delete(SUBJECT))).toBe(outcome);
    expect(calls.map((call) => call.op)).toEqual(["deleteOwn"]);
    expect(calls[0]?.subject).toEqual(SUBJECT);
    // A porta recebe o valor reparseado, nunca o objeto de quem chama, e sempre um signal do próprio serviço.
    expect(calls[0]?.subject).not.toBe(SUBJECT);
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  test.each(BAD_SUBJECTS)("entrada inválida (%s): indisponível sem tocar na porta", async (_caso, subject) => {
    const { clock, service, calls } = harness();
    expect(await clock.run(service.delete(subject as AccountSubject))).toBe("indisponivel");
    expect(calls).toHaveLength(0);
  });

  test.each<[string, Behavior]>([
    ["a porta lança", { kind: "lanca" }],
    ["a porta rejeita", { kind: "rejeita" }],
    ["a porta trava", { kind: "trava" }],
    ["a porta rejeita depois do prazo", { kind: "rejeita_tarde", latencyMs: 5_000 }],
    ["a falha declarada", { kind: "valor", value: { done: false, unavailable: true } }],
    ["palavra fora da lista", { kind: "valor", value: { done: true, result: "ok" } }],
    ["sem o resultado", { kind: "valor", value: { done: true } }],
    ["chave a mais", { kind: "valor", value: { done: true, result: "excluida", linhas: 3 } }],
    ["done que não é booleano", { kind: "valor", value: { done: "true", result: "excluida" } }],
    ["nulo", { kind: "valor", value: null }],
    ["a palavra solta", { kind: "valor", value: "excluida" }],
  ])("%s: indisponível, uma chamada só", async (_caso, deletion) => {
    const { clock, service, calls } = harness({ deletion });
    expect(await clock.run(service.delete(SUBJECT))).toBe("indisponivel");
    expect(calls).toHaveLength(1);
  });

  test("o prazo: 1 ms antes ainda vale; no prazo, indisponível, e a porta é abortada", async () => {
    const value = { done: true, result: "excluida" };
    const early = harness({ deletion: { kind: "valor", value, latencyMs: ACCOUNT_SERVICE_POLICY.deleteTimeoutMs - 1 } });
    expect(await early.clock.run(early.service.delete(SUBJECT))).toBe("excluida");
    const late = harness({ deletion: { kind: "valor", value, latencyMs: ACCOUNT_SERVICE_POLICY.deleteTimeoutMs } });
    expect(await late.clock.run(late.service.delete(SUBJECT))).toBe("indisponivel");
    expect(late.calls[0]?.signal?.aborted).toBe(true);
  });

  test("a exclusão não lê critérios nem listas", async () => {
    const { clock, service, calls, lookups } = harness();
    await clock.run(service.delete(SUBJECT));
    expect(calls.map((call) => call.op)).toEqual(["deleteOwn"]);
    expect(lookups).toHaveLength(0);
  });
});

describe("export", () => {
  test("o documento inteiro: critérios com a pretensão, as duas listas e as marcas de corte, reparseado pelo contrato", async () => {
    const value = criteria({ salary: { minimum: 9_000, currency: "BRL", period: "mes", importance: { level: "obrigatorio" } } });
    const { clock, service, calls, lookups, identityReads } = harness({ lookup: { found: true, criteria: value } });
    const outcome = await clock.run(service.export(SUBJECT));
    expect(outcome).toEqual({
      ok: true,
      document: {
        schemaVersion: 2,
        exportedAt: "2026-11-15T12:00:00.000Z",
        identity: IDENTITY,
        criteria: value,
        analyses: [{ ...analysis, ...NO_IDENTITY }],
        analysesTruncated: false,
        feedback: [feedback],
        feedbackTruncated: true,
      },
    });
    expect(outcome.ok && AccountExportSchema.safeParse(outcome.document).success).toBe(true);
    expect(calls.map((call) => call.op)).toEqual(["records"]);
    expect(lookups).toEqual([SUBJECT]);
    expect(calls[0]?.subject).not.toBe(SUBJECT);
    // A identidade com o Bearer do próprio usuário (P-1), num signal abortado no fim.
    expect(identityReads.map((read) => read.accessToken)).toEqual([SUBJECT.accessToken]);
    expect(identityReads[0]?.signal.aborted).toBe(true);
  });

  test.each<[string, Behavior]>([
    ["leitura que não deu", { kind: "valor", value: { ok: false } }],
    ["leitura que lança", { kind: "lanca" }],
    ["leitura que rejeita", { kind: "rejeita" }],
    ["leitura que devolve lixo", { kind: "valor", value: "ok" }],
    ["o nome do IdP a mais", { kind: "valor", value: { ok: true, identity: { ...IDENTITY, name: "Pessoa" } } }],
    ["o provedor cru", { kind: "valor", value: { ok: true, identity: { ...IDENTITY, providers: ["gitlab"] } } }],
    ["o e-mail fora da forma", { kind: "valor", value: { ok: true, identity: { ...IDENTITY, email: "nao-e-email" } } }],
  ])("a identidade que falha derruba a exportação inteira, sem arquivo parcial (P-3): %s", async (_caso, identity) => {
    const { clock, service } = harness({ identity });
    expect(await clock.run(service.export(SUBJECT))).toEqual(EXPORT_UNAVAILABLE);
  });

  test("a identidade que trava: indisponível aos 1.500 ms do prazo próprio, com o signal abortado", async () => {
    const { clock, service, identityReads } = harness({ identity: { kind: "trava" } });
    const start = clock.nowMs();
    expect(await clock.run(service.export(SUBJECT))).toEqual(EXPORT_UNAVAILABLE);
    expect(clock.nowMs() - start).toBe(ACCOUNT_SERVICE_POLICY.identityTimeoutMs);
    expect(identityReads[0]?.signal.aborted).toBe(true);
  });

  test.each([
    ["found: false", { found: false }],
    ["found: false com unavailable: false", { found: false, unavailable: false }],
  ] as const)("quem nunca salvou critérios (%s): criteria null, e o resto sai", async (_caso, lookup) => {
    const { clock, service } = harness({ lookup });
    const outcome = await clock.run(service.export(SUBJECT));
    expect(outcome.ok && outcome.document.criteria).toBeNull();
    expect(outcome.ok && outcome.document.analyses).toEqual([{ ...analysis, ...NO_IDENTITY }]);
  });

  test.each(BAD_SUBJECTS)("entrada inválida (%s): nada sai, sem tocar em porta nenhuma", async (_caso, subject) => {
    const { clock, service, calls, lookups } = harness();
    expect(await clock.run(service.export(subject as AccountSubject))).toEqual(EXPORT_UNAVAILABLE);
    expect(calls).toHaveLength(0);
    expect(lookups).toHaveLength(0);
  });

  test.each<[string, NonNullable<HarnessOptions["lookup"]>]>([
    ["os critérios indisponíveis", { found: false, unavailable: true }],
    ["a porta dos critérios rejeita", "rejeita"],
    ["a porta dos critérios lança", "lanca"],
  ])("%s: nada sai (nunca um arquivo sem os critérios parecendo completo)", async (_caso, lookup) => {
    const { clock, service } = harness({ lookup });
    expect(await clock.run(service.export(SUBJECT))).toEqual(EXPORT_UNAVAILABLE);
  });

  test.each<[string, Behavior]>([
    ["as listas lançam", { kind: "lanca" }],
    ["as listas rejeitam", { kind: "rejeita" }],
    ["as listas travam", { kind: "trava" }],
    ["as listas rejeitam depois do prazo", { kind: "rejeita_tarde", latencyMs: 5_000 }],
    ["a falha declarada", { kind: "valor", value: { found: false, unavailable: true } }],
    ["linha fora do contrato", { kind: "valor", value: { ...RECORDS, analyses: [{ ...analysis, score: 101 }] } }],
    ["o dono numa linha", { kind: "valor", value: { ...RECORDS, feedback: [{ ...feedback, userId: USER }] } }],
    ["sem a marca de corte", { kind: "valor", value: { found: true, analyses: [], feedback: [], feedbackTruncated: false } }],
    ["chave a mais", { kind: "valor", value: { ...RECORDS, email: "x@exemplo.invalid" } }],
    ["lista acima do teto", { kind: "valor", value: { ...RECORDS, analyses: Array.from({ length: ACCOUNT_EXPORT_MAX_ROWS + 1 }, () => analysis) } }],
    ["nulo", { kind: "valor", value: null }],
  ])("%s: nada sai", async (_caso, records) => {
    const { clock, service } = harness({ records });
    expect(await clock.run(service.export(SUBJECT))).toEqual(EXPORT_UNAVAILABLE);
  });

  test("o prazo das listas: 1 ms antes ainda vale; no prazo, nada sai, e a porta é abortada", async () => {
    const early = harness({ records: { kind: "valor", value: RECORDS, latencyMs: ACCOUNT_SERVICE_POLICY.recordsTimeoutMs - 1 } });
    expect((await early.clock.run(early.service.export(SUBJECT))).ok).toBe(true);
    const late = harness({ records: { kind: "valor", value: RECORDS, latencyMs: ACCOUNT_SERVICE_POLICY.recordsTimeoutMs } });
    expect(await late.clock.run(late.service.export(SUBJECT))).toEqual(EXPORT_UNAVAILABLE);
    expect(late.calls[0]?.signal?.aborted).toBe(true);
  });

  test("o teto exato de 500 linhas passa", async () => {
    const full = { ...RECORDS, analyses: Array.from({ length: ACCOUNT_EXPORT_MAX_ROWS }, () => analysis), analysesTruncated: true };
    const { clock, service } = harness({ records: { kind: "valor", value: full } });
    const outcome = await clock.run(service.export(SUBJECT));
    expect(outcome.ok && outcome.document.analyses).toHaveLength(ACCOUNT_EXPORT_MAX_ROWS);
    expect(outcome.ok && outcome.document.analysesTruncated).toBe(true);
  });

  test.each([
    ["relógio inválido", () => Number.NaN],
    ["relógio que lança", () => { throw new Error("relógio"); }],
  ])("%s: nada sai", async (_caso, now) => {
    const { clock, service } = harness({ now });
    expect(await clock.run(service.export(SUBJECT))).toEqual(EXPORT_UNAVAILABLE);
  });

  test("critérios fora do contrato vindos da porta: nada sai", async () => {
    const broken = { found: true, criteria: { ...criteria(), salary: { minimum: -1 } } } as unknown as CriteriaLookup;
    const { clock, service } = harness({ lookup: broken });
    expect(await clock.run(service.export(SUBJECT))).toEqual(EXPORT_UNAVAILABLE);
  });
});

describe("settings (ADR-031 §7.2 D6.5)", () => {
  test.each([true, false])("a opção %s volta revalidada, por uma chamada só com o signal do serviço", async (analysisHistory) => {
    const { clock, service, calls } = harness({ settings: { kind: "valor", value: { found: true, settings: { analysisHistory, jobIdentity: false } } } });
    expect(await clock.run(service.settings(SUBJECT))).toEqual({ ok: true, settings: { analysisHistory, jobIdentity: false } });
    expect(calls.map((call) => call.op)).toEqual(["settings"]);
    expect(calls[0]?.subject).toEqual(SUBJECT);
    expect(calls[0]?.subject).not.toBe(SUBJECT);
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  test.each(BAD_SUBJECTS)("entrada inválida (%s): indisponível sem tocar na porta", async (_caso, subject) => {
    const { clock, service, calls } = harness();
    expect(await clock.run(service.settings(subject as AccountSubject))).toEqual({ ok: false });
    expect(calls).toHaveLength(0);
  });

  test.each<[string, Behavior]>([
    ["a porta lança", { kind: "lanca" }],
    ["a porta rejeita", { kind: "rejeita" }],
    ["a porta trava", { kind: "trava" }],
    ["a porta rejeita depois do prazo", { kind: "rejeita_tarde", latencyMs: 5_000 }],
    ["a falha declarada", { kind: "valor", value: { found: false, unavailable: true } }],
    ["texto no lugar do booleano", { kind: "valor", value: { found: true, settings: { analysisHistory: "true" } } }],
    ["chave a mais", { kind: "valor", value: { found: true, settings: { analysisHistory: true, jobIdentity: false }, userId: USER } }],
    ["opção a mais", { kind: "valor", value: { found: true, settings: { analysisHistory: true, outra: true } } }],
    ["nulo", { kind: "valor", value: null }],
  ])("%s: indisponível, nunca a opção desligada", async (_caso, settings) => {
    const { clock, service } = harness({ settings });
    expect(await clock.run(service.settings(SUBJECT))).toEqual({ ok: false });
  });

  test("o prazo: 1 ms antes ainda vale; no prazo, indisponível, e a porta é abortada", async () => {
    const value = { found: true, settings: { analysisHistory: true, jobIdentity: false } };
    const early = harness({ settings: { kind: "valor", value, latencyMs: ACCOUNT_SERVICE_POLICY.settingsTimeoutMs - 1 } });
    expect(await early.clock.run(early.service.settings(SUBJECT))).toEqual({ ok: true, settings: { analysisHistory: true, jobIdentity: false } });
    const late = harness({ settings: { kind: "valor", value, latencyMs: ACCOUNT_SERVICE_POLICY.settingsTimeoutMs } });
    expect(await late.clock.run(late.service.settings(SUBJECT))).toEqual({ ok: false });
    expect(late.calls[0]?.signal?.aborted).toBe(true);
  });
});

describe.each(["setAnalysisHistory", "setJobIdentity"] as const)("%s (ADR-031 §7.2 D6.2 e D6.5; ADR-037 D-37-3 A)", (option) => {
  test.each([
    [true, "ligado"],
    [false, "desligado"],
  ] as const)("%s → %s, com o booleano chegando à porta", async (enabled, outcome) => {
    const { clock, service, calls } = harness();
    expect(await clock.run(service[option](SUBJECT, enabled))).toBe(outcome);
    expect(calls.map((call) => [call.op, call.enabled])).toEqual([[option, enabled]]);
    expect(calls[0]?.subject).not.toBe(SUBJECT);
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  test.each(BAD_SUBJECTS)("entrada inválida (%s): indisponível sem tocar na porta", async (_caso, subject) => {
    const { clock, service, calls } = harness();
    expect(await clock.run(service[option](subject as AccountSubject, false))).toBe("indisponivel");
    expect(calls).toHaveLength(0);
  });

  test.each([["texto", "false"], ["número", 0], ["nulo", null], ["indefinido", undefined]])(
    "opção que não é booleana (%s): indisponível sem tocar na porta (desligar apaga)",
    async (_caso, enabled) => {
      const { clock, service, calls } = harness();
      expect(await clock.run(service[option](SUBJECT, enabled as unknown as boolean))).toBe("indisponivel");
      expect(calls).toHaveLength(0);
    },
  );

  test.each<[string, boolean, Behavior]>([
    ["a porta lança", false, { kind: "lanca" }],
    ["a porta rejeita", false, { kind: "rejeita" }],
    ["a porta trava", false, { kind: "trava" }],
    ["a porta rejeita depois do prazo", false, { kind: "rejeita_tarde", latencyMs: 5_000 }],
    ["a falha declarada", false, { kind: "valor", value: { done: false, unavailable: true } }],
    ["desligar com a palavra ligado", false, { kind: "valor", value: { done: true, result: "ligado" } }],
    ["ligar com a palavra desligado", true, { kind: "valor", value: { done: true, result: "desligado" } }],
    ["palavra fora da lista", false, { kind: "valor", value: { done: true, result: "apagado" } }],
    ["chave a mais", false, { kind: "valor", value: { done: true, result: "desligado", linhas: 3 } }],
    ["a palavra solta", false, { kind: "valor", value: "desligado" }],
  ])("%s: indisponível, uma chamada só", async (_caso, enabled, change) => {
    const { clock, service, calls } = harness({ change });
    expect(await clock.run(service[option](SUBJECT, enabled))).toBe("indisponivel");
    expect(calls).toHaveLength(1);
  });

  test("o prazo: 1 ms antes ainda vale; no prazo, indisponível, e a porta é abortada", async () => {
    const value = { done: true, result: "desligado" };
    const early = harness({ change: { kind: "valor", value, latencyMs: ACCOUNT_SERVICE_POLICY.historyTimeoutMs - 1 } });
    expect(await early.clock.run(early.service[option](SUBJECT, false))).toBe("desligado");
    const late = harness({ change: { kind: "valor", value, latencyMs: ACCOUNT_SERVICE_POLICY.historyTimeoutMs } });
    expect(await late.clock.run(late.service[option](SUBJECT, false))).toBe("indisponivel");
    expect(late.calls[0]?.signal?.aborted).toBe(true);
  });
});

describe("o evento `account` na telemetria (F1-PORTAL-05 P4; ADR-029 §7)", () => {
  const counted = (options: HarnessOptions = {}, fails = false) => {
    const events: TelemetryEvent[] = [];
    const telemetry: Telemetry = {
      record: (event) => {
        if (fails) throw new Error("telemetria fora do ar");
        events.push(event);
      },
    };
    return { ...harness({ ...options, telemetry }), events };
  };

  test("exportar: ok com o documento; indisponível quando a identidade falha", async () => {
    const ok = counted();
    await ok.clock.run(ok.service.export(SUBJECT));
    expect(ok.events).toStrictEqual([{ kind: "account", operation: "exportar", result: "ok" }]);
    const failed = counted({ identity: { kind: "valor", value: { ok: false } } });
    await failed.clock.run(failed.service.export(SUBJECT));
    expect(failed.events).toStrictEqual([{ kind: "account", operation: "exportar", result: "indisponivel" }]);
  });

  test.each<[string, Behavior, string]>([
    ["excluída", { kind: "valor", value: { done: true, result: "excluida" } }, "ok"],
    ["já excluída (conta como excluída)", { kind: "valor", value: { done: true, result: "ja_excluida" } }, "ok"],
    ["login antigo", { kind: "valor", value: { done: true, result: "login_antigo" } }, "recusado"],
    ["banco fora", { kind: "rejeita" }, "indisponivel"],
  ])("excluir (%s): %s", async (_caso, deletion, result) => {
    const { clock, service, events } = counted({ deletion });
    await clock.run(service.delete(SUBJECT));
    expect(events).toStrictEqual([{ kind: "account", operation: "excluir", result }]);
  });

  test.each<[boolean, Behavior | undefined, string, string]>([
    [true, undefined, "historico_ligar", "ok"],
    [false, undefined, "historico_desligar", "ok"],
    [true, { kind: "rejeita" }, "historico_ligar", "indisponivel"],
    [false, { kind: "valor", value: { done: true, result: "ligado" } }, "historico_desligar", "indisponivel"],
  ])("a opção do histórico (%s): %s, %s", async (enabled, change, operation, result) => {
    const { clock, service, events } = counted(change === undefined ? {} : { change });
    await clock.run(service.setAnalysisHistory(SUBJECT, enabled));
    expect(events).toStrictEqual([{ kind: "account", operation, result }]);
  });

  test.each<[boolean, Behavior | undefined, string, string]>([
    [true, undefined, "identificacao_ligar", "ok"],
    [false, undefined, "identificacao_desligar", "ok"],
    [true, { kind: "rejeita" }, "identificacao_ligar", "indisponivel"],
    [false, { kind: "valor", value: { done: true, result: "ligado" } }, "identificacao_desligar", "indisponivel"],
  ])("a opção da identificação (%s): %s, %s", async (enabled, change, operation, result) => {
    const { clock, service, events } = counted(change === undefined ? {} : { change });
    await clock.run(service.setJobIdentity(SUBJECT, enabled));
    expect(events).toStrictEqual([{ kind: "account", operation, result }]);
  });

  test("a leitura da opção e a página do histórico não contam (são leituras curtas, não operações da conta)", async () => {
    const { clock, service, events } = counted();
    await clock.run(service.settings(SUBJECT));
    expect(events).toEqual([]);
  });

  test("a telemetria que lança não muda nenhum resultado", async () => {
    const { clock, service } = counted({}, true);
    expect((await clock.run(service.export(SUBJECT))).ok).toBe(true);
    expect(await clock.run(service.delete(SUBJECT))).toBe("excluida");
    expect(await clock.run(service.setAnalysisHistory(SUBJECT, true))).toBe("ligado");
  });

  test("nenhum identificador no evento: o sub, o token e o e-mail não aparecem (P-6)", async () => {
    const { clock, service, events } = counted();
    await clock.run(service.export(SUBJECT));
    await clock.run(service.delete(SUBJECT));
    const text = JSON.stringify(events);
    for (const canary of [SUBJECT.userId, SUBJECT.accessToken, IDENTITY.email]) expect(text).not.toContain(canary);
    expect(JSON.stringify([SUBJECT.userId])).toContain(SUBJECT.userId);
  });
});
