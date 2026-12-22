// ADR-037 fatia 4 (D5, SR-35): a leitura do aceite antes do envio. Só o 200 com as duas opções ligadas libera a empresa e
// o link; tudo o mais é `false`, sem rejeitar e dentro do prazo curto.
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, test, vi } from "vitest";

import { ACCOUNT_SETTINGS_PATH, type FetchLike, IDENTITY_CONSENT_POLICY, createApiClient } from "../src/api/api-client";

const ORIGIN = "https://api.trampo.test";
const TOKEN = "aaa.bbb.ccc";
const answer = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const ON = { analysisHistory: true, jobIdentity: true };

function client(respond: (init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return respond(init);
  };
  return { api: createApiClient({ apiOrigin: ORIGIN, fetch }), calls };
}

afterEach(() => vi.useRealTimers());

describe("identityAllowed", () => {
  test("as duas ligadas: true, num GET sem corpo, com o Bearer e as opções do B9", async () => {
    const { api, calls } = client(() => answer(ON));
    await expect(api.identityAllowed(TOKEN)).resolves.toBe(true);
    expect(calls).toEqual([
      {
        url: `${ORIGIN}/v1/account/settings`,
        init: {
          method: "GET",
          headers: { accept: "application/json", authorization: `Bearer ${TOKEN}` },
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          signal: expect.any(AbortSignal) as AbortSignal,
        },
      },
    ]);
  });

  test("o caminho e os campos são os do contrato da API (lidos do texto: o subpath `account` é proibido aqui, F-02)", () => {
    const contract = readFileSync(new URL("../../../packages/contracts/src/account.ts", import.meta.url), "utf8");
    expect(contract).toContain(`settings: '${ACCOUNT_SETTINGS_PATH}'`);
    const schema = /AccountSettingsSchema = z\s*\.strictObject\(\{([\s\S]*?)\}\)/.exec(contract)?.[1] ?? "";
    expect([...schema.matchAll(/\b([A-Za-z]{1,40}): z\.boolean\(\)/g)].map((match) => match[1])).toEqual(["analysisHistory", "jobIdentity"]);
  });

  test.each([
    ["só o histórico", { analysisHistory: true, jobIdentity: false }],
    ["só a identificação", { analysisHistory: false, jobIdentity: true }],
    ["a API de antes, sem o campo", { analysisHistory: true }],
    ["texto no lugar do booleano", { analysisHistory: true, jobIdentity: "true" }],
    ["chave a mais", { ...ON, extra: 1 }],
    ["lista", [ON]],
    ["JSON quebrado", "{"],
    ["vazio", ""],
    ["acima do teto", " ".repeat(IDENTITY_CONSENT_POLICY.responseMaxBytes) + JSON.stringify(ON)],
  ])("200 com %s: false", async (_caso, body) => {
    await expect(client(() => answer(body)).api.identityAllowed(TOKEN)).resolves.toBe(false);
  });

  test.each([201, 401, 403, 404, 429, 500, 503])("status %s, mesmo com o corpo certo: false", async (status) => {
    await expect(client(() => answer(ON, status)).api.identityAllowed(TOKEN)).resolves.toBe(false);
  });

  test("os limites: 1,5 s e 1 KiB", () => {
    expect(IDENTITY_CONSENT_POLICY).toEqual({ timeoutMs: 1_500, responseMaxBytes: 1_024 });
    expect(Object.isFrozen(IDENTITY_CONSENT_POLICY)).toBe(true);
  });

  test("rede fora do ar: false; token fora da forma ou sinal já abortado: false, sem rede", async () => {
    await expect(client(() => Promise.reject(new Error("rede"))).api.identityAllowed(TOKEN)).resolves.toBe(false);
    const { api, calls } = client(() => answer(ON));
    await expect(api.identityAllowed("não é jwt")).resolves.toBe(false);
    await expect(api.identityAllowed(TOKEN, AbortSignal.abort())).resolves.toBe(false);
    expect(calls).toHaveLength(0);
  });

  const hanging = (init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("abortado"))));

  test("o prazo: 1,5 s e nada mais", async () => {
    vi.useFakeTimers();
    let settled: boolean | undefined;
    const pending = client(hanging).api.identityAllowed(TOKEN).then((value) => (settled = value));
    await vi.advanceTimersByTimeAsync(1_499);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(settled).toBe(false);
  });

  test("o cancelamento de quem chama derruba o pedido na hora", async () => {
    // Com o relógio parado, o prazo não pode ser quem termina a espera.
    vi.useFakeTimers();
    const controller = new AbortController();
    let settled: boolean | undefined;
    void client(hanging).api.identityAllowed(TOKEN, controller.signal).then((value) => (settled = value));
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
  });
});
