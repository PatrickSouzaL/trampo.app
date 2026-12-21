// F1-EXT-11 (ADR-025 §6.8 D33): o SW vivo enquanto houver painel. Um intervalo só, armado pela 1ª porta confiável depois
// do `hello` e desarmado no `onDisconnect` da última; o tique é só a chamada leve de API, e a falha dela é engolida.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { KEEPALIVE_INTERVAL_MS, createKeepAlive } from "../src/messaging/keepalive";
import type { PanelPort } from "../src/messaging/worker-port";

function fakePort() {
  const listeners: Array<() => void> = [];
  const port = {
    name: "trampo/sidepanel/v1",
    sender: undefined,
    postMessage: vi.fn(),
    disconnect: vi.fn(),
    onMessage: { addListener: vi.fn() },
    onDisconnect: { addListener: (l: () => void) => listeners.push(l) },
  } satisfies PanelPort;
  return { port, fall: () => listeners.forEach((l) => l()), listeners };
}

describe("keepalive do Service Worker (ADR-025 §6.8 D33)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("o intervalo fica abaixo dos ~30 s de ociosidade do MV3", () => {
    expect(KEEPALIVE_INTERVAL_MS).toBe(20_000);
    expect(KEEPALIVE_INTERVAL_MS).toBeLessThan(30_000);
  });

  test("nada arma antes da 1ª porta: nenhum timer e nenhum ping", () => {
    const ping = vi.fn(() => Promise.resolve());
    createKeepAlive(ping);
    vi.advanceTimersByTime(5 * KEEPALIVE_INTERVAL_MS);
    expect(vi.getTimerCount()).toBe(0);
    expect(ping).not.toHaveBeenCalled();
  });

  test("com uma porta, um ping a cada intervalo, e nenhum antes do 1º intervalo", () => {
    const ping = vi.fn(() => Promise.resolve());
    const keepAlive = createKeepAlive(ping);
    keepAlive(fakePort().port);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS - 1);
    expect(ping).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ping).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2 * KEEPALIVE_INTERVAL_MS);
    expect(ping).toHaveBeenCalledTimes(3);
    // O ping não recebe nada: nenhum dado sai do keepalive.
    expect(ping.mock.calls.every((args) => (args as unknown[]).length === 0)).toBe(true);
  });

  test("um intervalo só, por mais portas que haja; a mesma porta com dois hello conta uma vez", () => {
    const ping = vi.fn(() => Promise.resolve());
    const keepAlive = createKeepAlive(ping);
    const a = fakePort();
    const b = fakePort();
    keepAlive(a.port);
    keepAlive(a.port);
    keepAlive(b.port);
    expect(vi.getTimerCount()).toBe(1);
    expect(a.listeners).toHaveLength(1);
    expect(b.listeners).toHaveLength(1);
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  test("desarma só no onDisconnect da última porta; depois disso, nenhum ping", () => {
    const ping = vi.fn(() => Promise.resolve());
    const keepAlive = createKeepAlive(ping);
    const a = fakePort();
    const b = fakePort();
    keepAlive(a.port);
    keepAlive(b.port);
    a.fall();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS);
    expect(ping).toHaveBeenCalledTimes(1);
    b.fall();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5 * KEEPALIVE_INTERVAL_MS);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  test("a queda repetida da mesma porta não desarma o intervalo de outra", () => {
    const ping = vi.fn(() => Promise.resolve());
    const keepAlive = createKeepAlive(ping);
    const a = fakePort();
    const b = fakePort();
    keepAlive(a.port);
    keepAlive(b.port);
    a.fall();
    a.fall();
    expect(vi.getTimerCount()).toBe(1);
  });

  test("depois de desarmar, a porta seguinte arma de novo um intervalo só", () => {
    const ping = vi.fn(() => Promise.resolve());
    const keepAlive = createKeepAlive(ping);
    const a = fakePort();
    keepAlive(a.port);
    a.fall();
    expect(vi.getTimerCount()).toBe(0);
    keepAlive(fakePort().port);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  test("a rejeição do ping ganha um tratador: nada fica sem tratamento no console do SW (condição 3)", () => {
    // O `.catch` chama o `then` da própria promessa com o 2º argumento: a cópia do `then` vê o tratador pendurado.
    const rejeitada = Promise.reject(new Error("rejeitado"));
    const tratadores: unknown[] = [];
    const then = rejeitada.then.bind(rejeitada);
    Object.defineProperty(rejeitada, "then", {
      value: (ok?: (v: unknown) => unknown, falha?: (e: unknown) => unknown) => {
        tratadores.push(falha);
        return then(ok, falha);
      },
    });
    const keepAlive = createKeepAlive(() => rejeitada);
    keepAlive(fakePort().port);
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS);
    expect(tratadores).toHaveLength(1);
    expect(typeof tratadores[0]).toBe("function");
    // Sem o tratador do keepalive (o mutante K-07), a lista fica vazia; a rejeição é tratada aqui para nunca ficar solta.
    rejeitada.catch(() => undefined);
  });

  test("a falha do ping é engolida (rejeição ou exceção) e o intervalo segue", async () => {
    const rejected: unknown[] = [];
    const onUnhandled = (reason: unknown) => rejected.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const ping = vi
        .fn<() => Promise<unknown>>()
        .mockImplementationOnce(() => Promise.reject(new Error("rejeitado")))
        .mockImplementationOnce(() => {
          throw new Error("síncrono");
        })
        .mockImplementation(() => Promise.resolve());
      const keepAlive = createKeepAlive(ping);
      keepAlive(fakePort().port);
      vi.advanceTimersByTime(3 * KEEPALIVE_INTERVAL_MS);
      expect(ping).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(1);
      // A rejeição engolida não vira `unhandledRejection` (o Node a dispararia depois das microtarefas).
      vi.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(rejected).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
