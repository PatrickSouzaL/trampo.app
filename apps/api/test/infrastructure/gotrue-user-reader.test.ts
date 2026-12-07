// F1-PORTAL-05 (ADR-029 §7 P1 a P3; condições P-1 a P-4): a identidade da conta lida no GoTrue (`GET /auth/v1/user`)
// com o Bearer do próprio usuário e a chave publishable, contra um GoTrue simulado em socket real. Só o e-mail, os
// provedores (fora da lista, `outro`) e a data da conta saem; o nome e a foto do IdP, o id e o telefone nunca. Prazo,
// teto, redirecionamento, status e forma errada são `{ ok: false }`; nunca rejeita.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, test } from "vitest";

import { GOTRUE_USER_READER_POLICY, createGotrueUserReader } from "../../src/infrastructure/supabase/gotrue-user-reader.js";
import { HAPPY_PATH_TIMEOUT_MS } from "../support/socket-deadlines.js";

const PUBLISHABLE = "sb_publishable_leitura-de-usuario";
// Montados em tempo de execução (cuidados 14, 35 e 38): nenhum literal com cara de token nem de e-mail.
const TOKEN = ["eyJhbGciOiJFUzI1NiJ9", "eyJzdWIiOiJ1c3VhcmlvIn0", "YXNzaW5hdHVyYQ"].join(".");
const EMAIL = ["pessoa", "exemplo.invalid"].join("@");
const CANARY_NAME = "NomeCanarioDoIdp";

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage["headers"];
}

type Reply = (response: ServerResponse) => void;

const json = (status: number, body: unknown): Reply => (response) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(typeof body === "string" ? body : JSON.stringify(body));
};

const USER = {
  id: "6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f",
  aud: "authenticated",
  role: "authenticated",
  email: EMAIL,
  phone: "5511999999999",
  created_at: "2026-11-01T10:00:00.123456Z",
  last_sign_in_at: "2026-12-07T10:00:00Z",
  app_metadata: { provider: "github", providers: ["github", "google"] },
  user_metadata: { full_name: CANARY_NAME, avatar_url: "https://avatars.exemplo.test/u/1" },
  identities: [{ provider: "github", identity_data: { name: CANARY_NAME } }],
};

let server: ReturnType<typeof createServer> | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

async function start(reply: Reply): Promise<{ url: URL; seen: Seen[] }> {
  const seen: Seen[] = [];
  server = createServer((request, response) => {
    seen.push({ method: request.method ?? "", url: request.url ?? "", headers: request.headers });
    reply(response);
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return { url: new URL(`http://127.0.0.1:${(server?.address() as AddressInfo).port}`), seen };
}

const read = async (url: URL, timeoutMs = HAPPY_PATH_TIMEOUT_MS) =>
  createGotrueUserReader({ url, publishableKey: PUBLISHABLE, timeoutMs }).read(TOKEN, new AbortController().signal);

describe("a leitura com o Bearer do próprio usuário (P-1)", () => {
  test("GET /auth/v1/user, só o apikey publishable, o Bearer e o accept; nenhum corpo", async () => {
    const { url, seen } = await start(json(200, USER));
    await read(url);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.method).toBe("GET");
    expect(seen[0]?.url).toBe("/auth/v1/user");
    expect(seen[0]?.headers["apikey"]).toBe(PUBLISHABLE);
    expect(seen[0]?.headers["authorization"]).toBe(`Bearer ${TOKEN}`);
    const own = Object.keys(seen[0]?.headers ?? {}).filter((name) => !["host", "connection", "accept-encoding", "accept-language", "sec-fetch-mode", "user-agent"].includes(name));
    expect(own.sort()).toEqual(["accept", "apikey", "authorization"]);
    expect(GOTRUE_USER_READER_POLICY.outboundHeaders).toEqual(["apikey", "authorization", "accept"]);
  });

  // Montadas em tempo de execução (cuidado 14): o gitleaks varre o patch de cada commit.
  test.each([["sb", "secret", "nunca-123"].join("_"), [["eyJhbGciOiJIUzI1NiJ9"].join(""), "legada"].join("."), ""])("chave que não é publishable (%j) lança no boot", (publishableKey) => {
    expect(() => createGotrueUserReader({ url: new URL("http://127.0.0.1:9"), publishableKey })).toThrow(/publishable/);
  });
});

describe("a projeção estrita (P-2)", () => {
  test("só o e-mail, os provedores em ordem e a data da conta em UTC com milissegundos", async () => {
    const { url } = await start(json(200, USER));
    const result = await read(url);
    expect(result).toStrictEqual({ ok: true, identity: { email: EMAIL, providers: ["github", "google"], createdAt: "2026-11-01T10:00:00.123Z" } });
    expect(JSON.stringify(result)).not.toContain(CANARY_NAME);
    expect(JSON.stringify(result)).not.toContain("avatars");
    expect(JSON.stringify(result)).not.toContain(USER.id);
  });

  test("provedor fora da lista vira `outro`, sem repetição e na ordem fixa; sem `providers`, vale o `provider`", async () => {
    const { url } = await start(json(200, { ...USER, app_metadata: { provider: "gitlab", providers: ["google", "gitlab", "azure", "google"] } }));
    expect(await read(url)).toMatchObject({ ok: true, identity: { providers: ["google", "outro"] } });
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    const second = await start(json(200, { ...USER, app_metadata: { provider: "google" } }));
    expect(await read(second.url)).toMatchObject({ ok: true, identity: { providers: ["google"] } });
  });

  test("sem provedor nenhum no app_metadata: a lista vazia", async () => {
    const { url } = await start(json(200, { ...USER, app_metadata: {} }));
    expect(await read(url)).toMatchObject({ ok: true, identity: { providers: [] } });
  });

  test("sem e-mail (o IdP não deu): `null`", async () => {
    const { url } = await start(json(200, { ...USER, email: "" }));
    expect(await read(url)).toMatchObject({ ok: true, identity: { email: null } });
  });

  test.each<[string, unknown]>([
    ["e-mail fora da forma", { ...USER, email: "nao-e-email" }],
    ["sem a data da conta", { ...USER, created_at: undefined }],
    ["data inválida", { ...USER, created_at: "ontem" }],
    ["sem o app_metadata", { ...USER, app_metadata: undefined }],
    ["provedores que não são lista", { ...USER, app_metadata: { providers: "github" } }],
    ["um array no lugar do usuário", [USER]],
    ["JSON inválido", "{nao"],
    ["poluição de protótipo", '{"__proto__":{"email":"x"},"email":"x"}'],
  ])("forma errada (%s): `{ ok: false }`", async (_name, body) => {
    const { url } = await start(json(200, body));
    expect(await read(url)).toStrictEqual({ ok: false });
  });
});

describe("a falha fechada (P-3)", () => {
  test.each([401, 403, 404, 429, 500, 503])("status %i: `{ ok: false }`", async (status) => {
    const { url } = await start(json(status, { code: status, error_code: "x", msg: "y" }));
    expect(await read(url)).toStrictEqual({ ok: false });
  });

  test("redirecionamento não é seguido (o token iria a outro host)", async () => {
    const other = await start(json(200, USER));
    const otherUrl = other.url;
    const first = server;
    server = undefined;
    const { url } = await start((response) => {
      response.writeHead(302, { location: `${otherUrl.origin}/auth/v1/user` });
      response.end();
    });
    expect(await read(url)).toStrictEqual({ ok: false });
    expect(other.seen).toHaveLength(0);
    await new Promise<void>((resolve) => first?.close(() => resolve()));
  });

  test("resposta acima do teto de 32 KiB: `{ ok: false }`", async () => {
    const { url } = await start(json(200, { ...USER, user_metadata: { big: "x".repeat(GOTRUE_USER_READER_POLICY.maxResponseBytes) } }));
    expect(await read(url)).toStrictEqual({ ok: false });
  });

  test("GoTrue que não responde: `{ ok: false }` no prazo", async () => {
    const { url } = await start(() => undefined);
    const started = Date.now();
    expect(await read(url, 150)).toStrictEqual({ ok: false });
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  test("ninguém escutando, com o prazo padrão de produção: `{ ok: false }`", async () => {
    const reader = createGotrueUserReader({ url: new URL("http://127.0.0.1:9"), publishableKey: PUBLISHABLE });
    expect(await reader.read(TOKEN, new AbortController().signal)).toStrictEqual({ ok: false });
  });

  test("a política: prazo de 1.500 ms e teto de 32 KiB", () => {
    expect(GOTRUE_USER_READER_POLICY.timeoutMs).toBe(1_500);
    expect(GOTRUE_USER_READER_POLICY.maxResponseBytes).toBe(32 * 1024);
  });
});
