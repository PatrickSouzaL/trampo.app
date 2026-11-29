// F1-EXT-10 (ADR-025 §6.7; ADR-031 D4): a avaliação no BFF falso, sem navegador. O falso nunca fica mais permissivo que
// a API: origem exata, o caminho cru pela regex fechada, o corpo de até 256 bytes, o JSON declarado, o Bearer de uma
// sessão viva, o parâmetro e o corpo do contrato, sempre antes de qualquer roteiro. A análise só fica guardada com a
// opção do histórico ligada, e o 404 da não guardada é o PROIBIDO da rota inexistente, com o id do servidor.
import { randomUUID } from "node:crypto";
import { type IncomingHttpHeaders, type Server, createServer, request } from "node:http";
import type { AddressInfo } from "node:net";

import { ApiErrorSchema, analysisFeedbackPath } from "@trampo/contracts/api";
import { AuthSessionResponseSchema } from "@trampo/contracts/auth";
import { ANALYSIS_FEEDBACK_BODY_MAX_BYTES } from "@trampo/contracts/limits";
import { afterEach, describe, expect, test } from "vitest";

import { buildAuthorizeUrl } from "../src/auth/authorize-url";
import { createPkcePair, createState } from "../src/auth/pkce";
import { FEEDBACK_SCRIPTS, FakeScriptSchema, createFakeAuth } from "./e2e/support/fake-auth";
import { type FakeEnvironment, type Handler, createFakeEnvironment } from "./e2e/support/fake-servers";
import { REPORT } from "./fixtures/stream";

const ID = "abcdefghijklmnopabcdefghijklmnop";
const ORIGIN = `chrome-extension://${ID}`;
const REDIRECT = `https://${ID}.chromiumapp.org/auth`;
const TEXT = `Vaga de pessoa desenvolvedora TypeScript. ${"Requisitos e responsabilidades da vaga. ".repeat(6)}`;
const ANALYSIS = REPORT.analysisId;
const CONCORDO = { agreement: "concordo", reason: null };

const analyzeBody = () => ({
  schemaVersion: 1,
  requestId: randomUUID(),
  source: { platform: "texto_colado", extractorVersion: "colado-1" },
  job: { titleHint: null, text: TEXT, clientTruncated: false },
  mode: "auto",
});
const bearer = (token: string) => `Bearer ${token}`;

async function login(auth: Pick<ReturnType<typeof createFakeAuth>, "authorize" | "exchange">) {
  const { verifier, challenge } = await createPkcePair();
  const url = new URL(buildAuthorizeUrl({ supabaseOrigin: "https://localhost:47444", provider: "github", redirectUri: REDIRECT, state: createState(), challenge }));
  const code = String(new URL(String(auth.authorize(url.searchParams).location)).searchParams.get("code"));
  return AuthSessionResponseSchema.parse(auth.exchange({ schemaVersion: 1, authCode: code, codeVerifier: verifier }).body);
}

async function session() {
  const auth = createFakeAuth({ extensionId: ID, now: () => 0 });
  return { auth, ...(await login(auth)) };
}

/** O id do servidor do `ApiError` respondido, conferido pelo contrato. */
const serverId = (body: unknown): string | null => ApiErrorSchema.parse(body).requestId;

describe("fake-auth: a avaliação (ADR-031 D4)", () => {
  test("sem a opção do histórico, a análise não fica guardada: 404 PROIBIDO com o id do servidor, e o registro", async () => {
    const { auth, accessToken } = await session();
    expect(auth.analyze(analyzeBody(), bearer(accessToken)).status).toBe(200);
    const reply = auth.feedback(ANALYSIS, CONCORDO, bearer(accessToken));
    expect(reply.status).toBe(404);
    expect(ApiErrorSchema.parse(reply.body).code).toBe("PROIBIDO");
    const snap = auth.snapshot();
    expect(serverId(reply.body)).toBe(snap.serverRequestIds.at(-1));
    expect(snap.feedbacks).toEqual([{ analysisId: ANALYSIS, agreement: "concordo", reason: null, access: 0, resposta: "404" }]);
    expect(snap.counters.feedback).toEqual({ ok: 0, recusado: 1 });
    expect(snap.refusals.at(-1)).toBe("feedback:nao_guardada");
  });

  test("com a opção ligada, a análise do stream entregue fica guardada: 204", async () => {
    const { auth, accessToken } = await session();
    auth.script({ historico: true });
    auth.analyze(analyzeBody(), bearer(accessToken));
    expect(auth.feedback(ANALYSIS, { agreement: "discordo", reason: "outro" }, bearer(accessToken))).toEqual({ status: 204 });
    expect(auth.snapshot().feedbacks).toEqual([{ analysisId: ANALYSIS, agreement: "discordo", reason: "outro", access: 0, resposta: "204" }]);
    expect(auth.snapshot().counters.feedback).toEqual({ ok: 1, recusado: 0 });
  });

  test("a opção ligada depois da análise não a guarda; desligada de novo, a análise seguinte também não", async () => {
    const { auth, accessToken } = await session();
    auth.analyze(analyzeBody(), bearer(accessToken));
    auth.script({ historico: true });
    expect(auth.feedback(ANALYSIS, CONCORDO, bearer(accessToken)).status).toBe(404);
    const outro = await session();
    outro.auth.script({ historico: false });
    outro.auth.analyze(analyzeBody(), bearer(outro.accessToken));
    expect(outro.auth.feedback(ANALYSIS, CONCORDO, bearer(outro.accessToken)).status).toBe(404);
  });

  test("o roteiro da análise não guarda: só o stream padrão", async () => {
    const { auth, accessToken } = await session();
    auth.script({ historico: true, analyze: ["silencio", "503"] });
    auth.analyze(analyzeBody(), bearer(accessToken));
    auth.analyze(analyzeBody(), bearer(accessToken));
    expect(auth.feedback(ANALYSIS, CONCORDO, bearer(accessToken)).status).toBe(404);
  });

  test.each(FEEDBACK_SCRIPTS.map((s) => [s] as const))("roteiro %s: o ApiError do código, com o id do servidor, e o registro", async (step) => {
    const { auth, accessToken } = await session();
    auth.script({ historico: true, feedback: [step] });
    auth.analyze(analyzeBody(), bearer(accessToken));
    const reply = auth.feedback(ANALYSIS, CONCORDO, bearer(accessToken));
    const code = { "401": "NAO_AUTENTICADO", "429": "LIMITE_DE_TAXA", "503": "SERVICO_INDISPONIVEL" }[step];
    expect(reply.status).toBe(Number(step));
    expect(ApiErrorSchema.parse(reply.body).code).toBe(code);
    expect(serverId(reply.body)).toBe(auth.snapshot().serverRequestIds.at(-1));
    expect(auth.snapshot().roteiro).toEqual([`feedback:${step}`]);
    expect(auth.snapshot().feedbacks.at(-1)?.resposta).toBe(step);
    // O passo foi consumido: o pedido seguinte é o normal.
    expect(auth.feedback(ANALYSIS, CONCORDO, bearer(accessToken))).toEqual({ status: 204 });
  });

  test.each<[string, (token: string) => [string, unknown, string | undefined], string]>([
    ["sem Bearer", () => [ANALYSIS, CONCORDO, undefined], "feedback:bearer"],
    ["Bearer de fora", () => [ANALYSIS, CONCORDO, bearer("a.b.c")], "feedback:bearer"],
    ["parâmetro fora do UUID", (t) => ["nao-e-uuid", CONCORDO, bearer(t)], "feedback:parametro"],
    ["corpo com chave extra", (t) => [ANALYSIS, { ...CONCORDO, userId: ANALYSIS }, bearer(t)], "feedback:corpo"],
    ["corpo com motivo livre", (t) => [ANALYSIS, { agreement: "discordo", reason: "texto" }, bearer(t)], "feedback:corpo"],
  ])("%s: recusado antes do roteiro, que fica pendente", async (_caso, args, motivo) => {
    const { auth, accessToken } = await session();
    auth.script({ historico: true, feedback: ["503"] });
    auth.analyze(analyzeBody(), bearer(accessToken));
    const [analysisId, body, authorization] = args(accessToken);
    const reply = auth.feedback(analysisId, body, authorization);
    expect([400, 401]).toContain(reply.status);
    expect(auth.snapshot().refusals).toEqual([motivo]);
    expect(auth.snapshot().feedbacks).toEqual([]);
    expect(auth.feedback(ANALYSIS, CONCORDO, bearer(accessToken)).status).toBe(503);
  });

  test("o access de uma sessão revogada não avalia", async () => {
    const { auth, accessToken } = await session();
    auth.revoke();
    expect(auth.feedback(ANALYSIS, CONCORDO, bearer(accessToken)).status).toBe(401);
  });

  test("o roteiro tem forma fechada", () => {
    expect(FakeScriptSchema.safeParse({ historico: true }).success).toBe(true);
    expect(FakeScriptSchema.safeParse({ historico: false }).success).toBe(true);
    expect(FakeScriptSchema.safeParse({ feedback: ["401", "429", "503", "401"] }).success).toBe(true);
    expect(FakeScriptSchema.safeParse({ feedback: [] }).success).toBe(false);
    expect(FakeScriptSchema.safeParse({ feedback: ["401", "401", "401", "401", "401"] }).success).toBe(false);
    expect(FakeScriptSchema.safeParse({ feedback: ["404"] }).success).toBe(false);
    expect(FakeScriptSchema.safeParse({ historico: "sim" }).success).toBe(false);
  });
});

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise((resolve) => {
          s.closeAllConnections();
          s.close(resolve);
        }),
    ),
  );
});

async function serve(handler: Handler): Promise<number> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

interface Reply {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

function call(port: number, path: string, headers: Record<string, string>, body?: string, method = "POST"): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

describe("fake-servers: a avaliação pelo HTTP", () => {
  let env: FakeEnvironment;
  async function bff(historico = true) {
    let auth: ReturnType<typeof createFakeAuth> | undefined;
    env = createFakeEnvironment({ extensionId: ID, now: () => 0, controlToken: "segredo-de-teste", createAuth: (extensionId, now) => (auth = createFakeAuth({ extensionId, now })) });
    const port = await serve(env.bff);
    const fake = auth as ReturnType<typeof createFakeAuth>;
    const s = await login(fake);
    fake.script({ historico });
    fake.analyze(analyzeBody(), bearer(s.accessToken));
    return { port, token: s.accessToken };
  }
  const json = (token: string) => ({ origin: ORIGIN, "content-type": "application/json", authorization: bearer(token) });
  const PATH = analysisFeedbackPath(ANALYSIS);

  test("204 com CORS e no-store; o registro do pedido só com a presença do Authorization", async () => {
    const { port, token } = await bff();
    const reply = await call(port, PATH, json(token), JSON.stringify(CONCORDO));
    expect(reply.status).toBe(204);
    expect(reply.headers).toMatchObject({ "access-control-allow-origin": ORIGIN, vary: "Origin", "cache-control": "no-store" });
    expect(env.state().requests.at(-1)).toEqual({ server: "bff", method: "POST", path: PATH, origin: ORIGIN, authorization: true, cookie: false });
  });

  test("404 PROIBIDO da análise não guardada, em JSON", async () => {
    const { port, token } = await bff(false);
    const reply = await call(port, PATH, json(token), JSON.stringify(CONCORDO));
    expect(reply.status).toBe(404);
    expect(ApiErrorSchema.parse(JSON.parse(reply.body)).code).toBe("PROIBIDO");
  });

  test.each([
    `/v1/analyses/${ANALYSIS.toUpperCase()}/feedback`,
    `/v1/analyses/${ANALYSIS}/feedback/`,
    `/v1/analyses/${ANALYSIS}/feedback?x=1`,
    `/v1/analyses/../${ANALYSIS}/feedback`,
    `/v1/analyses/${ANALYSIS.slice(0, 35)}%2F/feedback`,
    `//v1/analyses/${ANALYSIS}/feedback`,
    "/v1/analyses/feedback",
  ])("o caminho cru fora da regex (%s): 404 de rota desconhecida, sem chegar ao falso", async (path) => {
    const { port, token } = await bff();
    const reply = await call(port, path, json(token), JSON.stringify(CONCORDO));
    expect(reply.status).toBe(404);
    expect(reply.body).toBe("");
    expect(env.state().auth.feedbacks).toEqual([]);
  });

  test("outra origem: 403 sem CORS", async () => {
    const { port, token } = await bff();
    const reply = await call(port, PATH, { ...json(token), origin: "https://evil.test" }, JSON.stringify(CONCORDO));
    expect(reply.status).toBe(403);
    expect(reply.headers["access-control-allow-origin"]).toBeUndefined();
  });

  test("corpo acima de 256 bytes: 413; com o teto exato, segue às barreiras do falso", async () => {
    const { port, token } = await bff();
    const over = await call(port, PATH, json(token), " ".repeat(ANALYSIS_FEEDBACK_BODY_MAX_BYTES + 1));
    expect(over.status).toBe(413);
    const exact = JSON.stringify(CONCORDO).padEnd(ANALYSIS_FEEDBACK_BODY_MAX_BYTES, " ");
    expect((await call(port, PATH, json(token), exact)).status).toBe(204);
  });

  test("sem JSON declarado: 415; JSON inválido: 400; método GET: 405", async () => {
    const { port, token } = await bff();
    expect((await call(port, PATH, { ...json(token), "content-type": "text/plain" }, JSON.stringify(CONCORDO))).status).toBe(415);
    expect((await call(port, PATH, json(token), "{")).status).toBe(400);
    expect((await call(port, PATH, json(token), undefined, "GET")).status).toBe(405);
    expect(env.state().auth.feedbacks).toEqual([]);
  });

  test("o preflight da avaliação responde como o das outras rotas", async () => {
    const { port } = await bff();
    const reply = await call(port, PATH, { origin: ORIGIN }, undefined, "OPTIONS");
    expect(reply.status).toBe(204);
    expect(reply.headers).toMatchObject({ "access-control-allow-methods": "POST", "access-control-allow-headers": "authorization, content-type" });
  });
});
