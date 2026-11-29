// S-5a por socket real (ADR-030 §8.3 condição 2; emenda da sessão 36 do ADR-007 D5, condição S5a-6): a API no modo
// `ultimo-xff` atrás do GFE simulado (test/support/fake-gfe.ts). O cliente forja o X-Forwarded-For, o GFE acrescenta o
// IP do socket, e a API conta pela última entrada: o limitador antes do JWT e o rate limit por IP caem no mesmo balde,
// o do 127.0.0.1. Controles positivos: sem o GFE e sem o cabeçalho, o balde único; sem o GFE, o valor forjado vence
// (é o que a sonda do HITL-047 parte 3 descarta no Cloud Run antes de o modo ser ligado). Segue o QA-02.
import { request } from "node:http";

import { afterEach, describe, expect, test } from "vitest";

import type { KeyPseudonymizer } from "../src/infrastructure/crypto/hmac-key-pseudonymizer.js";
import { systemClock } from "../src/infrastructure/time/system-clock.js";
import { buildApp } from "../src/presentation/build-app.js";
import { INVALID_ADDRESS_BUCKET } from "../src/presentation/edge/client-address.js";
import { createPreAuthLimitHook, createPreAuthLimiter } from "../src/presentation/edge/pre-auth-limit.js";
import { TEST_AUTHORIZATION, acceptAll } from "./auth-fakes.js";
import { fakeLimits } from "./limit-fakes.js";
import { startFakeGfe, type FakeGfe } from "./support/fake-gfe.js";
import { HAPPY_PATH_TIMEOUT_MS } from "./support/socket-deadlines.js";

let app: ReturnType<typeof buildApp> | undefined;
let gfe: FakeGfe | undefined;
afterEach(async () => {
  await gfe?.close();
  await app?.close();
  gfe = undefined;
  app = undefined;
});

async function listen() {
  // O balde que o limitador antes do JWT vê, antes do HMAC.
  const preAuthBuckets: string[] = [];
  const pseudonymizer: KeyPseudonymizer = {
    pseudonym(_domain, value) {
      preAuthBuckets.push(value);
      return Buffer.from(value).toString("hex");
    },
  };
  const fakes = fakeLimits();
  const instance = buildApp({ accessTokenVerifier: acceptAll, limits: fakes.limits, logger: false, clientIpSource: "ultimo-xff" });
  const limiter = createPreAuthLimiter(systemClock, pseudonymizer);
  instance.post("/probe/troca", { onRequest: createPreAuthLimitHook(limiter, "auth_troca") }, async () => ({ ok: true }));
  instance.get("/probe/protegida", async () => ({ ok: true }));
  await instance.listen({ host: "127.0.0.1", port: 0 });
  app = instance;
  const address = instance.server.address();
  if (address === null || typeof address === "string") throw new Error("sem porta");
  return { port: address.port, preAuthBuckets, rateBuckets: () => fakes.rate.calls.map((call) => call.subject.clientAddress) };
}

/** Um pedido HTTP/1.1 cru pelo socket, com a lista de cabeçalhos exata (um cabeçalho pode vir repetido). */
function send(port: number, method: string, path: string, headers: readonly [string, string][] = []): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, agent: false, signal: AbortSignal.timeout(HAPPY_PATH_TIMEOUT_MS) }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    for (const [name, value] of headers) {
      const current = req.getHeader(name);
      req.setHeader(name, current === undefined ? value : [...(Array.isArray(current) ? current : [String(current)]), value]);
    }
    req.on("error", reject);
    req.end(method === "POST" ? "{}" : undefined);
  });
}

const troca = (port: number, forged?: string) =>
  send(port, "POST", "/probe/troca", [["authorization", TEST_AUTHORIZATION], ["content-type", "application/json"], ...(forged === undefined ? [] : [["x-forwarded-for", forged] as [string, string]])]);
const protegida = (port: number, extra: readonly [string, string][] = []) =>
  send(port, "GET", "/probe/protegida", [["authorization", TEST_AUTHORIZATION], ...extra]);

describe("atrás do GFE simulado (socket real)", () => {
  test("o cliente forja o X-Forwarded-For: o limitador antes do JWT conta pelo 127.0.0.1, e a 11ª troca dá 429", async () => {
    const api = await listen();
    gfe = await startFakeGfe(api.port);
    for (let i = 0; i < 10; i += 1) expect(await troca(gfe.port, `203.0.113.${String(i)}`)).toBe(200);
    expect(await troca(gfe.port, "203.0.113.7")).toBe(429);
    expect(new Set(api.preAuthBuckets)).toEqual(new Set(["v4:127.0.0.1"]));
    expect(gfe.forwarded()).toBe(11);
  });

  test("o rate limit por IP cai no mesmo balde do limitador antes do JWT", async () => {
    const api = await listen();
    gfe = await startFakeGfe(api.port);
    expect(await troca(gfe.port, "203.0.113.7")).toBe(200);
    expect(await protegida(gfe.port, [["x-forwarded-for", "203.0.113.7"]])).toBe(200);
    expect(api.preAuthBuckets).toEqual(["v4:127.0.0.1"]);
    expect(api.rateBuckets()).toEqual(["v4:127.0.0.1", "v4:127.0.0.1"]);
  });

  test("o cabeçalho repetido pelo cliente: o Node junta, o GFE acrescenta, e vale a do GFE", async () => {
    const api = await listen();
    gfe = await startFakeGfe(api.port);
    expect(await protegida(gfe.port, [["x-forwarded-for", "203.0.113.7"], ["x-forwarded-for", "198.51.100.9"]])).toBe(200);
    expect(api.rateBuckets()).toEqual(["v4:127.0.0.1"]);
  });

  test("sem cabeçalho do cliente: o GFE cria o seu, e é ele que vale", async () => {
    const api = await listen();
    gfe = await startFakeGfe(api.port);
    expect(await protegida(gfe.port)).toBe(200);
    expect(api.rateBuckets()).toEqual(["v4:127.0.0.1"]);
  });
});

describe("controles positivos, sem o GFE", () => {
  test("sem o cabeçalho, todo pedido cai no balde único (nunca no socket)", async () => {
    const api = await listen();
    expect(await troca(api.port)).toBe(200);
    expect(await protegida(api.port)).toBe(200);
    expect(api.preAuthBuckets).toEqual([INVALID_ADDRESS_BUCKET]);
    expect(api.rateBuckets()).toEqual([INVALID_ADDRESS_BUCKET, INVALID_ADDRESS_BUCKET]);
  });

  test("sem o GFE, o valor forjado vence: é o que a sonda descarta antes de o modo ser ligado", async () => {
    const api = await listen();
    expect(await protegida(api.port, [["x-forwarded-for", "203.0.113.7"]])).toBe(200);
    expect(api.rateBuckets()).toEqual(["v4:203.0.113.7"]);
  });
});
