// A sonda do HITL-047 parte 3 (S-5b; ADR-030 §8.2 D2, D8 e §8.3 condições 7 e 18; runbook hospedagem-s5 §6), em socket
// real. Ela mede o que só o Cloud Run decide: se o GFE acrescenta a própria entrada ao X-Forwarded-For (a do cliente à
// esquerda), o que ele faz com o caminho cru (`..`, `%2F`, `//`) e se o SSE chega sem buffer. Nada do IP vai ao log.
import { request } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { PROBE_DEFAULTS, createProbeServer, forwardedForSummary } from "../src/probe-server.js";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function start(options: Omit<Parameters<typeof createProbeServer>[0], "log"> = {}) {
  const lines: string[] = [];
  const server = createProbeServer({ log: (line) => lines.push(line), ...options });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  close = () =>
    new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return { port: (server.address() as AddressInfo).port, lines, server };
}

interface Reply {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

/** Um pedido cru: o caminho vai como escrito (sem normalizar), e o cabeçalho pode vir repetido. */
function send(port: number, method: string, path: string, headers: readonly [string, string][] = []): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, agent: false, signal: AbortSignal.timeout(3_000) }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    for (const [name, value] of headers) {
      const current = req.getHeader(name);
      req.setHeader(name, current === undefined ? value : [...(Array.isArray(current) ? current : [String(current)]), value]);
    }
    req.on("error", reject);
    req.end();
  });
}

describe("forwardedForSummary", () => {
  it.each<[string | undefined, { entradas: number; ultimaEntrada: string | null }]>([
    [undefined, { entradas: 0, ultimaEntrada: null }],
    ["", { entradas: 0, ultimaEntrada: null }],
    ["198.51.100.9", { entradas: 1, ultimaEntrada: "198.51.100.9" }],
    ["203.0.113.7, 198.51.100.9", { entradas: 2, ultimaEntrada: "198.51.100.9" }],
    ["203.0.113.7,198.51.100.9,  2001:db8::1 ", { entradas: 3, ultimaEntrada: "2001:db8::1" }],
    ["203.0.113.7,", { entradas: 2, ultimaEntrada: "" }],
  ])("%j", (header, expected) => {
    expect(forwardedForSummary(header)).toEqual(expected);
  });

  it("a lista é juntada como o Node junta o cabeçalho repetido", () => {
    expect(forwardedForSummary(["203.0.113.7", "198.51.100.9"])).toEqual({ entradas: 2, ultimaEntrada: "198.51.100.9" });
    expect(forwardedForSummary([])).toEqual({ entradas: 0, ultimaEntrada: null });
  });

  it("o mesmo cabeçalho sem espaço depois da vírgula", () => {
    expect(forwardedForSummary("203.0.113.7,198.51.100.9")).toEqual({ entradas: 2, ultimaEntrada: "198.51.100.9" });
  });

  it("um valor fora da forma volta cortado em 64 caracteres (a sonda não ecoa um cabeçalho inteiro)", () => {
    expect(forwardedForSummary(`203.0.113.7, ${"x".repeat(200)}`).ultimaEntrada).toBe("x".repeat(64));
  });
});

describe("rotas", () => {
  it("GET /health: 200 ok, sem cache", async () => {
    const { port } = await start();
    const res = await send(port, "GET", "/health");
    expect([res.status, res.body, res.headers["cache-control"]]).toEqual([200, "ok", "no-store"]);
  });

  it("GET /eco: a última entrada e o número de entradas, e se o Forwarded e o X-Real-IP chegaram", async () => {
    const { port } = await start();
    const res = await send(port, "GET", "/eco", [["x-forwarded-for", "203.0.113.7"], ["x-forwarded-for", "198.51.100.9"], ["x-real-ip", "1.2.3.4"]]);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(JSON.parse(res.body)).toEqual({ entradas: 2, ultimaEntrada: "198.51.100.9", temForwarded: false, temXRealIp: true });
  });

  it("GET /eco sem o cabeçalho: nenhuma entrada", async () => {
    const { port } = await start();
    expect(JSON.parse((await send(port, "GET", "/eco")).body)).toEqual({ entradas: 0, ultimaEntrada: null, temForwarded: false, temXRealIp: false });
  });

  it.each(["/caminho/a/../b", "/caminho/a%2Fb", "/caminho//dupla", "/caminho/%41", "/caminho/Maiuscula"])(
    "GET %s: o caminho cru como chegou ao contêiner, sem a query",
    async (path) => {
      const { port } = await start();
      const res = await send(port, "GET", `${path}?q=segredo`);
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ caminhoCru: path });
    },
  );

  it("o caminho cru volta cortado em 256 caracteres", async () => {
    const { port } = await start();
    const path = `/caminho/${"a".repeat(400)}`;
    expect(JSON.parse((await send(port, "GET", path)).body)).toEqual({ caminhoCru: path.slice(0, 256) });
  });

  it.each(["/", "/eco/x", "/healthz", "/sse/x"])("GET %s: 404", async (path) => {
    const { port } = await start();
    expect((await send(port, "GET", path)).status).toBe(404);
  });

  it.each(["POST", "PUT", "DELETE"])("%s: 405 com Allow: GET", async (method) => {
    const { port } = await start();
    const res = await send(port, method, "/eco");
    expect([res.status, res.headers["allow"]]).toEqual([405, "GET"]);
  });
});

describe("GET /sse: o stream sintético", () => {
  it("os padrões são os do roteiro: 45 s, um evento por segundo", () => {
    expect(PROBE_DEFAULTS).toEqual({ sseDurationMs: 45_000, tickMs: 1_000 });
  });

  /** Os eventos do corpo, na ordem: os tiques (o JSON de cada um) e o fim, que precisa ser o último bloco. */
  function sseTicks(body: string): { seq: number; ms: number }[] {
    const blocks = body.trim().split("\n\n");
    expect(blocks.at(-1)).toBe("event: fim\ndata: {}");
    return blocks.slice(0, -1).map((block) => {
      expect(block).toMatch(/^event: tique\ndata: \{.*\}$/);
      return JSON.parse(block.replace(/^event: tique\ndata: /, "")) as { seq: number; ms: number };
    });
  }

  // QA-03 (sessão 41): com o relógio real, a janela de 60 ms dava 2 tiques em vez de 3 sob carga. O relógio falso
  // (só o intervalo e o `performance`; o socket continua real) dá a conta exata sem depender do agendador.
  it("um evento por tique, numerado de 1 em 1, com o tempo do servidor, e o fim (relógio falso: a conta exata)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
    try {
      const { port } = await start({ sseDurationMs: 60, tickMs: 10 });
      const reply = send(port, "GET", "/sse");
      // O pedido chega por socket real; o servidor liga o intervalo (falso) ao atendê-lo.
      await vi.waitUntil(() => vi.getTimerCount() === 1, { timeout: 3_000 });
      vi.advanceTimersByTime(60);
      const res = await reply;
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toBe("text/event-stream; charset=utf-8");
      expect(res.headers["x-accel-buffering"]).toBe("no");
      expect(res.headers["cache-control"]).toBe("no-store");
      // Um tique a cada 10 ms até antes dos 60 ms, numerados de 1 em 1; no tique dos 60 ms, só o fim.
      expect(sseTicks(res.body)).toStrictEqual([10, 20, 30, 40, 50].map((ms, index) => ({ seq: index + 1, ms })));
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("com o relógio real: os tiques numerados de 1 em 1 a partir do 1, o tempo crescente e o fim", async () => {
    const { port } = await start({ sseDurationMs: 300, tickMs: 10 });
    const ticks = sseTicks((await send(port, "GET", "/sse")).body);
    // Só a forma: quantos tiques cabem em 300 ms depende do agendador (a conta exata é o caso acima).
    expect(ticks.length).toBeGreaterThanOrEqual(1);
    expect(ticks.map((tick) => tick.seq)).toStrictEqual(ticks.map((_, index) => index + 1));
    for (const [index, tick] of ticks.entries()) {
      expect(tick.ms).toBeGreaterThanOrEqual(index === 0 ? 0 : (ticks[index - 1] as { ms: number }).ms);
      expect(tick.ms).toBeLessThan(300);
    }
  });

  it("o cliente que sai encerra o stream (o timer não fica vivo)", async () => {
    const { port, server } = await start({ sseDurationMs: 60_000, tickMs: 10 });
    const timers = () => process.getActiveResourcesInfo().filter((resource) => resource === "Timeout").length;
    const before = timers();
    await new Promise<void>((resolve) => {
      const req = request({ host: "127.0.0.1", port, path: "/sse", agent: false }, (res) => {
        res.once("data", () => {
          req.destroy();
          resolve();
        });
      });
      req.end();
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await new Promise((resolve) => server.getConnections((_, count) => resolve(count)))).toBe(0);
    // O intervalo do stream morreu com o cliente: nenhum timer a mais do que antes do pedido.
    expect(timers()).toBeLessThanOrEqual(before);
  });
});

describe("log (SR-12)", () => {
  it("só a rota, o status e o número de entradas: nenhum IP, caminho cru ou query", async () => {
    const { port, lines } = await start();
    await send(port, "GET", "/eco", [["x-forwarded-for", "203.0.113.77, 198.51.100.77"]]);
    await send(port, "GET", "/caminho/segredo-do-caminho?q=segredo-da-query");
    await send(port, "GET", "/nao-existe-segredo");
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      { rota: "/eco", status: 200, entradas: 2 },
      { rota: "/caminho", status: 200 },
      { rota: "outra", status: 404 },
    ]);
    for (const leak of ["203.0.113.77", "198.51.100.77", "127.0.0.1", "segredo"]) expect(lines.join("")).not.toContain(leak);
  });
});
