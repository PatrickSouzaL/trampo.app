// F1-OBS-03 (S-5b; ADR-030 §8.2 D6 e §8.3 condições 13 e 16; ADR-010 D6): o resumo de telemetria sai numa linha
// `telemetria_resumo` no fim de um pedido (onResponse) quando passaram 15 minutos desde a última, pelo relógio
// injetado. Nenhum timer novo no processo (no Cloud Run, a CPU só existe durante o pedido, F14). A linha leva só os
// contadores do catálogo, com rótulos de cardinalidade fechada, e a lista fechada do log confere a forma de novo.
import { afterEach, describe, expect, test, vi } from "vitest";

import { authEvent, llmExtractionEvent, type ExtractionOutcome } from "../src/application/index.js";
import type { Clock } from "../src/application/ports/clock.js";
import { InMemoryTelemetry } from "../src/infrastructure/telemetry/in-memory-telemetry.js";
import { buildApp } from "../src/presentation/build-app.js";
import { enforceLogAllowlist } from "../src/presentation/logging/log-policy.js";
import {
  TELEMETRY_SUMMARY_INTERVAL_MS,
  createTelemetrySummaryHook,
  type CounterSummarySource,
} from "../src/presentation/logging/telemetry-summary.js";
import { acceptAll } from "./auth-fakes.js";
import { openLimits } from "./limit-fakes.js";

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

const okExtraction = () =>
  llmExtractionEvent(
    {
      ok: true,
      provider: "groq",
      model: "openai/gpt-oss-20b",
      usage: { inputTokens: 1_000, outputTokens: 200 },
      sanitization: { offEnumItemsRemoved: 0, absentValuesNormalized: 0, stackOverlapsResolved: 0 },
      trail: [{ provider: "groq", outcome: "ok", called: true }],
    } as unknown as ExtractionOutcome,
    { platform: "linkedin", latencyMs: 800 },
  );

function populated(): InMemoryTelemetry {
  const telemetry = new InMemoryTelemetry();
  telemetry.record(okExtraction());
  telemetry.record(okExtraction());
  telemetry.record(authEvent("troca", "ok"));
  telemetry.record(authEvent("renovacao", "recusado"));
  return telemetry;
}

describe("InMemoryTelemetry.counterSummary", () => {
  test("só os contadores, com os rótulos em ordem, no formato nome{rótulo=valor,...}", () => {
    const summary = populated().counterSummary();
    expect(summary).toMatchObject({
      "llm_extraction_total{outcome=ok,platform=linkedin,provider=groq}": 2,
      "llm_tokens_total{direction=input,provider=groq}": 2_000,
      "llm_tokens_total{direction=output,provider=groq}": 400,
      "auth_troca_total{resultado=ok}": 1,
      "auth_renovacao_total{resultado=recusado}": 1,
    });
    // Nenhum histograma (latência, chamadas por análise) entra no resumo.
    expect(Object.keys(summary).some((key) => key.startsWith("llm_extraction_latency_ms") || key.startsWith("llm_calls_per_analysis"))).toBe(false);
  });

  test("vazio sem evento", () => {
    expect(new InMemoryTelemetry().counterSummary()).toEqual({});
  });

  test("o resumo real passa intacto pela lista fechada do log (nenhum rótulo do catálogo é recusado)", () => {
    const summary = populated().counterSummary();
    const line = enforceLogAllowlist(JSON.stringify({ level: 30, msg: "telemetria_resumo", resumo: summary }), ROUTES);
    expect(JSON.parse(line)).toEqual({ level: 30, msg: "telemetria_resumo", resumo: summary });
  });

  test("F1-PORTAL-05 P4: as 18 séries do account_total voltam intactas da lista fechada (ida e volta)", () => {
    const telemetry = new InMemoryTelemetry();
    for (const operation of ["exportar", "excluir", "historico_ligar", "historico_desligar", "identificacao_ligar", "identificacao_desligar"] as const) {
      for (const result of ["ok", "recusado", "indisponivel"] as const) telemetry.record({ kind: "account", operation, result });
    }
    const summary = telemetry.counterSummary();
    expect(Object.keys(summary).filter((key) => key.startsWith("account_total{"))).toHaveLength(18);
    expect(summary["account_total{operation=historico_desligar,result=recusado}"]).toBe(1);
    const line = enforceLogAllowlist(JSON.stringify({ level: 30, msg: "telemetria_resumo", resumo: summary }), ROUTES);
    expect(JSON.parse(line)).toEqual({ level: 30, msg: "telemetria_resumo", resumo: summary });
  });

  test("F1-OBS-02: a série sem rótulo do analysis_cache_invalidated_total volta intacta da lista fechada (ida e volta)", () => {
    const telemetry = new InMemoryTelemetry();
    telemetry.record({ kind: "analysis_cache_invalidated" });
    telemetry.record({ kind: "analysis_cache_invalidated" });
    const summary = telemetry.counterSummary();
    expect(Object.keys(summary).filter((key) => key.startsWith("analysis_cache_invalidated_total"))).toHaveLength(1);
    const line = enforceLogAllowlist(JSON.stringify({ level: 30, msg: "telemetria_resumo", resumo: summary }), ROUTES);
    expect(JSON.parse(line)).toEqual({ level: 30, msg: "telemetria_resumo", resumo: summary });
    expect(Object.values(summary)).toEqual([2]);
  });

  test("F1-OBS-04: toda série do feedback_total e do analysis_feedback_total volta intacta da lista fechada (ida e volta)", () => {
    const telemetry = new InMemoryTelemetry();
    // Listas literais (cuidado 46): 2 × 6 × 3 séries do feedback_total e 2 × 6 do analysis_feedback_total.
    for (const agreement of ["concordo", "discordo"] as const) {
      for (const platform of ["linkedin", "gupy", "solides", "generico", "texto_colado", "sem_meta"] as const) {
        for (const prompt of ["p3", "nenhum", "sem_meta"] as const) {
          for (const reason of ["nota_alta_demais", "nota_baixa_demais", "fato_extraido_errado", "veredito_errado", "outro", null] as const) {
            telemetry.record({ kind: "analysis_feedback", agreement, reason, platform, prompt });
          }
        }
      }
    }
    expect(telemetry.droppedEvents).toBe(0);
    const summary = telemetry.counterSummary();
    expect(Object.keys(summary).filter((key) => key.startsWith("feedback_total{"))).toHaveLength(36);
    expect(Object.keys(summary).filter((key) => key.startsWith("analysis_feedback_total{"))).toHaveLength(12);
    expect(summary["feedback_total{agreement=discordo,platform=sem_meta,prompt=sem_meta}"]).toBe(6);
    expect(summary["analysis_feedback_total{agreement=concordo,reason=sem_motivo}"]).toBe(18);
    const line = enforceLogAllowlist(JSON.stringify({ level: 30, msg: "telemetria_resumo", resumo: summary }), ROUTES);
    expect(JSON.parse(line)).toEqual({ level: 30, msg: "telemetria_resumo", resumo: summary });
  });

  test("B4 (emenda da sessão 46 ao ADR-010): as 30 séries do analysis_warning_total, por plataforma, voltam intactas; a forma sem plataforma cai", () => {
    const telemetry = new InMemoryTelemetry();
    // Listas literais (cuidado 46): 5 plataformas × 6 avisos.
    const warnings = ["possivel_prompt_injection", "informacao_contraditoria", "baixa_confianca_extracao", "texto_truncado", "analise_degradada", "decisao_sem_ia"] as const;
    for (const platform of ["linkedin", "gupy", "solides", "generico", "texto_colado"] as const) {
      telemetry.record({ kind: "analysis", platform, mode: "auto", rule: "R1", decisionPath: "extracao_llm", acceptEligible: true, cache: "ausente", injectionLevel: "baixa", warnings: [...warnings], durationMs: 10 });
    }
    expect(telemetry.droppedEvents).toBe(0);
    const summary = telemetry.counterSummary();
    expect(Object.keys(summary).filter((key) => key.startsWith("analysis_warning_total{"))).toHaveLength(30);
    expect(summary["analysis_warning_total{platform=gupy,warning=baixa_confianca_extracao}"]).toBe(1);
    const line = JSON.parse(enforceLogAllowlist(JSON.stringify({ level: 30, msg: "telemetria_resumo", resumo: { ...summary, "analysis_warning_total{warning=texto_truncado}": 9 } }), ROUTES)) as { resumo: Record<string, number> };
    expect(line.resumo).toEqual(summary);
  });
});

describe("a lista fechada do log confere o resumo (condição 13: canário de sub, IP e texto)", () => {
  const project = (resumo: unknown) =>
    (JSON.parse(enforceLogAllowlist(JSON.stringify({ msg: "telemetria_resumo", resumo }), ROUTES)) as { resumo?: unknown }).resumo;

  test.each<[string, string]>([
    ["o sub (UUID) num rótulo", "auth_troca_total{resultado=6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f}"],
    ["um IPv4 num rótulo", "auth_troca_total{resultado=198.51.100.7}"],
    ["um IPv6 num rótulo", "auth_troca_total{resultado=2001:db8::1}"],
    ["texto com espaço", "auth_troca_total{resultado=texto da vaga}"],
    ["métrica fora do catálogo", "segredo_total{resultado=ok}"],
    ["histograma", "llm_extraction_latency_ms{outcome=ok}"],
    ["série sem chaves", "llm_calls_per_analysis"],
    ["contador com rótulos vazios", "auth_troca_total{}"],
    ["rótulo fora do catálogo da métrica", "auth_troca_total{sub=abc}"],
    ["rótulo a mais", "auth_troca_total{resultado=ok,sub=abc}"],
    ["rótulo a menos", "llm_tokens_total{provider=groq}"],
    ["rótulos fora de ordem", "llm_tokens_total{provider=groq,direction=input}"],
    ["rótulo repetido", "auth_troca_total{resultado=ok,resultado=ok}"],
    ["contador sem os rótulos", "auth_troca_total"],
    ["valor vazio", "auth_troca_total{resultado=}"],
    ["valor longo demais", `auth_troca_total{resultado=${"a".repeat(41)}}`],
    ["chave com lixo depois", "auth_troca_total{resultado=ok}x"],
    ["__proto__", "__proto__"],
  ])("%s: a série cai", (_name, key) => {
    expect(project({ [key]: 1, "auth_troca_total{resultado=ok}": 3 })).toEqual({ "auth_troca_total{resultado=ok}": 3 });
  });

  test.each<[string, unknown]>([
    ["negativo", -1],
    ["fracionário", 1.5],
    ["texto", "3"],
    ["inseguro", Number.MAX_SAFE_INTEGER + 2],
    ["nulo", null],
  ])("valor %s: a série cai", (_name, value) => {
    expect(project({ "auth_troca_total{resultado=ok}": value })).toBeUndefined();
  });

  test.each([["texto"], [3], [null], [["auth_troca_total{resultado=ok}", 1]]])("resumo que não é objeto (%j): o campo cai", (resumo) => {
    expect(project(resumo)).toBeUndefined();
  });

  test("no máximo 768 séries: o excedente cai", () => {
    const many = Object.fromEntries(Array.from({ length: 800 }, (_, i) => [`auth_troca_total{resultado=r${String(i)}}`, i]));
    expect(Object.keys(project(many) as object)).toHaveLength(768);
  });
});

describe("o gancho do fim do pedido (condição 16)", () => {
  function hook(source: CounterSummarySource = populated(), clock = new ManualClock()) {
    const lines: { fields: unknown; msg: string }[] = [];
    const request = { log: { info: (fields: unknown, msg: string) => void lines.push({ fields, msg }) } };
    const onResponse = createTelemetrySummaryHook({ source, clock });
    return { clock, lines, fire: () => onResponse(request) };
  }

  test("15 minutos", () => {
    expect(TELEMETRY_SUMMARY_INTERVAL_MS).toBe(15 * MINUTE);
  });

  test("nada antes de 15 minutos desde o boot; uma linha aos 15; a próxima só 15 minutos depois dela", () => {
    const h = hook();
    const boot = h.clock.now;
    h.clock.now = boot + 15 * MINUTE - 1;
    h.fire();
    expect(h.lines).toHaveLength(0);
    h.clock.now = boot + 15 * MINUTE;
    h.fire();
    h.fire();
    expect(h.lines).toHaveLength(1);
    h.clock.now = boot + 30 * MINUTE - 1;
    h.fire();
    expect(h.lines).toHaveLength(1);
    h.clock.now = boot + 30 * MINUTE;
    h.fire();
    expect(h.lines).toHaveLength(2);
  });

  test("a linha é o telemetria_resumo com os contadores e o alerta do intervalo (B4), e nada mais", () => {
    const telemetry = populated();
    const h = hook(telemetry);
    h.clock.now += 15 * MINUTE;
    h.fire();
    expect(h.lines).toEqual([
      { fields: { resumo: telemetry.counterSummary(), alerta: { analises: 0, fallback: 0, fallback_permil: 0, cota_ou_circuito: 0 } }, msg: "telemetria_resumo" },
    ]);
  });

  test("uma fonte que lança não derruba o pedido nem escreve a linha, e o relógio não anda (tenta de novo no próximo)", () => {
    let calls = 0;
    const h = hook({
      counterSummary() {
        calls += 1;
        throw new Error("fonte fora do ar");
      },
    });
    h.clock.now += 15 * MINUTE;
    expect(() => h.fire()).not.toThrow();
    expect(() => h.fire()).not.toThrow();
    expect(h.lines).toHaveLength(0);
    expect(calls).toBe(2);
  });

  test("nenhum timer novo: nem na criação nem em mil pedidos", () => {
    const spies = [vi.spyOn(globalThis, "setTimeout"), vi.spyOn(globalThis, "setInterval"), vi.spyOn(globalThis, "setImmediate")];
    try {
      const h = hook();
      for (let i = 0; i < 1_000; i += 1) {
        h.clock.now += MINUTE;
        h.fire();
      }
      expect(h.lines.length).toBeGreaterThan(0);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("no buildApp", () => {
  let app: ReturnType<typeof buildApp> | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  test("a linha sai pelo log da lista fechada no fim do pedido que cruza os 15 minutos, com o reqId e sem identificador", async () => {
    const clock = new ManualClock();
    const telemetry = populated();
    const lines: string[] = [];
    app = buildApp({
      accessTokenVerifier: acceptAll,
      limits: openLimits,
      logger: { level: "info", stream: { write: (line) => void lines.push(line) } },
      telemetrySummary: { source: telemetry, clock },
    });
    await app.inject({ method: "GET", url: "/health", remoteAddress: "198.51.100.7" });
    expect(lines.filter((line) => line.includes("telemetria_resumo"))).toHaveLength(0);
    clock.now += 15 * MINUTE;
    await app.inject({ method: "GET", url: "/health", remoteAddress: "198.51.100.7" });
    const summaries = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((record) => record["msg"] === "telemetria_resumo");
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.["resumo"]).toEqual(telemetry.counterSummary());
    expect(summaries[0]?.["alerta"]).toEqual({ analises: 0, fallback: 0, fallback_permil: 0, cota_ou_circuito: 0 });
    expect(Object.keys(summaries[0] ?? {}).sort()).toEqual(["alerta", "level", "msg", "reqId", "resumo", "time"]);
    expect(lines.join("")).not.toContain("198.51.100.7");
  });

  test("sem a opção, nenhuma linha de resumo", async () => {
    const lines: string[] = [];
    app = buildApp({ accessTokenVerifier: acceptAll, limits: openLimits, logger: { level: "info", stream: { write: (line) => void lines.push(line) } } });
    await app.inject({ method: "GET", url: "/health" });
    expect(lines.some((line) => line.includes("telemetria_resumo"))).toBe(false);
  });
});
