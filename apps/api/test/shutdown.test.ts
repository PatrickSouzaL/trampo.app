// S-5a (ADR-030 §8.2 D8 e §8.3 condição 17; emenda da sessão 36 do ADR-007 D5): o encerramento no SIGTERM, com o
// relógio injetado. O Cloud Run manda o SIGTERM e dá 10 s antes do SIGKILL (F17): o processo fecha os streams SSE
// abertos (um `error` inteiro e o fim, nunca um `result` pela metade), fecha o servidor e sai; se o `close` travar,
// o prazo de 8 s força a saída. Depois da 1ª saída, nada mais.
import { AnalysisStreamEventSchema, type AnalysisStreamEvent } from "@trampo/contracts/api";
import { describe, expect, test } from "vitest";

import { SHUTDOWN_DEADLINE_MS, createShutdown, type ShutdownDeps } from "../src/composition/shutdown.js";
import { OpenStreams } from "../src/presentation/streaming/open-streams.js";
import { SseStream } from "../src/presentation/streaming/sse-stream.js";

const REQUEST_ID = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const OTHER_REQUEST_ID = "6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b";

/** Relógio manual: guarda os timers armados e os dispara quando o teste avança. */
function manualTimers() {
  const armed: { at: number; fn: () => void; unrefed: boolean }[] = [];
  let now = 0;
  return {
    armed,
    setTimer(fn: () => void, ms: number) {
      const entry = { at: now + ms, fn, unrefed: false };
      armed.push(entry);
      return {
        unref() {
          entry.unrefed = true;
        },
      };
    },
    advance(ms: number) {
      now += ms;
      for (const entry of armed.filter((e) => e.at <= now)) {
        armed.splice(armed.indexOf(entry), 1);
        entry.fn();
      }
    },
  };
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function harness(close: () => Promise<void>) {
  const timers = manualTimers();
  const exits: number[] = [];
  const signals: string[] = [];
  const streams = new OpenStreams();
  const deps: ShutdownDeps = {
    close,
    streams,
    exit: (code) => void exits.push(code),
    setTimer: (fn, ms) => timers.setTimer(fn, ms),
    log: (signal) => void signals.push(signal),
  };
  return { shutdown: createShutdown(deps), timers, exits, signals, streams };
}

async function drain(sse: SseStream): Promise<string> {
  let out = "";
  for await (const chunk of sse.readable) out += String(chunk);
  return out;
}

function events(raw: string): AnalysisStreamEvent[] {
  return raw
    .trim()
    .split("\n\n")
    .filter((block) => block.length > 0)
    .map((block) => AnalysisStreamEventSchema.parse(JSON.parse(block.split("\n")[1]?.slice("data: ".length) ?? "")));
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("o prazo", () => {
  test("8 s, abaixo dos 10 s do SIGKILL do Cloud Run", () => {
    expect(SHUTDOWN_DEADLINE_MS).toBe(8_000);
  });
});

describe("encerramento normal", () => {
  test("loga o sinal, fecha o servidor e sai com 0; o timer do prazo é unref", async () => {
    const h = harness(async () => undefined);
    h.shutdown("SIGTERM");
    await settle();
    expect(h.signals).toEqual(["SIGTERM"]);
    expect(h.exits).toEqual([0]);
    expect(h.timers.armed).toHaveLength(1);
    expect(h.timers.armed[0]?.unrefed).toBe(true);
    expect(h.timers.armed[0]?.at).toBe(SHUTDOWN_DEADLINE_MS);
  });

  test("o close que rejeita sai com 1", async () => {
    const h = harness(() => Promise.reject(new Error("fechar falhou")));
    h.shutdown("SIGTERM");
    await settle();
    expect(h.exits).toEqual([1]);
  });

  test("um 2º sinal não faz nada (nem loga, nem fecha de novo)", async () => {
    let closes = 0;
    const h = harness(async () => {
      closes += 1;
    });
    h.shutdown("SIGTERM");
    h.shutdown("SIGINT");
    await settle();
    expect(h.signals).toEqual(["SIGTERM"]);
    expect(closes).toBe(1);
    expect(h.exits).toEqual([0]);
  });
});

describe("o prazo força a saída (condição S5a-7)", () => {
  test("o close travado: exit(1) aos 8 s, nem um milissegundo antes", async () => {
    const h = harness(() => new Promise(() => undefined));
    h.shutdown("SIGTERM");
    await settle();
    h.timers.advance(SHUTDOWN_DEADLINE_MS - 1);
    expect(h.exits).toEqual([]);
    h.timers.advance(1);
    expect(h.exits).toEqual([1]);
  });

  test("nada depois da 1ª saída: o close que chega depois do prazo não sai de novo", async () => {
    const late = deferred();
    const h = harness(() => late.promise);
    h.shutdown("SIGTERM");
    h.timers.advance(SHUTDOWN_DEADLINE_MS);
    late.resolve();
    await settle();
    expect(h.exits).toEqual([1]);
  });

  test("nada depois da 1ª saída: o prazo que vence depois do close não sai de novo", async () => {
    const h = harness(async () => undefined);
    h.shutdown("SIGTERM");
    await settle();
    h.timers.advance(SHUTDOWN_DEADLINE_MS);
    expect(h.exits).toEqual([0]);
  });
});

describe("os streams SSE abertos (condição S5a-7)", () => {
  test("o stream aberto recebe um error SERVICO_INDISPONIVEL inteiro e o fim, antes do close", async () => {
    const sse = new SseStream();
    // O que o close vê: o stream já fechado quando o servidor começa a fechar.
    const openAtClose: boolean[] = [];
    const h = harness(async () => {
      openAtClose.push(sse.open);
    });
    h.streams.track(sse, REQUEST_ID);
    sse.write({ type: "stage", stage: "normalizando", elapsedMs: 3 });
    const body = drain(sse);
    h.shutdown("SIGTERM");
    const received = events(await body);
    await settle();
    expect(received.map((event) => event.type)).toEqual(["stage", "error"]);
    expect(received[1]).toEqual({
      type: "error",
      error: {
        code: "SERVICO_INDISPONIVEL",
        message: "Serviço indisponível no momento. Tente de novo em instantes.",
        requestId: REQUEST_ID,
        retryAfterSeconds: null,
      },
    });
    expect(sse.open).toBe(false);
    expect(openAtClose).toEqual([false]);
    expect(h.exits).toEqual([0]);
  });

  test("a análise que termina depois do encerramento não escreve o result (o write devolve false)", () => {
    const h = harness(async () => undefined);
    const sse = new SseStream();
    h.streams.track(sse, REQUEST_ID);
    h.shutdown("SIGTERM");
    expect(sse.write({ type: "stage", stage: "pontuando", elapsedMs: 9 })).toBe(false);
  });

  test("cada stream leva o requestId da própria requisição", async () => {
    const h = harness(async () => undefined);
    const a = new SseStream();
    const b = new SseStream();
    h.streams.track(a, REQUEST_ID);
    h.streams.track(b, OTHER_REQUEST_ID);
    const bodies = Promise.all([drain(a), drain(b)]);
    expect(h.streams.closeAll()).toBe(2);
    const [rawA, rawB] = await bodies;
    expect(events(rawA)).toMatchObject([{ type: "error", error: { requestId: REQUEST_ID } }]);
    expect(events(rawB)).toMatchObject([{ type: "error", error: { requestId: OTHER_REQUEST_ID } }]);
  });

  test("o stream que abre depois do início do encerramento fecha na hora", async () => {
    const h = harness(() => new Promise(() => undefined));
    h.shutdown("SIGTERM");
    const late = new SseStream();
    h.streams.track(late, REQUEST_ID);
    expect(late.open).toBe(false);
    expect(events(await drain(late))).toMatchObject([{ type: "error", error: { code: "SERVICO_INDISPONIVEL" } }]);
  });

  test("o stream que já terminou sai do registro e não leva o error", async () => {
    const streams = new OpenStreams();
    const sse = new SseStream();
    streams.track(sse, REQUEST_ID);
    expect(streams.size).toBe(1);
    sse.end();
    const raw = await drain(sse);
    await settle();
    expect(streams.size).toBe(0);
    expect(streams.closeAll()).toBe(0);
    expect(raw).toBe("");
  });

  test("o stream ainda não lido, mas já terminado, não é reescrito no encerramento", () => {
    const streams = new OpenStreams();
    const sse = new SseStream();
    streams.track(sse, REQUEST_ID);
    sse.end();
    expect(streams.closeAll()).toBe(0);
    expect(streams.size).toBe(0);
  });

  test("o cliente que já foi embora (readable destruído) sai do registro", async () => {
    const streams = new OpenStreams();
    const sse = new SseStream();
    streams.track(sse, REQUEST_ID);
    sse.readable.destroy();
    await settle();
    expect(streams.size).toBe(0);
  });
});
