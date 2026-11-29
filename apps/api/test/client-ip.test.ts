// S-5a (ADR-030 §8.2 D2 e §8.3 condição 2; emenda da sessão 36 do ADR-007 D5 e do ADR-014 D4 e D10): o ponto único do
// IP do cliente. No modo `ultimo-xff`, só a última entrada do X-Forwarded-For, conferida por net.isIP; fora da forma, o
// balde único, nunca outra posição e nunca o socket. O limitador antes do JWT e o rate limit por IP leem o mesmo
// `request.clientIp`. A prova por socket real, atrás do GFE simulado, está no client-ip-socket.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import fc from "fast-check";
import { afterEach, describe, expect, test } from "vitest";

import { createHmacKeyPseudonymizer } from "../src/infrastructure/crypto/hmac-key-pseudonymizer.js";
import { buildApp, type BuildAppOptions } from "../src/presentation/build-app.js";
import { INVALID_ADDRESS_BUCKET } from "../src/presentation/edge/client-address.js";
import { lastForwardedForAddress } from "../src/presentation/edge/client-ip.js";
import { createPreAuthLimitHook, createPreAuthLimiter } from "../src/presentation/edge/pre-auth-limit.js";
import { systemClock } from "../src/infrastructure/time/system-clock.js";
import { TEST_AUTHORIZATION, acceptAll } from "./auth-fakes.js";
import { fakeLimits } from "./limit-fakes.js";

const PEPPER = "pimenta-de-teste-com-mais-de-32-bytes-0123456789";

describe("lastForwardedForAddress: a última entrada, conferida (condições S5a-1 e S5a-2)", () => {
  test.each<[string, string | readonly string[] | undefined, string]>([
    ["uma entrada", "203.0.113.7", "203.0.113.7"],
    ["a do cliente e a do GFE: vale a do GFE", "203.0.113.7, 127.0.0.1", "127.0.0.1"],
    ["três entradas, sem espaço", "203.0.113.7,198.51.100.9,127.0.0.1", "127.0.0.1"],
    ["IPv6", "2001:db8::1", "2001:db8::1"],
    ["IPv4 do cliente e IPv6 do GFE", "203.0.113.7, 2001:db8::5", "2001:db8::5"],
    ["IPv4 mapeado em IPv6", "203.0.113.7, ::ffff:198.51.100.9", "::ffff:198.51.100.9"],
    ["espaços nas pontas", "  198.51.100.9  ", "198.51.100.9"],
    ["TAB nas pontas da última", "203.0.113.7,\t198.51.100.9\t", "198.51.100.9"],
    ["cabeçalho repetido, já juntado pelo Node", "203.0.113.7, 10.0.0.1, 198.51.100.9", "198.51.100.9"],
    ["cabeçalho repetido como lista", ["203.0.113.7", "198.51.100.9"], "198.51.100.9"],
  ])("%s", (_name, header, expected) => {
    expect(lastForwardedForAddress(header)).toBe(expected);
  });

  test.each<[string, string | readonly string[] | undefined]>([
    ["ausente", undefined],
    ["vazio", ""],
    ["só espaços", "   "],
    ["só vírgula", ","],
    ["vírgula no fim: a última está vazia, e a anterior não vale", "198.51.100.9,"],
    ["vírgula e espaço no fim", "198.51.100.9, "],
    ["com porta", "198.51.100.9:443"],
    ["IPv6 com colchetes", "[2001:db8::1]"],
    ["IPv6 com colchetes e porta", "[2001:db8::1]:443"],
    ["espaço no meio", "203.0.113.7, 198.51.100.9 203.0.113.8"],
    ["palavra", "unknown"],
    ["octeto fora da faixa", "198.51.100.256"],
    ["zero à esquerda", "198.051.100.9"],
    ["caractere nulo", "198.51.100.9\u0000"],
    ["caractere de controle", "203.0.113.7, 198.51.100.9\u0007"],
    ["8 KiB de lixo", "a".repeat(8_192)],
    ["lista com a última vazia", ["198.51.100.9", ""]],
    ["lista vazia", []],
  ])("%s: o balde único", (_name, header) => {
    expect(lastForwardedForAddress(header)).toBe(INVALID_ADDRESS_BUCKET);
  });

  test("200 entradas: a última", () => {
    const header = [...Array.from({ length: 199 }, (_, i) => `203.0.113.${String(i % 250)}`), "198.51.100.9"].join(", ");
    expect(lastForwardedForAddress(header)).toBe("198.51.100.9");
  });

  test("8 KiB de lixo à esquerda não mudam a última", () => {
    expect(lastForwardedForAddress(`${"x".repeat(8_192)}, 198.51.100.9`)).toBe("198.51.100.9");
  });

  test("propriedade: com um IP válido no fim, qualquer coisa à esquerda é ignorada", () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 40 }), { maxLength: 20 }), fc.oneof(fc.ipV4(), fc.ipV6()), (left, ip) => {
        const header = [...left, ip].join(",");
        expect(lastForwardedForAddress(header)).toBe(ip);
      }),
    );
  });

  test("propriedade: nunca devolve uma entrada que não é a última (a primeira válida com a última inválida dá o balde único)", () => {
    fc.assert(
      fc.property(fc.oneof(fc.ipV4(), fc.ipV6()), fc.string({ maxLength: 40 }).filter((s) => !s.includes(",")), (first, last) => {
        const result = lastForwardedForAddress(`${first}, ${last}`);
        expect(result === INVALID_ADDRESS_BUCKET || result === last.trim()).toBe(true);
      }),
    );
  });
});

describe("request.clientIp no buildApp", () => {
  let app: ReturnType<typeof buildApp> | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  function probe(options: Partial<BuildAppOptions> = {}) {
    const fakes = fakeLimits();
    const instance = buildApp({ accessTokenVerifier: acceptAll, limits: fakes.limits, logger: false, ...options });
    instance.get("/probe/ip", async (request) => ({ ip: request.clientIp }));
    app = instance;
    return { instance, fakes };
  }

  const ask = (instance: ReturnType<typeof buildApp>, remoteAddress: string, xff?: string) =>
    instance.inject({
      method: "GET",
      url: "/probe/ip",
      remoteAddress,
      headers: { authorization: TEST_AUTHORIZATION, ...(xff === undefined ? {} : { "x-forwarded-for": xff }) },
    });

  test("padrão (socket, sem TRUST_PROXY): o socket, e o X-Forwarded-For ignorado", async () => {
    const { instance } = probe();
    expect((await ask(instance, "10.0.0.7", "203.0.113.9")).json()).toEqual({ ip: "10.0.0.7" });
  });

  test("socket com TRUST_PROXY: o request.ip do Fastify, que segue os saltos confiáveis", async () => {
    const { instance } = probe({ clientIpSource: "socket", trustProxy: ["10.0.0.0/8"] });
    expect((await ask(instance, "10.0.0.7", "203.0.113.9")).json()).toEqual({ ip: "203.0.113.9" });
  });

  test("ultimo-xff: a última entrada, nunca a primeira nem o socket", async () => {
    const { instance } = probe({ clientIpSource: "ultimo-xff" });
    expect((await ask(instance, "10.0.0.7", "203.0.113.7, 198.51.100.9")).json()).toEqual({ ip: "198.51.100.9" });
  });

  test("ultimo-xff sem o cabeçalho, ou fora da forma: o balde único, nunca o socket", async () => {
    const { instance } = probe({ clientIpSource: "ultimo-xff" });
    expect((await ask(instance, "10.0.0.7")).json()).toEqual({ ip: INVALID_ADDRESS_BUCKET });
    expect((await ask(instance, "10.0.0.7", "198.51.100.9:443")).json()).toEqual({ ip: INVALID_ADDRESS_BUCKET });
  });

  test("ultimo-xff: o rate limit por IP conta pela última entrada", async () => {
    const { instance, fakes } = probe({ clientIpSource: "ultimo-xff" });
    await ask(instance, "10.0.0.7", "203.0.113.7, 198.51.100.9");
    await ask(instance, "10.0.0.7");
    expect(fakes.rate.calls.map((call) => call.subject.clientAddress)).toEqual(["v4:198.51.100.9", INVALID_ADDRESS_BUCKET]);
  });

  test("socket: o rate limit por IP conta pelo socket, como antes", async () => {
    const { instance, fakes } = probe();
    await ask(instance, "10.0.0.7", "203.0.113.7, 198.51.100.9");
    expect(fakes.rate.calls.map((call) => call.subject.clientAddress)).toEqual(["v4:10.0.0.7"]);
  });
});

describe("o limitador antes do JWT pelo request.clientIp", () => {
  let app: ReturnType<typeof buildApp> | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  function troca(options: Partial<BuildAppOptions>, lines?: string[]) {
    const limiter = createPreAuthLimiter(systemClock, createHmacKeyPseudonymizer(PEPPER));
    const instance = buildApp({
      accessTokenVerifier: acceptAll,
      limits: fakeLimits().limits,
      logger: lines === undefined ? false : { level: "trace", stream: { write: (line) => void lines.push(line) } },
      ...options,
    });
    instance.post("/probe/troca", { onRequest: createPreAuthLimitHook(limiter, "auth_troca") }, async () => ({ ok: true }));
    app = instance;
    return instance;
  }

  const post = (instance: ReturnType<typeof buildApp>, xff?: string) =>
    instance.inject({
      method: "POST",
      url: "/probe/troca",
      remoteAddress: "10.0.0.7",
      headers: { authorization: TEST_AUTHORIZATION, "content-type": "application/json", ...(xff === undefined ? {} : { "x-forwarded-for": xff }) },
      payload: "{}",
    });

  test("ultimo-xff: a primeira entrada forjada muda a cada pedido, e o balde é o da última", async () => {
    const instance = troca({ clientIpSource: "ultimo-xff" });
    for (let i = 0; i < 10; i += 1) expect((await post(instance, `203.0.113.${String(i)}, 198.51.100.9`)).statusCode).toBe(200);
    expect((await post(instance, "203.0.113.200, 198.51.100.9")).statusCode).toBe(429);
    // Outra última entrada, outro balde.
    expect((await post(instance, "203.0.113.200, 198.51.100.10")).statusCode).toBe(200);
  });

  test("ultimo-xff sem o cabeçalho: todos no balde único, que enche como qualquer outro", async () => {
    const instance = troca({ clientIpSource: "ultimo-xff" });
    for (let i = 0; i < 10; i += 1) expect((await post(instance)).statusCode).toBe(200);
    expect((await post(instance, "198.51.100.9:443")).statusCode).toBe(429);
  });

  test("SR-12 no modo ultimo-xff: nenhum IP no log, inclusive no 429", async () => {
    const lines: string[] = [];
    const instance = troca({ clientIpSource: "ultimo-xff" }, lines);
    for (let i = 0; i < 11; i += 1) await post(instance, "203.0.113.77, 198.51.100.77");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      for (const ip of ["203.0.113.77", "198.51.100.77", "10.0.0.7"]) expect(line).not.toContain(ip);
    }
  });
});

describe("nenhum leitor de IP fora do client-ip.ts (condição S5a-5)", () => {
  const SRC = join(import.meta.dirname, "..", "src");
  const READERS = [/\brequest\.ips?\b/, /["']x-forwarded-for["']/i, /["']x-real-ip["']/i, /["']forwarded["']/i, /\.raw\.socket\b/, /\bremoteAddress\b/];

  function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith(".ts") ? [join(dir, entry.name)] : [],
    );
  }

  test("o grep do código (comentários não contam) só acha o client-ip.ts", () => {
    const hits = files(SRC)
      .filter((file) => {
        const code = readFileSync(file, "utf8")
          .split(/\r?\n/)
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join("\n");
        return READERS.some((pattern) => pattern.test(code));
      })
      .map((file) => relative(SRC, file).replaceAll("\\", "/"));
    expect(hits).toEqual(["presentation/edge/client-ip.ts"]);
  });

  test("controle positivo: o detector acha um leitor plantado", () => {
    expect(READERS.some((pattern) => pattern.test('const ip = request.ip;'))).toBe(true);
    expect(READERS.some((pattern) => pattern.test('headers["X-Forwarded-For"]'))).toBe(true);
  });
});
