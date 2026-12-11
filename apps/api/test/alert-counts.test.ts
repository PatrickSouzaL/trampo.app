// B4 da Fase 2 (emendas das sessões 46 e 47 ao ADR-010): o campo `alerta` da linha `telemetria_resumo` leva os números
// do intervalo (desde a linha anterior, ou desde o boot), só inteiros, e os filtros das duas métricas baseadas em log do
// runbook alertas-observabilidade §2 são presos aqui contra a linha real: o resumo real, o gancho real e a lista fechada
// real do log. O avaliador abaixo entende só o que os filtros usam (comparação de texto e numérica, unidas por AND),
// como a linguagem de consulta do Cloud Logging documenta (os campos ausentes nunca casam).
import { describe, expect, test } from "vitest";

import { llmExtractionEvent, type ExtractionOutcome, type TelemetryEvent } from "../src/application/index.js";
import type { Clock } from "../src/application/ports/clock.js";
import { InMemoryTelemetry } from "../src/infrastructure/telemetry/in-memory-telemetry.js";
import {
  ALERT_FALLBACK_PERMIL_MIN,
  ALERT_LOG_FILTERS,
  ALERT_MIN_ANALYSES,
  NO_ALERT_TOTALS,
  alertInterval,
  alertTotals,
} from "../src/presentation/logging/alert-counts.js";
import { enforceLogAllowlist } from "../src/presentation/logging/log-policy.js";
import { createTelemetrySummaryHook } from "../src/presentation/logging/telemetry-summary.js";

const MINUTE = 60_000;
const ROUTES: ReadonlySet<string> = new Set(["/health"]);

class ManualClock implements Clock {
  constructor(public now = 1_000_000) {}
  nowMs(): number {
    return this.now;
  }
  sleep(): Promise<void> {
    return Promise.resolve();
  }
}

const analysis = (platform: "linkedin" | "gupy", decisionPath: "extracao_llm" | "fallback_deterministico"): TelemetryEvent => ({
  kind: "analysis",
  platform,
  mode: "auto",
  rule: "R1",
  decisionPath,
  acceptEligible: true,
  cache: "ausente",
  injectionLevel: "baixa",
  warnings: [],
  durationMs: 10,
});

const failedExtraction = (reason: "cota_esgotada" | "circuito_aberto" | "timeout"): TelemetryEvent =>
  llmExtractionEvent(
    { ok: false, reason, trail: [{ provider: "groq", outcome: reason, called: reason === "timeout" }] } as unknown as ExtractionOutcome,
    { platform: "gupy", latencyMs: 10 },
  );

/** As linhas que o gancho real escreve, passadas pela lista fechada real do log, como o Cloud Logging as recebe. */
function linesOf(steps: readonly (readonly TelemetryEvent[])[]): Record<string, unknown>[] {
  const telemetry = new InMemoryTelemetry();
  const clock = new ManualClock();
  const out: Record<string, unknown>[] = [];
  const request = {
    log: {
      info: (fields: unknown, msg: string) =>
        out.push(JSON.parse(enforceLogAllowlist(JSON.stringify({ level: 30, msg, ...(fields as object) }), ROUTES)) as Record<string, unknown>),
    },
  };
  const hook = createTelemetrySummaryHook({ source: telemetry, clock });
  for (const events of steps) {
    for (const event of events) telemetry.record(event);
    clock.now += 15 * MINUTE;
    hook(request);
  }
  expect(telemetry.droppedEvents).toBe(0);
  return out;
}

/** O avaliador mínimo: `jsonPayload.<caminho> <op> <valor>` unidos por AND; um campo ausente não casa. */
function matches(filter: string, jsonPayload: Record<string, unknown>): boolean {
  return filter.split(" AND ").every((clause) => {
    const parsed = /^jsonPayload\.([a-z_.]+) (=|>|>=) (.+)$/.exec(clause);
    if (parsed === null) throw new Error(`cláusula fora do avaliador: ${clause}`);
    const [, path, op, raw] = parsed as unknown as [string, string, string, string];
    const value = path.split(".").reduce<unknown>((node, key) => (typeof node === "object" && node !== null ? (node as Record<string, unknown>)[key] : undefined), jsonPayload);
    if (value === undefined) return false;
    if (op === "=") return value === JSON.parse(raw);
    if (typeof value !== "number") return false;
    return op === ">" ? value > Number(raw) : value >= Number(raw);
  });
}

describe("os totais lidos do resumo (as chaves reais do counterSummary)", () => {
  test("análises, fallback e cota ou circuito, somados por todas as séries", () => {
    const telemetry = new InMemoryTelemetry();
    for (const event of [
      analysis("linkedin", "extracao_llm"),
      analysis("gupy", "fallback_deterministico"),
      analysis("linkedin", "fallback_deterministico"),
      failedExtraction("cota_esgotada"),
      failedExtraction("circuito_aberto"),
      failedExtraction("timeout"),
    ]) {
      telemetry.record(event);
    }
    expect(alertTotals(telemetry.counterSummary())).toEqual({ analises: 3, fallback: 2, cotaOuCircuito: 2 });
    expect(alertTotals({})).toEqual(NO_ALERT_TOTALS);
  });

  test("só a métrica e o rótulo exatos contam: prefixo parecido, outro rótulo ou outro valor não", () => {
    expect(
      alertTotals({
        "analysis_total_x{decision_path=fallback_deterministico}": 50,
        segredo_total: 50,
        "analysis_warning_total{platform=gupy,warning=decisao_sem_ia}": 50,
        "analysis_total{decision_path=fallback_deterministico_x,mode=auto,platform=gupy,rule=R1}": 7,
        "llm_extraction_total{outcome=cota_esgotada,platform=gupy,provider=nenhum}": 50,
        "llm_provider_step_total{called=nao,outcome=cota_esgotada_x,provider=groq}": 50,
        "llm_provider_step_total{called=nao,outcome=circuito_aberto,provider=groq}": 4,
        "analysis_total{decision_path=fallback_deterministico,mode=auto,platform=gupy,rule=R1}": 3,
      }),
    ).toEqual({ analises: 10, fallback: 3, cotaOuCircuito: 4 });
  });
});

describe("o intervalo (a diferença para a linha anterior)", () => {
  test("a diferença dos totais e a fração do fallback em milésimos, arredondada para baixo", () => {
    expect(alertInterval({ analises: 13, fallback: 5, cotaOuCircuito: 2 }, { analises: 10, fallback: 4, cotaOuCircuito: 2 })).toEqual({
      analises: 3,
      fallback: 1,
      fallback_permil: 333,
      cota_ou_circuito: 0,
    });
    expect(alertInterval({ analises: 7, fallback: 7, cotaOuCircuito: 1 }, NO_ALERT_TOTALS)).toEqual({ analises: 7, fallback: 7, fallback_permil: 1000, cota_ou_circuito: 1 });
  });

  test("o fallback nunca passa das análises do intervalo (a lista fechada recusaria a linha)", () => {
    expect(alertInterval({ analises: 1, fallback: 5, cotaOuCircuito: 0 }, NO_ALERT_TOTALS)).toEqual({ analises: 1, fallback: 1, fallback_permil: 1000, cota_ou_circuito: 0 });
  });

  test("sem análise no intervalo, a fração é zero; um total que diminuiu vira zero, nunca negativo", () => {
    expect(alertInterval(NO_ALERT_TOTALS, NO_ALERT_TOTALS)).toEqual({ analises: 0, fallback: 0, fallback_permil: 0, cota_ou_circuito: 0 });
    expect(alertInterval({ analises: 1, fallback: 0, cotaOuCircuito: 0 }, { analises: 5, fallback: 3, cotaOuCircuito: 9 })).toEqual({
      analises: 0,
      fallback: 0,
      fallback_permil: 0,
      cota_ou_circuito: 0,
    });
  });
});

describe("o campo alerta na linha real (o gancho e a lista fechada do log)", () => {
  test("cada linha leva o intervalo dela, não o acumulado desde o boot", () => {
    const [first, second, third] = linesOf([
      [analysis("gupy", "fallback_deterministico"), analysis("linkedin", "extracao_llm"), failedExtraction("cota_esgotada")],
      [analysis("gupy", "extracao_llm")],
      [],
    ]);
    expect(first?.["alerta"]).toEqual({ analises: 2, fallback: 1, fallback_permil: 500, cota_ou_circuito: 1 });
    expect(second?.["alerta"]).toEqual({ analises: 1, fallback: 0, fallback_permil: 0, cota_ou_circuito: 0 });
    expect(third?.["alerta"]).toEqual({ analises: 0, fallback: 0, fallback_permil: 0, cota_ou_circuito: 0 });
    // O resumo continua acumulado (ADR-010 D6).
    expect((third?.["resumo"] as Record<string, number>)["analysis_total{decision_path=extracao_llm,mode=auto,platform=gupy,rule=R1}"]).toBe(1);
  });

  test.each<[string, unknown]>([
    ["chave a mais", { analises: 1, fallback: 0, fallback_permil: 0, cota_ou_circuito: 0, sub: 1 }],
    ["chave a menos", { analises: 1, fallback: 0, fallback_permil: 0 }],
    ["texto", { analises: "1", fallback: 0, fallback_permil: 0, cota_ou_circuito: 0 }],
    ["negativo", { analises: 1, fallback: -1, fallback_permil: 0, cota_ou_circuito: 0 }],
    ["fracionário", { analises: 1.5, fallback: 0, fallback_permil: 0, cota_ou_circuito: 0 }],
    ["milésimos acima de 1000", { analises: 1, fallback: 1, fallback_permil: 1001, cota_ou_circuito: 0 }],
    ["fallback acima das análises", { analises: 1, fallback: 2, fallback_permil: 1000, cota_ou_circuito: 0 }],
    ["o sub como valor", { analises: "6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f", fallback: 0, fallback_permil: 0, cota_ou_circuito: 0 }],
    ["não é objeto", [1, 0, 0, 0]],
    ["nulo", null],
  ])("a lista fechada derruba o alerta fora da forma (%s)", (_name, alerta) => {
    const line = JSON.parse(enforceLogAllowlist(JSON.stringify({ level: 30, msg: "telemetria_resumo", alerta }), ROUTES)) as Record<string, unknown>;
    expect(line).not.toHaveProperty("alerta");
  });

  test("a forma conforme passa intacta", () => {
    const alerta = { analises: 9, fallback: 3, fallback_permil: 333, cota_ou_circuito: 2 };
    const line = JSON.parse(enforceLogAllowlist(JSON.stringify({ level: 30, msg: "telemetria_resumo", alerta }), ROUTES)) as Record<string, unknown>;
    expect(line["alerta"]).toEqual(alerta);
  });
});

describe("os filtros do runbook (alertas-observabilidade §2) contra a linha real", () => {
  test("os textos exatos, com os limiares das constantes", () => {
    expect(ALERT_MIN_ANALYSES).toBe(5);
    expect(ALERT_FALLBACK_PERMIL_MIN).toBe(200);
    expect(ALERT_LOG_FILTERS).toEqual({
      cota_ou_circuito: 'jsonPayload.msg = "telemetria_resumo" AND jsonPayload.alerta.cota_ou_circuito > 0',
      fallback: 'jsonPayload.msg = "telemetria_resumo" AND jsonPayload.alerta.analises >= 5 AND jsonPayload.alerta.fallback_permil >= 200',
    });
  });

  test("o filtro de cota ou circuito casa só a linha do intervalo com o evento", () => {
    const lines = linesOf([[failedExtraction("circuito_aberto")], [analysis("gupy", "extracao_llm")], [failedExtraction("timeout")]]);
    expect(lines.map((line) => matches(ALERT_LOG_FILTERS.cota_ou_circuito, line))).toEqual([true, false, false]);
  });

  test("o filtro do fallback casa só o intervalo com 5 análises ou mais e 20% ou mais de fallback", () => {
    const many = (fallback: number, total: number): TelemetryEvent[] =>
      Array.from({ length: total }, (_, i) => analysis("linkedin", i < fallback ? "fallback_deterministico" : "extracao_llm"));
    const lines = linesOf([many(1, 5), many(1, 6), many(4, 4), many(0, 9)]);
    expect(lines.map((line) => line["alerta"])).toEqual([
      { analises: 5, fallback: 1, fallback_permil: 200, cota_ou_circuito: 0 },
      { analises: 6, fallback: 1, fallback_permil: 166, cota_ou_circuito: 0 },
      { analises: 4, fallback: 4, fallback_permil: 1000, cota_ou_circuito: 0 },
      { analises: 9, fallback: 0, fallback_permil: 0, cota_ou_circuito: 0 },
    ]);
    expect(lines.map((line) => matches(ALERT_LOG_FILTERS.fallback, line))).toEqual([true, false, false, false]);
  });

  test("controle positivo do avaliador: outra mensagem, o campo ausente e a cláusula desconhecida", () => {
    expect(matches(ALERT_LOG_FILTERS.cota_ou_circuito, { msg: "requisicao_concluida", alerta: { cota_ou_circuito: 3 } })).toBe(false);
    expect(matches(ALERT_LOG_FILTERS.cota_ou_circuito, { msg: "telemetria_resumo" })).toBe(false);
    expect(matches(ALERT_LOG_FILTERS.cota_ou_circuito, { msg: "telemetria_resumo", alerta: { cota_ou_circuito: "3" } })).toBe(false);
    expect(matches(ALERT_LOG_FILTERS.cota_ou_circuito, { msg: "telemetria_resumo", alerta: { cota_ou_circuito: 3 } })).toBe(true);
    expect(() => matches('jsonPayload.resumo:"cota_esgotada"', {})).toThrow("cláusula fora do avaliador");
  });
});
