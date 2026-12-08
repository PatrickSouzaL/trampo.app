// A saúde da revisão nova no job `deploy` (ADR-033 D5): o `/health` do serviço, com prazo, sem redirect, com teto de
// corpo e sem nunca escrever a URL (a origem do serviço é o T53). O executável roda de verdade no Node, como no CI.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { HEALTH_POLICY, healthUrl, runHealthCheck } from "../src/deploy-health.js";

const ORIGIN = "https://servico.example.test";

interface Call {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function harness(responses: Array<Response | Error>): {
  calls: Call[];
  pauses: number[];
  lines: string[];
  deps: Parameters<typeof runHealthCheck>[1];
} {
  const calls: Call[] = [];
  const pauses: number[] = [];
  const lines: string[] = [];
  const deps = {
    fetch: (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      calls.push({ url: String(input), init });
      const next = responses.shift() ?? new Error("sem resposta");
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
    sleep: (ms: number): Promise<void> => {
      pauses.push(ms);
      return Promise.resolve();
    },
    write: (line: string): void => {
      lines.push(line);
    },
  };
  return { calls, pauses, lines, deps };
}

function ok(): Response {
  return new Response('{"status":"ok"}', { status: 200 });
}

describe("healthUrl", () => {
  it("monta o /health a partir da origem https", () => {
    expect(healthUrl(ORIGIN)?.href).toBe(`${ORIGIN}/health`);
    expect(healthUrl(`${ORIGIN}/`)?.href).toBe(`${ORIGIN}/health`);
  });

  it.each([
    ["vazia", ""],
    ["sem esquema", "servico.example.test"],
    ["http", "http://servico.example.test"],
    ["com usuário", "https://u@servico.example.test"],
    ["com senha", "https://u:p@servico.example.test"],
    ["com caminho", `${ORIGIN}/outro`],
    ["com query", `${ORIGIN}/?x=1`],
    ["com fragmento", `${ORIGIN}/#x`],
  ])("recusa a URL %s", (_label, url) => {
    expect(healthUrl(url)).toBeNull();
  });
});

describe("runHealthCheck", () => {
  it("conforme na 1ª tentativa: GET sem redirect, com prazo, sem escrever a URL", async () => {
    const { calls, pauses, lines, deps } = harness([ok()]);
    expect(await runHealthCheck([ORIGIN], deps)).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${ORIGIN}/health`);
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.redirect).toBe("manual");
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
    expect(pauses).toEqual([]);
    expect(lines).toEqual(["saúde conforme na tentativa 1"]);
    expect(lines.join("\n")).not.toContain("example.test");
  });

  it("tenta de novo com a pausa e passa na 3ª", async () => {
    const { calls, pauses, lines, deps } = harness([new Error("rede"), new Response("x", { status: 503 }), ok()]);
    expect(await runHealthCheck([ORIGIN], deps)).toBe(0);
    expect(calls).toHaveLength(3);
    expect(pauses).toEqual([HEALTH_POLICY.pauseMs, HEALTH_POLICY.pauseMs]);
    expect(lines).toEqual(["tentativa 1: rede", "tentativa 2: status", "saúde conforme na tentativa 3"]);
  });

  it.each([
    ["o redirect", () => new Response(null, { status: 302, headers: { location: "https://outro.example.test/" } }), "status"],
    ["o 500", () => new Response("{}", { status: 500 }), "status"],
    ["o corpo vazio", () => new Response(null, { status: 200 }), "corpo"],
    ["o corpo que não é JSON", () => new Response("ok", { status: 200 }), "corpo"],
    ["outro status no corpo", () => new Response('{"status":"degradado"}', { status: 200 }), "corpo"],
    ["uma chave a mais", () => new Response('{"status":"ok","versao":"1"}', { status: 200 }), "corpo"],
    ["uma lista", () => new Response('["ok"]', { status: 200 }), "corpo"],
    // Saudável pelo JSON (o espaço no fim é válido): só o teto o recusa.
    ["o corpo acima do teto", () => new Response(`{"status":"ok"}${" ".repeat(HEALTH_POLICY.maxBodyBytes)}`, { status: 200 }), "corpo"],
  ])("falha com %s nas 3 tentativas", async (_label, response: () => Response, outcome) => {
    const { calls, pauses, lines, deps } = harness([response(), response(), response()]);
    expect(await runHealthCheck([ORIGIN], deps)).toBe(1);
    expect(calls).toHaveLength(HEALTH_POLICY.attempts);
    expect(pauses).toHaveLength(HEALTH_POLICY.attempts - 1);
    expect(lines).toEqual([1, 2, 3].map((attempt) => `tentativa ${String(attempt)}: ${outcome}`));
  });

  it.each([[[]], [[ORIGIN, ORIGIN]], [["http://servico.example.test"]]])("recusa o uso %j sem chamar a rede", async (args) => {
    const { calls, lines, deps } = harness([ok()]);
    expect(await runHealthCheck(args, deps)).toBe(2);
    expect(calls).toEqual([]);
    expect(lines).toEqual(["uso: check-health.ts <URL https do serviço, só a origem>"]);
  });

  it("expõe a política congelada", () => {
    expect(Object.isFrozen(HEALTH_POLICY)).toBe(true);
    expect(HEALTH_POLICY).toEqual({ attempts: 3, timeoutMs: 10_000, pauseMs: 5_000, maxBodyBytes: 1_024 });
  });
});

describe("check-health.ts (o executável do job deploy)", () => {
  it("liga a política ao processo: o uso errado sai com 2, sem rede", () => {
    const script = fileURLToPath(new URL("../src/check-health.ts", import.meta.url));
    const result = spawnSync(process.execPath, [script, "http://servico.example.test"], { encoding: "utf8" });
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("uso: check-health.ts <URL https do serviço, só a origem>\n");
  });
});
