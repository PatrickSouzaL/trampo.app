// F1-EXT-10 (ADR-025 §6.7 D29 e D31): a avaliação no Service Worker. Só o relatório que o SW entregou àquela porta,
// uma avaliação em curso por porta, os portões antes de qualquer rede, o 401 com o token capturado no envio e um reenvio
// só, a tabela de cada resposta e o log só com a lista fechada (nunca o id, o token, o status nem o corpo).
import { ANALYSIS_FEEDBACK_ROUTE } from "@trampo/contracts/api";
import { describe, expect, test, vi } from "vitest";

import type { ApiCall, ApiResult } from "../src/api/api-client";
import { FEEDBACK_LOG_REASONS, type FeedbackServiceDeps, createFeedbackService } from "../src/api/feedback-service";
import { type FeedbackRating, type WorkerToPanel, WorkerToPanelSchema } from "../src/messaging/protocol";
import type { PanelPort } from "../src/messaging/worker-port";

const TOKEN = "tok.um.aaa";
const RENOVADO = "tok.dois.bbb";
const RELATORIO = "0b7d4b1e-5c3a-4f2e-8d6c-1a2b3c4d5e6f";
const OUTRO = "3d8f0a6e-2b4c-4e7a-9c1d-5f6a7b8c9d0e";
const SERVIDOR = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const SERVIDOR2 = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

const CONCORDO: FeedbackRating = { analysisId: RELATORIO, agreement: "concordo", reason: null };
const DISCORDO: FeedbackRating = { analysisId: RELATORIO, agreement: "discordo", reason: "veredito_errado" };

const error = (code: string, requestId: string | null = SERVIDOR) => JSON.stringify({ code, message: "Mensagem do servidor.", requestId, retryAfterSeconds: null });
const status = (code: number, body = ""): ApiResult => ({ ok: true, status: code, body });
const NO_CONTENT = status(204);

function fakePort() {
  const received: WorkerToPanel[] = [];
  const port = {
    name: "p",
    postMessage: vi.fn((m: WorkerToPanel) => void received.push(m)),
    disconnect: vi.fn(),
    onMessage: { addListener: vi.fn() },
    onDisconnect: { addListener: vi.fn() },
  } satisfies PanelPort;
  return { port, received };
}

function setup(responses: Array<ApiResult | Error> = [NO_CONTENT], over: Partial<FeedbackServiceDeps> = {}) {
  const calls: ApiCall[] = [];
  const queue = [...responses];
  const post = vi.fn(async (call: ApiCall): Promise<ApiResult> => {
    calls.push(structuredClone(call));
    const next = queue.shift() ?? NO_CONTENT;
    if (next instanceof Error) throw next;
    return next;
  });
  const panel = fakePort();
  const delivered = new Map<PanelPort, string>([[panel.port, RELATORIO]]);
  const logs: string[] = [];
  const deps: FeedbackServiceDeps = {
    api: { post },
    auth: {
      accessToken: vi.fn(async () => TOKEN),
      onUnauthorized: vi.fn(async (tentativa: 1 | 2) => (tentativa === 1 ? RENOVADO : undefined)),
      hasSession: vi.fn(async () => true),
    },
    deliveredReport: (port) => delivered.get(port),
    log: (motivo) => void logs.push(motivo),
    ...over,
  };
  const service = createFeedbackService(deps);
  return { service, deps, post, calls, logs, panel, delivered };
}

const reply = (resultado: string, requestId: string | null = null, analysisId = RELATORIO) => ({ kind: "avaliacao", analysisId, resultado, requestId });

const call = (rating: FeedbackRating, accessToken = TOKEN): ApiCall => ({
  path: ANALYSIS_FEEDBACK_ROUTE,
  analysisId: rating.analysisId,
  body: { agreement: rating.agreement, reason: rating.reason },
  accessToken,
});

describe("o relatório entregue àquela porta (D29, condição 2 do [APPSEC])", () => {
  test.each([CONCORDO, DISCORDO])("o id do relatório entregue: um POST com o id, o acordo, o motivo e o token, e registrada", async (rating) => {
    const { service, calls, panel, logs } = setup();
    await service.rate(panel.port, rating);
    expect(calls).toEqual([call(rating)]);
    expect(panel.received).toEqual([reply("registrada")]);
    expect(logs).toEqual([]);
  });

  test.each<[string, (s: ReturnType<typeof setup>) => { port: PanelPort; rating: FeedbackRating }]>([
    ["o id de outro relatório", (s) => ({ port: s.panel.port, rating: { ...CONCORDO, analysisId: OUTRO } })],
    ["uma porta sem relatório", () => ({ port: fakePort().port, rating: CONCORDO })],
    [
      "o id entregue a outra porta",
      (s) => {
        const outra = fakePort().port;
        s.delivered.set(outra, OUTRO);
        return { port: s.panel.port, rating: { ...CONCORDO, analysisId: OUTRO } };
      },
    ],
  ])("%s: nada sai, nem o accessToken, e não há resposta", async (_caso, pick) => {
    const s = setup();
    const { port, rating } = pick(s);
    await s.service.rate(port, rating);
    expect(s.post).not.toHaveBeenCalled();
    expect(s.deps.auth.accessToken).not.toHaveBeenCalled();
    expect(s.panel.received).toEqual([]);
    expect(s.logs).toEqual(["avaliacao_fora_do_relatorio"]);
  });

  test("a resposta vai só à porta que pediu", async () => {
    const s = setup();
    const outra = fakePort();
    s.delivered.set(outra.port, RELATORIO);
    await s.service.rate(s.panel.port, CONCORDO);
    expect(s.panel.received).toEqual([reply("registrada")]);
    expect(outra.received).toEqual([]);
  });
});

describe("uma avaliação em curso por porta (D29, condição 6)", () => {
  test("o segundo pedido com o primeiro em curso é ignorado, sem resposta; depois do fim, um novo sai", async () => {
    let release!: (r: ApiResult) => void;
    const s = setup();
    s.post.mockImplementationOnce(async (c: ApiCall) => {
      s.calls.push(structuredClone(c));
      return new Promise<ApiResult>((r) => (release = r));
    });
    const first = s.service.rate(s.panel.port, CONCORDO);
    await vi.waitFor(() => expect(s.post).toHaveBeenCalledOnce());
    await s.service.rate(s.panel.port, DISCORDO);
    expect(s.post).toHaveBeenCalledOnce();
    expect(s.logs).toEqual(["avaliacao_em_curso"]);
    release(NO_CONTENT);
    await first;
    expect(s.panel.received).toEqual([reply("registrada")]);
    await s.service.rate(s.panel.port, DISCORDO);
    expect(s.post).toHaveBeenCalledTimes(2);
  });

  test("outra porta não espera a primeira", async () => {
    let release!: (r: ApiResult) => void;
    const s = setup();
    const outra = fakePort();
    s.delivered.set(outra.port, RELATORIO);
    s.post.mockImplementationOnce(async () => new Promise<ApiResult>((r) => (release = r)));
    const first = s.service.rate(s.panel.port, CONCORDO);
    await vi.waitFor(() => expect(s.post).toHaveBeenCalledOnce());
    await s.service.rate(outra.port, CONCORDO);
    expect(s.post).toHaveBeenCalledTimes(2);
    expect(outra.received).toEqual([reply("registrada")]);
    release(NO_CONTENT);
    await first;
  });

  test("a dependência que lança libera a vez: falha, e a seguinte sai", async () => {
    const s = setup([new Error("storage")]);
    await s.service.rate(s.panel.port, CONCORDO);
    expect(s.panel.received).toEqual([reply("falha")]);
    expect(s.logs).toEqual(["avaliacao_falha_interna"]);
    await s.service.rate(s.panel.port, CONCORDO);
    expect(s.panel.received.at(-1)).toEqual(reply("registrada"));
  });
});

describe("portões antes da rede (D29)", () => {
  test("sem api: falha, sem requestId e sem accessToken", async () => {
    const { service, panel, logs, deps } = setup([], { api: undefined });
    await service.rate(panel.port, CONCORDO);
    expect(panel.received).toEqual([reply("falha")]);
    expect(deps.auth.accessToken).not.toHaveBeenCalled();
    expect(logs).toEqual(["avaliacao_sem_api"]);
  });

  test.each<[string, () => Promise<boolean>, string]>([
    ["sem sessão local", async () => false, "sem_sessao"],
    ["com sessão local (falha transitória)", async () => true, "nao_confirmada"],
    ["com a leitura da sessão que lança (T30)", async () => Promise.reject(new Error("x")), "nao_confirmada"],
  ])("sem token, %s: %s, sem requestId e sem rede (§6.6 D27)", async (_caso, hasSession, resultado) => {
    const s = setup([], {});
    s.deps.auth.accessToken = vi.fn(async () => undefined);
    s.deps.auth.hasSession = vi.fn(hasSession);
    await s.service.rate(s.panel.port, CONCORDO);
    expect(s.post).not.toHaveBeenCalled();
    expect(s.panel.received).toEqual([reply(resultado)]);
    expect(s.logs).toEqual(["avaliacao_sem_token"]);
  });

  test("o consentimento de envio não é portão: a avaliação não depende dele (D29)", async () => {
    const s = setup();
    expect(Object.keys(s.deps)).not.toContain("consent");
    await s.service.rate(s.panel.port, CONCORDO);
    expect(s.panel.received).toEqual([reply("registrada")]);
  });
});

describe("cada resposta (D31)", () => {
  test.each<[string, ApiResult, string, string | null, readonly string[]]>([
    ["204", NO_CONTENT, "registrada", null, []],
    ["404 com PROIBIDO (não guardada, sem oráculo)", status(404, error("PROIBIDO")), "nao_guardada", SERVIDOR, []],
    ["404 com PROIBIDO e requestId nulo", status(404, error("PROIBIDO", null)), "nao_guardada", null, []],
    ["404 sem ApiError", status(404, "not found"), "falha", null, ["avaliacao_violacao"]],
    ["404 com outro código", status(404, error("ERRO_INTERNO")), "falha", SERVIDOR, ["avaliacao_violacao"]],
    ["403 com PROIBIDO (a origem recusada não é análise não guardada)", status(403, error("PROIBIDO")), "falha", SERVIDOR, ["avaliacao_violacao"]],
    ["429 com o ApiError", status(429, error("LIMITE_DE_TAXA")), "nao_confirmada", SERVIDOR, ["avaliacao_indisponivel"]],
    ["429 sem corpo", status(429), "nao_confirmada", null, ["avaliacao_indisponivel"]],
    ["503 com o ApiError", status(503, error("SERVICO_INDISPONIVEL")), "nao_confirmada", SERVIDOR, ["avaliacao_indisponivel"]],
    ["500 sem corpo", status(500), "nao_confirmada", null, ["avaliacao_indisponivel"]],
    ["401 sem o NAO_AUTENTICADO (T30: não pede login)", status(401, error("PROIBIDO")), "nao_confirmada", SERVIDOR, ["avaliacao_indisponivel"]],
    ["401 sem corpo", status(401), "nao_confirmada", null, ["avaliacao_indisponivel"]],
    ["sem resposta", { ok: false, reason: "sem_resposta" }, "nao_confirmada", null, ["avaliacao_indisponivel"]],
    ["resposta ilegível", { ok: false, reason: "resposta_ilegivel" }, "nao_confirmada", null, ["avaliacao_indisponivel"]],
    ["200 (a API responde 204)", status(200, "{}"), "falha", null, ["avaliacao_violacao"]],
    ["201", status(201), "falha", null, ["avaliacao_violacao"]],
    ["400 com PAYLOAD_INVALIDO", status(400, error("PAYLOAD_INVALIDO")), "falha", SERVIDOR, ["avaliacao_violacao"]],
    ["413", status(413, error("PAYLOAD_GRANDE_DEMAIS")), "falha", SERVIDOR, ["avaliacao_violacao"]],
    ["pedido recusado pelo api-client", { ok: false, reason: "pedido_recusado" }, "falha", null, ["avaliacao_violacao"]],
  ])("%s: %s", async (_caso, response, resultado, requestId, logs) => {
    const s = setup([response]);
    await s.service.rate(s.panel.port, DISCORDO);
    expect(s.panel.received).toEqual([reply(resultado, requestId)]);
    expect(s.logs).toEqual(logs);
    expect(s.post).toHaveBeenCalledOnce();
    expect(s.deps.auth.onUnauthorized).not.toHaveBeenCalled();
  });

  test("o ApiError com HTML ou chave extra não é do contrato: o requestId não passa", async () => {
    const hostil = JSON.stringify({ code: "PROIBIDO", message: "<b>x</b>", requestId: SERVIDOR, retryAfterSeconds: null });
    const s = setup([status(404, hostil)]);
    await s.service.rate(s.panel.port, CONCORDO);
    expect(s.panel.received).toEqual([reply("falha")]);
  });
});

describe("401 e a renovação (D31, condição 4)", () => {
  test("401 NAO_AUTENTICADO: renova com o token do envio e reenvia o mesmo pedido uma vez, com o token novo", async () => {
    const s = setup([status(401, error("NAO_AUTENTICADO")), NO_CONTENT]);
    await s.service.rate(s.panel.port, DISCORDO);
    expect(s.deps.auth.onUnauthorized).toHaveBeenCalledExactlyOnceWith(1, TOKEN);
    expect(s.calls).toEqual([call(DISCORDO), call(DISCORDO, RENOVADO)]);
    expect(s.panel.received).toEqual([reply("registrada")]);
    expect(s.deps.auth.accessToken).toHaveBeenCalledOnce();
  });

  test("o reenvio segue a tabela: 404 PROIBIDO dá nao_guardada com o id do servidor do reenvio", async () => {
    const s = setup([status(401, error("NAO_AUTENTICADO")), status(404, error("PROIBIDO", SERVIDOR2))]);
    await s.service.rate(s.panel.port, CONCORDO);
    expect(s.panel.received).toEqual([reply("nao_guardada", SERVIDOR2)]);
  });

  test("2º 401: onUnauthorized(2) com o token do reenvio, sem_sessao com o id do 2º, e nunca um 3º envio", async () => {
    const s = setup([status(401, error("NAO_AUTENTICADO")), status(401, error("NAO_AUTENTICADO", SERVIDOR2)), NO_CONTENT]);
    await s.service.rate(s.panel.port, CONCORDO);
    expect(s.deps.auth.onUnauthorized).toHaveBeenNthCalledWith(1, 1, TOKEN);
    expect(s.deps.auth.onUnauthorized).toHaveBeenNthCalledWith(2, 2, RENOVADO);
    expect(s.post).toHaveBeenCalledTimes(2);
    expect(s.panel.received).toEqual([reply("sem_sessao", SERVIDOR2)]);
    expect(s.logs).toEqual(["avaliacao_recusada"]);
  });

  test.each<[string, () => Promise<boolean>, string, string]>([
    ["sem sessão local", async () => false, "sem_sessao", "avaliacao_recusada"],
    ["com sessão local", async () => true, "nao_confirmada", "avaliacao_indisponivel"],
    ["com a leitura que lança", async () => Promise.reject(new Error("x")), "nao_confirmada", "avaliacao_indisponivel"],
  ])("a renovação sem token, %s: %s com o id do 401 e sem reenvio", async (_caso, hasSession, resultado, log) => {
    const s = setup([status(401, error("NAO_AUTENTICADO"))]);
    s.deps.auth.onUnauthorized = vi.fn(async () => undefined);
    s.deps.auth.hasSession = vi.fn(hasSession);
    await s.service.rate(s.panel.port, CONCORDO);
    expect(s.post).toHaveBeenCalledOnce();
    expect(s.panel.received).toEqual([reply(resultado, SERVIDOR)]);
    expect(s.logs).toEqual([log]);
  });
});

describe("saída e log (D31, condições 5 e 8)", () => {
  test("toda resposta passa no WorkerToPanelSchema", async () => {
    const s = setup([NO_CONTENT, status(404, error("PROIBIDO")), status(503), status(400)]);
    for (let i = 0; i < 4; i += 1) await s.service.rate(s.panel.port, CONCORDO);
    expect(s.panel.received).toHaveLength(4);
    for (const m of s.panel.received) expect(WorkerToPanelSchema.safeParse(m).success).toBe(true);
  });

  test("a porta que lança na resposta não faz o rate rejeitar", async () => {
    const s = setup();
    s.panel.port.postMessage.mockImplementation(() => {
      throw new Error("porta fechada");
    });
    await expect(s.service.rate(s.panel.port, CONCORDO)).resolves.toBeUndefined();
  });

  test("o log é só a lista fechada: nunca o id, o token, o status nem o corpo", async () => {
    const s = setup([status(500, "CANARIO-CORPO"), status(401, error("NAO_AUTENTICADO")), status(401, error("NAO_AUTENTICADO")), status(404, "x")]);
    for (let i = 0; i < 3; i += 1) await s.service.rate(s.panel.port, CONCORDO);
    await s.service.rate(s.panel.port, { ...CONCORDO, analysisId: OUTRO });
    expect(s.logs.length).toBeGreaterThan(0);
    for (const motivo of s.logs) expect(FEEDBACK_LOG_REASONS).toContain(motivo);
    const text = JSON.stringify(s.logs);
    for (const segredo of [RELATORIO, OUTRO, TOKEN, RENOVADO, SERVIDOR, "CANARIO-CORPO", "500", "401"]) expect(text).not.toContain(segredo);
  });

  test("a lista fechada é exatamente esta", () => {
    expect(FEEDBACK_LOG_REASONS).toEqual([
      "avaliacao_fora_do_relatorio",
      "avaliacao_em_curso",
      "avaliacao_sem_api",
      "avaliacao_sem_token",
      "avaliacao_recusada",
      "avaliacao_indisponivel",
      "avaliacao_violacao",
      "avaliacao_falha_interna",
    ]);
  });
});
