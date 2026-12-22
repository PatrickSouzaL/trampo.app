// F1-EXT-04 parte 2, 04b-1 (ADR-025 §6 D10 e D11; ADR-004 D11.1 e D11.4): o envio da vaga no Service Worker. Portões
// antes de qualquer rede (o consentimento antes do accessToken), o pedido do contrato, o repasse do stream, o 401 com o
// token capturado no envio e um reenvio só, o erro sintetizado só com texto do catálogo e a captura que cancela.
import { readFileSync } from "node:fs";

import { type AnalysisStreamEvent, AnalysisStreamEventSchema, type AnalyzeJobRequestInput, type ApiError, ApiErrorSchema } from "@trampo/contracts/api";
import { describe, expect, test, vi } from "vitest";

import type { AnalyzeCall, AnalyzeResult, StreamControl } from "../src/api/api-client";
import { ANALYSIS_LOG_REASONS, LOCAL_ERROR_MESSAGES, LastReportSchema, type AnalysisServiceDeps, createAnalysisService } from "../src/api/analysis-service";
import type { CapturedJob } from "../src/capture/capture";
import type { WorkerToPanel } from "../src/messaging/protocol";
import type { SessionStore } from "../src/messaging/session-store";
import type { PanelPort } from "../src/messaging/worker-port";
import { REPORT } from "./fixtures/stream";

const TOKEN = "tok.um.aaa";
const RENOVADO = "tok.dois.bbb";
const ID = "6f1c2a52-3b7e-4c1d-9a55-0d6b3f4e8a11";
const OUTRO_ID = "0b1c2a52-3b7e-4c1d-9a55-0d6b3f4e8a99";
const TEXTO = "CANARIO-VAGA texto da vaga ".repeat(12);
const JOB: CapturedJob = { tabId: 7, capturedAt: 1, platform: "gupy", extractorVersion: "gp1", text: TEXTO, truncated: true, company: null, url: null };

type Event = AnalysisStreamEvent;
const STAGE: Event = { type: "stage", stage: "recebido", elapsedMs: 0 };
const STAGE2: Event = { type: "stage", stage: "pontuando", elapsedMs: 900 };
const RESULT: Event = { type: "result", report: REPORT };
const apiError = (code: string, requestId: string | null = ID) => ({ code, message: "Mensagem do servidor.", requestId, retryAfterSeconds: null });
const frame = (event: Event): string => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
const local = (code: keyof typeof LOCAL_ERROR_MESSAGES, requestId: string | null): Event => ({
  type: "error",
  error: { code, message: LOCAL_ERROR_MESSAGES[code], requestId, retryAfterSeconds: null },
});

/** Um passo do roteiro da API falsa: o texto que o "servidor" manda e o fim, ou uma resposta fora do stream. */
type Script = { readonly sse: readonly string[]; readonly fim?: "completo" | "queda" | "ilegivel" } | AnalyzeResult;

function fakePort() {
  const received: WorkerToPanel[] = [];
  const onDisconnect: Array<() => void> = [];
  const port = {
    name: "p",
    postMessage: vi.fn((m: WorkerToPanel) => void received.push(m)),
    disconnect: vi.fn(),
    onMessage: { addListener: vi.fn() },
    onDisconnect: { addListener: (l: () => void) => void onDisconnect.push(l) },
  } satisfies PanelPort;
  return { port, received, events: () => received.map((m) => (m.kind === "stream" ? m.event : m)), drop: () => onDisconnect.forEach((l) => l()) };
}

/** A memória do relatório, com o schema de verdade na gravação. */
function fakeReports() {
  const memory: { value: ReturnType<typeof LastReportSchema.parse> | undefined; writes: string[] } = { value: undefined, writes: [] };
  const store = {
    get: vi.fn(async () => memory.value),
    set: vi.fn(async (value) => {
      memory.writes.push("set");
      memory.value = LastReportSchema.parse(value);
    }),
    remove: vi.fn(async () => {
      memory.writes.push("remove");
      memory.value = undefined;
    }),
  } satisfies SessionStore<typeof LastReportSchema>;
  return { memory, store };
}

function setup(scripts: Script[] = [{ sse: [frame(STAGE), frame(RESULT)] }], over: Partial<AnalysisServiceDeps> = {}, allowed = false) {
  const calls: AnalyzeCall[] = [];
  const controls: StreamControl[][] = [];
  const signals: Array<AbortSignal | undefined> = [];
  const queue = [...scripts];
  const analyze = vi.fn(async (call: AnalyzeCall, onText: (text: string) => StreamControl, signal?: AbortSignal): Promise<AnalyzeResult> => {
    calls.push(structuredClone(call));
    signals.push(signal);
    const step = queue.shift() ?? { sse: [] };
    if (!("sse" in step)) return step;
    const seen: StreamControl[] = [];
    controls.push(seen);
    for (const text of step.sse) {
      const control = onText(text);
      seen.push(control);
      if (control === "parar") return { ok: true, stream: true, fim: "parado" };
    }
    return { ok: true, stream: true, fim: step.fim ?? "completo" };
  });
  const identityAllowed = vi.fn(async (_token: string, _signal?: AbortSignal) => allowed);
  const logs: string[] = [];
  const reports = fakeReports();
  const deps: AnalysisServiceDeps = {
    reports: reports.store,
    api: { analyze, identityAllowed },
    auth: {
      accessToken: vi.fn(async () => TOKEN),
      onUnauthorized: vi.fn(async (tentativa: 1 | 2) => (tentativa === 1 ? RENOVADO : undefined)),
      hasSession: vi.fn(async () => true),
    },
    consent: { isGranted: vi.fn(async () => true) },
    job: vi.fn(async () => JOB),
    randomUUID: vi.fn(() => ID),
    onScored: vi.fn(),
    log: (motivo) => void logs.push(motivo),
    ...over,
  };
  const service = createAnalysisService(deps);
  const panel = fakePort();
  void service.attach(panel.port);
  return { service, deps, reports, identityAllowed, calls, controls, signals, analyze, logs, panel, events: panel.events };
}

const expectedBody = (mode: "auto" | "aprofundada", job: CapturedJob = JOB): AnalyzeJobRequestInput => ({
  schemaVersion: 1,
  requestId: ID,
  source: { platform: job.platform, extractorVersion: job.extractorVersion },
  job: { titleHint: null, text: job.text, clientTruncated: job.truncated },
  mode,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("a identificação da vaga (ADR-037 D5; T73, SR-35)", () => {
  const IDENTIFIED: CapturedJob = { ...JOB, company: "CANARIO-EMPRESA", url: "https://empresa.gupy.io/jobs/123" };
  const identificacao = { empresa: "CANARIO-EMPRESA", url: "https://empresa.gupy.io/jobs/123" };

  test("com o aceite: a empresa e o link vão no pedido, conferidos com o mesmo token e o mesmo sinal", async () => {
    const { service, calls, signals, identityAllowed, panel, logs } = setup(undefined, { job: vi.fn(async () => IDENTIFIED) }, true);
    await service.analyze("auto");
    expect(calls).toEqual([{ body: { ...expectedBody("auto"), identificacao }, accessToken: TOKEN }]);
    expect(identityAllowed.mock.calls).toEqual([[TOKEN, signals[0]]]);
    expect(JSON.stringify([panel.received, logs])).not.toMatch(/CANARIO-EMPRESA|gupy\.io/);
  });

  test("sem o aceite (ou sem saber dele): o pedido sai sem o campo, e a análise segue", async () => {
    const { service, calls, events } = setup(undefined, { job: vi.fn(async () => IDENTIFIED) }, false);
    await service.analyze("auto");
    expect(calls).toEqual([{ body: expectedBody("auto"), accessToken: TOKEN }]);
    expect(Object.keys(calls[0]?.body ?? {})).not.toContain("identificacao");
    expect(events()).toEqual([STAGE, RESULT]);
  });

  test("sem empresa nem link, o aceite nem é lido", async () => {
    const { service, calls, identityAllowed } = setup(undefined, {}, true);
    await service.analyze("auto");
    expect(identityAllowed).not.toHaveBeenCalled();
    expect(calls).toEqual([{ body: expectedBody("auto"), accessToken: TOKEN }]);
  });

  test.each([
    ["só a empresa", { company: "Acme", url: null }, { empresa: "Acme", url: null }],
    ["só o link", { company: null, url: identificacao.url }, { empresa: null, url: identificacao.url }],
  ])("%s também vale", async (_caso, over, expected) => {
    const { service, calls } = setup(undefined, { job: vi.fn(async () => ({ ...JOB, ...over })) }, true);
    await service.analyze("auto");
    expect(calls[0]?.body.identificacao).toEqual(expected);
  });

  test("a captura que muda enquanto o aceite é lido: nada sai", async () => {
    const answer = deferred<boolean>();
    const { service, analyze, identityAllowed, events } = setup(undefined, { job: vi.fn(async () => IDENTIFIED) });
    identityAllowed.mockImplementation(() => answer.promise);
    const pending = service.analyze("auto");
    await vi.waitFor(() => expect(identityAllowed).toHaveBeenCalled());
    service.cancel();
    answer.resolve(true);
    await pending;
    expect(analyze).not.toHaveBeenCalled();
    expect(events()).toEqual([]);
  });

  test("sem o consentimento de envio, o aceite nem é lido", async () => {
    const blocked = setup([], { job: vi.fn(async () => IDENTIFIED), consent: { isGranted: vi.fn(async () => false) } }, true);
    await blocked.service.analyze("auto");
    expect(blocked.identityAllowed).not.toHaveBeenCalled();
  });
});

describe("portões, antes de qualquer rede (D10)", () => {
  test("sem api: ERRO_INTERNO sem requestId, e nem o consentimento é lido", async () => {
    const { service, deps, events, logs } = setup([], { api: undefined });
    await service.analyze("auto");
    expect(events()).toEqual([local("ERRO_INTERNO", null)]);
    expect(deps.consent.isGranted).not.toHaveBeenCalled();
    expect(deps.auth.accessToken).not.toHaveBeenCalled();
    expect(logs).toEqual(["analise_sem_api"]);
  });

  test("sem consentimento: ERRO_INTERNO, sem accessToken (que pode renovar pela rede) e sem envio", async () => {
    const { service, deps, events, analyze, logs } = setup([], { consent: { isGranted: vi.fn(async () => false) } });
    await service.analyze("auto");
    expect(events()).toEqual([local("ERRO_INTERNO", null)]);
    expect(deps.auth.accessToken).not.toHaveBeenCalled();
    expect(deps.job).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    expect(logs).toEqual(["analise_sem_consentimento"]);
  });

  test("sem vaga pronta: ERRO_INTERNO, sem accessToken", async () => {
    const { service, deps, events, analyze, logs } = setup([], { job: vi.fn(async () => undefined) });
    await service.analyze("auto");
    expect(events()).toEqual([local("ERRO_INTERNO", null)]);
    expect(deps.auth.accessToken).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    expect(logs).toEqual(["analise_sem_vaga"]);
  });

  test("sem token e com sessão local (renovação transitória): SERVICO_INDISPONIVEL, sem envio (§6.6 D27)", async () => {
    const accessToken = vi.fn(async () => undefined);
    const { service, deps, events, analyze, logs } = setup([], { auth: { accessToken, onUnauthorized: vi.fn(), hasSession: vi.fn(async () => true) } });
    await service.analyze("auto");
    expect(events()).toEqual([local("SERVICO_INDISPONIVEL", null)]);
    expect(analyze).not.toHaveBeenCalled();
    expect(deps.auth.onUnauthorized).not.toHaveBeenCalled();
    expect(deps.auth.hasSession).toHaveBeenCalledTimes(1);
    expect(logs).toEqual(["analise_sem_token"]);
  });

  test("sem token e sem sessão (a renovação recusada a apagou): NAO_AUTENTICADO, como a sessão diz (§6.6 D27)", async () => {
    const accessToken = vi.fn(async () => undefined);
    const { service, events, analyze, logs } = setup([], { auth: { accessToken, onUnauthorized: vi.fn(), hasSession: vi.fn(async () => false) } });
    await service.analyze("auto");
    expect(events()).toEqual([local("NAO_AUTENTICADO", null)]);
    expect(analyze).not.toHaveBeenCalled();
    expect(logs).toEqual(["analise_sem_token"]);
  });

  test("sem token e a leitura da sessão lança: conta como sessão, SERVICO_INDISPONIVEL e nunca rejeita (T30)", async () => {
    const accessToken = vi.fn(async () => undefined);
    const hasSession = vi.fn(async () => Promise.reject(new Error("storage")));
    const { service, events, logs } = setup([], { auth: { accessToken, onUnauthorized: vi.fn(), hasSession } });
    await expect(service.analyze("auto")).resolves.toBeUndefined();
    expect(events()).toEqual([local("SERVICO_INDISPONIVEL", null)]);
    expect(logs).toEqual(["analise_sem_token"]);
  });

  test("com token, a sessão local nem é lida: o hasSession só existe nos caminhos sem token", async () => {
    const { service, deps, events } = setup();
    await service.analyze("auto");
    expect(events()).toEqual([STAGE, RESULT]);
    expect(deps.auth.hasSession).not.toHaveBeenCalled();
  });

  test("ordem: consentimento, vaga, token, consentimento de novo e só então o envio", async () => {
    const { service, deps, analyze } = setup();
    await service.analyze("auto");
    const order = [deps.consent.isGranted, deps.job, deps.auth.accessToken, analyze].map((fn) => vi.mocked(fn).mock.invocationCallOrder);
    expect(order[0]).toHaveLength(2);
    const [firstConsent, secondConsent] = order[0] as number[];
    expect(firstConsent).toBeLessThan(order[1]?.[0] as number);
    expect(order[1]?.[0]).toBeLessThan(order[2]?.[0] as number);
    expect(order[2]?.[0]).toBeLessThan(secondConsent as number);
    expect(secondConsent).toBeLessThan(order[3]?.[0] as number);
  });

  test("consentimento retirado durante o accessToken: nada sai", async () => {
    const isGranted = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const { service, events, analyze, logs } = setup([], { consent: { isGranted } });
    await service.analyze("auto");
    expect(analyze).not.toHaveBeenCalled();
    expect(events()).toEqual([local("ERRO_INTERNO", null)]);
    expect(logs).toEqual(["analise_sem_consentimento"]);
  });
});

describe("pedido (D10)", () => {
  test.each(["auto", "aprofundada"] as const)("%s: o corpo do contrato, sem URL nem perfil, com o token do accessToken", async (mode) => {
    const { service, calls } = setup();
    await service.analyze(mode);
    expect(calls).toEqual([{ body: expectedBody(mode), accessToken: TOKEN }]);
  });

  test("texto colado: a plataforma e a versão do colado", async () => {
    const colado: CapturedJob = { ...JOB, tabId: null, platform: "texto_colado", extractorVersion: "colado-1", truncated: false };
    const { service, calls } = setup(undefined, { job: vi.fn(async () => colado) });
    await service.analyze("auto");
    expect(calls[0]?.body).toEqual(expectedBody("auto", colado));
  });

  test("cada análise tem um requestId novo", async () => {
    const randomUUID = vi.fn().mockReturnValueOnce(ID).mockReturnValueOnce(OUTRO_ID);
    const { service, calls } = setup([{ sse: [frame(RESULT)] }, { sse: [frame(RESULT)] }], { randomUUID });
    await service.analyze("auto");
    await service.analyze("aprofundada");
    expect(calls.map((c) => c.body.requestId)).toEqual([ID, OUTRO_ID]);
  });
});

describe("stream (D8 e D10)", () => {
  test("stages na ordem e o resultado no fim, um terminal só", async () => {
    const { service, events, logs } = setup([{ sse: [frame(STAGE), frame(STAGE2), frame(RESULT)] }]);
    await service.analyze("auto");
    expect(events()).toEqual([STAGE, STAGE2, RESULT]);
    expect(logs).toEqual([]);
  });

  test("o stage chega ao painel antes do fim do stream", async () => {
    const gate = deferred<void>();
    let seenAtStage: number | undefined;
    const { service, panel } = setup([], {
      api: {
        identityAllowed: async () => false,
        analyze: async (_call, onText) => {
          onText(frame(STAGE));
          seenAtStage = panel.received.length;
          await gate.promise;
          onText(frame(RESULT));
          return { ok: true, stream: true, fim: "completo" };
        },
      },
    });
    const running = service.analyze("auto");
    await vi.waitFor(() => expect(seenAtStage).toBe(1));
    gate.resolve();
    await running;
    expect(panel.events()).toEqual([STAGE, RESULT]);
  });

  test("violação do leitor: o fetch é parado, e o painel recebe ERRO_INTERNO com o requestId", async () => {
    const { service, events, controls, logs } = setup([{ sse: [frame(STAGE), ": lixo\n", frame(RESULT)] }]);
    await service.analyze("auto");
    expect(controls[0]).toEqual(["seguir", "parar"]);
    expect(events()).toEqual([STAGE, local("ERRO_INTERNO", ID)]);
    expect(logs).toEqual(["analise_violacao"]);
  });

  test.each([
    ["stream sem terminal", { sse: [frame(STAGE)] }, "SERVICO_INDISPONIVEL", "analise_indisponivel"],
    ["queda no meio", { sse: [frame(STAGE)], fim: "queda" }, "SERVICO_INDISPONIVEL", "analise_indisponivel"],
    ["queda depois do terminal", { sse: [frame(STAGE), frame(RESULT)], fim: "queda" }, "SERVICO_INDISPONIVEL", "analise_indisponivel"],
    ["stream ilegível", { sse: [frame(STAGE)], fim: "ilegivel" }, "ERRO_INTERNO", "analise_violacao"],
    ["sem resposta", { ok: false, reason: "sem_resposta" }, "SERVICO_INDISPONIVEL", "analise_indisponivel"],
    ["resposta ilegível", { ok: false, reason: "resposta_ilegivel" }, "ERRO_INTERNO", "analise_violacao"],
    ["pedido recusado", { ok: false, reason: "pedido_recusado" }, "ERRO_INTERNO", "analise_violacao"],
    ["cancelado sem ninguém ter cancelado", { ok: false, reason: "cancelado" }, "ERRO_INTERNO", "analise_violacao"],
  ] as const)("%s: %s", async (_nome, script, code, motivo) => {
    const { service, events, logs } = setup([script as Script]);
    await service.analyze("auto");
    const all = events();
    expect(all.at(-1)).toEqual(local(code, ID));
    expect(all.filter((e) => "type" in e && e.type !== "stage")).toHaveLength(1);
    expect(logs).toEqual([motivo]);
  });

  test("cliente que não para depois da violação e diz completo: ERRO_INTERNO, nada depois do stage", async () => {
    const analyze = vi.fn(async (_call: AnalyzeCall, onText: (t: string) => StreamControl): Promise<AnalyzeResult> => {
      for (const text of [frame(STAGE), "id: 1\n", frame(STAGE2), frame(RESULT)]) onText(text);
      return { ok: true, stream: true, fim: "completo" };
    });
    const { service, events, logs } = setup([], { api: { analyze, identityAllowed: async () => false } });
    await service.analyze("auto");
    expect(events()).toEqual([STAGE, local("ERRO_INTERNO", ID)]);
    expect(logs).toEqual(["analise_violacao"]);
  });

  // F1-EXT-09: a API real põe o id do servidor no `requestId`; qualquer UUID (ou nulo) passa, sem comparar.
  test.each([
    ["requestId do pedido", ID],
    ["requestId nulo", null],
    ["requestId do servidor (outro UUID)", OUTRO_ID],
  ])("erro do servidor no stream com %s: vai ao painel como veio", async (_nome, requestId) => {
    const error = { type: "error", error: { ...apiError("SERVICO_INDISPONIVEL", requestId), retryAfterSeconds: 30 } } as Event;
    const { service, events } = setup([{ sse: [frame(error)] }]);
    await service.analyze("auto");
    expect(events()).toEqual([error]);
  });

  test("erro no stream fora do schema (requestId que não é UUID): violação, ERRO_INTERNO com o requestId do pedido", async () => {
    const error = { type: "error", error: { ...apiError("SERVICO_INDISPONIVEL", "nao-e-uuid") } } as unknown as Event;
    const { service, events } = setup([{ sse: [frame(error)] }]);
    await service.analyze("auto");
    expect(events()).not.toContainEqual(error);
  });
});

describe("status antes do stream (D10)", () => {
  const status = (s: number, body: unknown): AnalyzeResult => ({ ok: true, stream: false, status: s, body: typeof body === "string" ? body : JSON.stringify(body) });

  test.each([
    [409, "CRITERIOS_NAO_CONFIGURADOS", ID],
    [429, "COTA_DIARIA_ESGOTADA", null],
    [413, "PAYLOAD_GRANDE_DEMAIS", ID],
    [401, "PROIBIDO", ID],
    [404, "PAYLOAD_INVALIDO", OUTRO_ID],
  ])("%i com o ApiError válido: vai ao painel como veio", async (s, code, requestId) => {
    const error = apiError(code, requestId);
    const { service, events, deps, logs } = setup([status(s, error)]);
    await service.analyze("auto");
    expect(events()).toEqual([{ type: "error", error }]);
    expect(deps.auth.onUnauthorized).not.toHaveBeenCalled();
    expect(logs).toEqual(["analise_erro_servidor"]);
  });

  test.each([
    [429, "texto", "LIMITE_DE_TAXA"],
    [503, "", "SERVICO_INDISPONIVEL"],
    [500, "{}", "SERVICO_INDISPONIVEL"],
    [400, "<html>", "ERRO_INTERNO"],
    [404, { ...apiError("PAYLOAD_INVALIDO", OUTRO_ID), extra: 1 }, "ERRO_INTERNO"],
    [401, "", "SERVICO_INDISPONIVEL"],
    [401, { error: "invalid" }, "SERVICO_INDISPONIVEL"],
    [401, { message: "Invalid API key" }, "SERVICO_INDISPONIVEL"],
    [401, apiError("NAO_AUTENTICADO", "nao-e-uuid"), "SERVICO_INDISPONIVEL"],
  ])("%i com corpo fora do contrato: o código sai do status", async (s, body, code) => {
    const { service, events, deps, logs } = setup([status(s, body)]);
    await service.analyze("auto");
    expect(events()).toEqual([local(code as keyof typeof LOCAL_ERROR_MESSAGES, ID)]);
    expect(deps.auth.onUnauthorized).not.toHaveBeenCalled();
    expect(logs).toEqual(["analise_violacao"]);
  });

  test("o painel nunca recebe o message do servidor fora do ApiError validado", async () => {
    const { service, panel } = setup([status(503, "CANARIO-SERVIDOR")]);
    await service.analyze("auto");
    expect(JSON.stringify(panel.received)).not.toContain("CANARIO-SERVIDOR");
  });
});

describe("401 da análise (ADR-004 D11.4, Emenda da F1-EXT-07)", () => {
  const unauthorized: AnalyzeResult = { ok: true, stream: false, status: 401, body: JSON.stringify(apiError("NAO_AUTENTICADO", ID)) };

  test("uma renovação com o token do envio e um reenvio do mesmo pedido com o token novo", async () => {
    const randomUUID = vi.fn().mockReturnValueOnce(ID).mockReturnValue(OUTRO_ID);
    const { service, calls, deps, events } = setup([unauthorized, { sse: [frame(STAGE), frame(RESULT)] }], { randomUUID });
    await service.analyze("auto");
    expect(deps.auth.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(deps.auth.onUnauthorized).toHaveBeenCalledWith(1, TOKEN);
    expect(calls).toEqual([
      { body: expectedBody("auto"), accessToken: TOKEN },
      { body: expectedBody("auto"), accessToken: RENOVADO },
    ]);
    expect(deps.auth.accessToken).toHaveBeenCalledTimes(1);
    expect(events()).toEqual([STAGE, RESULT]);
  });

  test("NAO_AUTENTICADO com outro status não é o 401 da sessão: vai ao painel, sem renovação", async () => {
    const error = apiError("NAO_AUTENTICADO", ID);
    const { service, deps, events, calls } = setup([{ ok: true, stream: false, status: 403, body: JSON.stringify(error) }]);
    await service.analyze("auto");
    expect(deps.auth.onUnauthorized).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(events()).toEqual([{ type: "error", error }]);
  });

  test("cancelada com o 1º envio em voo, que volta 401: nem renovação, nem reenvio", async () => {
    const answer = deferred<AnalyzeResult>();
    const analyze = vi.fn(() => answer.promise);
    const { service, deps, events } = setup([], { api: { analyze, identityAllowed: async () => false } });
    const running = service.analyze("auto");
    await vi.waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    service.cancel();
    answer.resolve(unauthorized);
    await running;
    expect(deps.auth.onUnauthorized).not.toHaveBeenCalled();
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(events()).toEqual([]);
  });

  test("F1-EXT-09: o 401 da API real (o id do servidor) renova e reenvia o MESMO requestId do pedido", async () => {
    const real: AnalyzeResult = { ok: true, stream: false, status: 401, body: JSON.stringify(apiError("NAO_AUTENTICADO", OUTRO_ID)) };
    const randomUUID = vi.fn().mockReturnValueOnce(ID).mockReturnValue(OUTRO_ID);
    const { service, deps, calls, events } = setup([real, { sse: [frame(RESULT)] }], { randomUUID });
    await service.analyze("auto");
    expect(deps.auth.onUnauthorized).toHaveBeenCalledWith(1, TOKEN);
    expect(calls.map((call) => call.body.requestId)).toEqual([ID, ID]);
    expect(events()).toEqual([RESULT]);
  });

  test("o 401 com ApiError sem requestId também é o da sessão", async () => {
    const semId: AnalyzeResult = { ok: true, stream: false, status: 401, body: JSON.stringify(apiError("NAO_AUTENTICADO", null)) };
    const { service, deps } = setup([semId, { sse: [frame(RESULT)] }]);
    await service.analyze("auto");
    expect(deps.auth.onUnauthorized).toHaveBeenCalledWith(1, TOKEN);
  });

  test("sem token novo e sem sessão (a renovação recusada a apagou): NAO_AUTENTICADO, sem reenvio", async () => {
    const onUnauthorized = vi.fn(async () => undefined);
    const auth = { accessToken: vi.fn(async () => TOKEN), onUnauthorized, hasSession: vi.fn(async () => false) };
    const { service, calls, events, logs } = setup([unauthorized], { auth });
    await service.analyze("auto");
    expect(calls).toHaveLength(1);
    expect(events()).toEqual([local("NAO_AUTENTICADO", ID)]);
    expect(logs).toEqual(["analise_recusada"]);
  });

  test("sem token novo e com a sessão viva (renovação transitória): SERVICO_INDISPONIVEL, sem reenvio (§6.6 D27)", async () => {
    const onUnauthorized = vi.fn(async () => undefined);
    const auth = { accessToken: vi.fn(async () => TOKEN), onUnauthorized, hasSession: vi.fn(async () => true) };
    const { service, calls, events, logs } = setup([unauthorized], { auth });
    await service.analyze("auto");
    expect(calls).toHaveLength(1);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(events()).toEqual([local("SERVICO_INDISPONIVEL", ID)]);
    expect(logs).toEqual(["analise_indisponivel"]);
  });

  test("sem token novo e a leitura da sessão lança: SERVICO_INDISPONIVEL (T30)", async () => {
    const auth = { accessToken: vi.fn(async () => TOKEN), onUnauthorized: vi.fn(async () => undefined), hasSession: vi.fn(async () => Promise.reject(new Error("storage"))) };
    const { service, events, logs } = setup([unauthorized], { auth });
    await service.analyze("auto");
    expect(events()).toEqual([local("SERVICO_INDISPONIVEL", ID)]);
    expect(logs).toEqual(["analise_indisponivel"]);
  });

  test("cancelada durante a leitura da sessão: nada no painel, e a próxima análise roda", async () => {
    const read = deferred<boolean>();
    const hasSession = vi.fn(() => read.promise);
    const auth = { accessToken: vi.fn(async () => TOKEN), onUnauthorized: vi.fn(async () => undefined), hasSession };
    const { service, calls, events, logs } = setup([unauthorized, { sse: [frame(RESULT)] }], { auth });
    const running = service.analyze("auto");
    await vi.waitFor(() => expect(hasSession).toHaveBeenCalled());
    service.cancel();
    read.resolve(true);
    await running;
    expect(events()).toEqual([]);
    expect(logs).toEqual([]);
    await service.analyze("auto");
    expect(calls).toHaveLength(2);
    expect(events()).toEqual([RESULT]);
  });

  test("2º 401: onUnauthorized(2) com o token do reenvio, NAO_AUTENTICADO e nunca um 3º envio", async () => {
    const { service, calls, deps, events, logs } = setup([unauthorized, unauthorized, { sse: [frame(RESULT)] }]);
    await service.analyze("auto");
    expect(calls).toHaveLength(2);
    expect(vi.mocked(deps.auth.onUnauthorized).mock.calls).toEqual([
      [1, TOKEN],
      [2, RENOVADO],
    ]);
    expect(events()).toEqual([local("NAO_AUTENTICADO", ID)]);
    expect(logs).toEqual(["analise_recusada"]);
    // O 2º 401 já apagou a sessão do token usado: a leitura não decide nada aqui.
    expect(deps.auth.hasSession).not.toHaveBeenCalled();
  });

  test("o reenvio confere o consentimento de novo: retirado, nada sai", async () => {
    const isGranted = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false);
    const { service, calls, events, logs } = setup([unauthorized, { sse: [frame(RESULT)] }], { consent: { isGranted } });
    await service.analyze("auto");
    expect(calls).toHaveLength(1);
    expect(events()).toEqual([local("ERRO_INTERNO", ID)]);
    expect(logs).toEqual(["analise_sem_consentimento"]);
  });

  test("captura que muda durante a renovação: sem reenvio e sem nada no painel", async () => {
    const renewal = deferred<string | undefined>();
    const onUnauthorized = vi.fn(() => renewal.promise);
    const { service, calls, events } = setup([unauthorized, { sse: [frame(RESULT)] }], { auth: { accessToken: vi.fn(async () => TOKEN), onUnauthorized, hasSession: vi.fn(async () => true) } });
    const running = service.analyze("auto");
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
    service.cancel();
    renewal.resolve(RENOVADO);
    await running;
    expect(calls).toHaveLength(1);
    expect(events()).toEqual([]);
  });
});

describe("cancelamento e concorrência (D10)", () => {
  test("um analisar com outro em curso é ignorado", async () => {
    const gate = deferred<void>();
    const analyze = vi.fn(async (_call: AnalyzeCall, onText: (t: string) => StreamControl): Promise<AnalyzeResult> => {
      await gate.promise;
      onText(frame(RESULT));
      return { ok: true, stream: true, fim: "completo" };
    });
    const { service, logs, events } = setup([], { api: { analyze, identityAllowed: async () => false } });
    const first = service.analyze("auto");
    await vi.waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    await service.analyze("aprofundada");
    expect(logs).toEqual(["analise_em_curso"]);
    gate.resolve();
    await first;
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(events()).toEqual([RESULT]);
  });

  test("cancelada no meio do stream: nada mais chega ao painel, o fetch é parado, e uma nova análise já pode começar", async () => {
    const gates = [deferred<void>(), deferred<void>()];
    const controls: StreamControl[] = [];
    let n = 0;
    const analyze = vi.fn(async (_call: AnalyzeCall, onText: (t: string) => StreamControl): Promise<AnalyzeResult> => {
      const mine = n;
      n += 1;
      controls.push(onText(frame(STAGE)));
      await gates[mine]?.promise;
      const control = onText(frame(RESULT));
      controls.push(control);
      return { ok: true, stream: true, fim: control === "parar" ? "parado" : "completo" };
    });
    const { service, events, logs } = setup([], { api: { analyze, identityAllowed: async () => false } });
    const first = service.analyze("auto");
    await vi.waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    service.cancel();
    const second = service.analyze("aprofundada");
    await vi.waitFor(() => expect(analyze).toHaveBeenCalledTimes(2));
    gates[0]?.resolve();
    await first;
    // A antiga terminou, mas a nova segue em curso: um 3º pedido é ignorado.
    await service.analyze("auto");
    expect(logs).toEqual(["analise_em_curso"]);
    gates[1]?.resolve();
    await second;
    expect(controls).toEqual(["seguir", "seguir", "parar", "seguir"]);
    expect(events()).toEqual([STAGE, STAGE, RESULT]);
  });

  test("cancelada durante a leitura da vaga (que some): nada no painel, e a próxima análise roda", async () => {
    const vaga = deferred<CapturedJob | undefined>();
    const job = vi.fn().mockReturnValueOnce(vaga.promise).mockResolvedValue(JOB);
    const { service, events, logs } = setup([{ sse: [frame(RESULT)] }], { job });
    const running = service.analyze("auto");
    await vi.waitFor(() => expect(job).toHaveBeenCalled());
    service.cancel();
    vaga.resolve(undefined);
    await running;
    expect(events()).toEqual([]);
    expect(logs).toEqual([]);
    await service.analyze("auto");
    expect(events()).toEqual([RESULT]);
  });

  test("cancelada durante o accessToken: nada sai", async () => {
    const token = deferred<string | undefined>();
    const { service, analyze, events } = setup([], { auth: { accessToken: vi.fn(() => token.promise), onUnauthorized: vi.fn(), hasSession: vi.fn(async () => true) } });
    const running = service.analyze("auto");
    await vi.waitFor(() => expect(token).toBeDefined());
    await Promise.resolve();
    service.cancel();
    token.resolve(TOKEN);
    await running;
    expect(analyze).not.toHaveBeenCalled();
    expect(events()).toEqual([]);
  });

  test("cancelada depois do envio, antes do status: nada no painel", async () => {
    const answer = deferred<AnalyzeResult>();
    const { service, events } = setup([], { api: { identityAllowed: async () => false, analyze: vi.fn(() => answer.promise) } });
    const running = service.analyze("auto");
    await vi.waitFor(() => expect(events).toBeDefined());
    await Promise.resolve();
    await Promise.resolve();
    service.cancel();
    answer.resolve({ ok: false, reason: "sem_resposta" });
    await running;
    expect(events()).toEqual([]);
  });

  test("cancelar sem análise em curso não faz nada", async () => {
    const { service, events } = setup();
    service.cancel();
    await service.analyze("auto");
    expect(events()).toEqual([STAGE, RESULT]);
  });

  test("dependência que lança: ERRO_INTERNO, nunca rejeita, e a próxima análise roda", async () => {
    const isGranted = vi.fn().mockRejectedValueOnce(new Error("storage")).mockResolvedValue(true);
    const { service, events, logs } = setup([{ sse: [frame(RESULT)] }], { consent: { isGranted } });
    await expect(service.analyze("auto")).resolves.toBeUndefined();
    await service.analyze("auto");
    expect(events()).toEqual([local("ERRO_INTERNO", null), RESULT]);
    expect(logs).toEqual(["analise_falha_interna"]);
  });
});

describe("cancelamento imediato (ADR-025 §6.3 D16)", () => {
  const unauthorized: AnalyzeResult = { ok: true, stream: false, status: 401, body: JSON.stringify(apiError("NAO_AUTENTICADO", ID)) };

  /** Uma API que fica em silêncio até o abort de quem chama, como o `api-client` de verdade. */
  function silentApi() {
    const signals: AbortSignal[] = [];
    const analyze = vi.fn(
      (_call: AnalyzeCall, _onText: (t: string) => StreamControl, signal?: AbortSignal): Promise<AnalyzeResult> =>
        new Promise((resolve) => {
          if (signal === undefined) return;
          signals.push(signal);
          signal.addEventListener("abort", () => resolve({ ok: false, reason: "cancelado" }));
        }),
    );
    return { analyze, signals };
  }

  test("o envio leva um sinal vivo, e o cancel o aborta na hora, sem esperar o próximo pedaço", async () => {
    const { analyze, signals } = silentApi();
    const { service, events, logs } = setup([], { api: { analyze, identityAllowed: async () => false } });
    const running = service.analyze("auto");
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]?.aborted).toBe(false);
    service.cancel();
    expect(signals[0]?.aborted).toBe(true);
    await running;
    expect(events()).toEqual([]);
    expect(logs).toEqual([]);
  });

  test("cada análise tem o seu sinal: a nova não nasce abortada, e o cancel de antes não a atinge", async () => {
    const { analyze, signals } = silentApi();
    const { service } = setup([], { api: { analyze, identityAllowed: async () => false } });
    const first = service.analyze("auto");
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    service.cancel();
    await first;
    const second = service.analyze("aprofundada");
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    expect(signals[1]).not.toBe(signals[0]);
    expect(signals[1]?.aborted).toBe(false);
    service.cancel();
    expect(signals[1]?.aborted).toBe(true);
    await second;
  });

  test("o reenvio do 401 leva o mesmo sinal do envio", async () => {
    const { service, signals } = setup([unauthorized, { sse: [frame(RESULT)] }]);
    await service.analyze("auto");
    expect(signals).toHaveLength(2);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[1]).toBe(signals[0]);
    expect(signals[0]?.aborted).toBe(false);
  });

  test("cancelada com o reenvio em voo: o mesmo sinal cai, e nada chega ao painel", async () => {
    const silent = silentApi();
    const analyze = vi.fn().mockResolvedValueOnce(unauthorized).mockImplementation(silent.analyze);
    const { service, events } = setup([], { api: { analyze, identityAllowed: async () => false } });
    const running = service.analyze("auto");
    await vi.waitFor(() => expect(silent.signals).toHaveLength(1));
    service.cancel();
    expect(silent.signals[0]?.aborted).toBe(true);
    await running;
    expect(events()).toEqual([]);
  });

  test("cancelar duas vezes, ou depois do fim, não lança nem muda a análise seguinte", async () => {
    const { service, events } = setup([{ sse: [frame(RESULT)] }, { sse: [frame(STAGE), frame(RESULT)] }]);
    await service.analyze("auto");
    service.cancel();
    service.cancel();
    await service.analyze("auto");
    expect(events()).toEqual([RESULT, STAGE, RESULT]);
  });
});

describe("repasse ao painel (D10 e D11)", () => {
  test("o attach só registra a porta: nada sai no handshake", () => {
    const { panel } = setup();
    expect(panel.received).toEqual([]);
  });

  test("todas as portas recebem; a que caiu sai", async () => {
    const { service, panel } = setup([{ sse: [frame(RESULT)] }, { sse: [frame(RESULT)] }]);
    const other = fakePort();
    service.attach(other.port);
    await service.analyze("auto");
    other.drop();
    await service.analyze("auto");
    expect(panel.events()).toEqual([RESULT, RESULT]);
    expect(other.events()).toEqual([RESULT]);
  });

  test("os textos do SW passam no contrato, não são o message do servidor e não têm link", () => {
    for (const [code, message] of Object.entries(LOCAL_ERROR_MESSAGES)) {
      expect(ApiErrorSchema.safeParse({ code, message, requestId: null, retryAfterSeconds: null }).success).toBe(true);
      expect(AnalysisStreamEventSchema.safeParse(local(code as keyof typeof LOCAL_ERROR_MESSAGES, ID)).success).toBe(true);
      expect(message).not.toMatch(/https?:|www\.|[<>]/);
    }
    expect(Object.keys(LOCAL_ERROR_MESSAGES).sort()).toEqual(["ERRO_INTERNO", "LIMITE_DE_TAXA", "NAO_AUTENTICADO", "SERVICO_INDISPONIVEL"]);
  });

  test("o log leva só motivos da lista fechada, nunca token, texto ou requestId", async () => {
    const { service, logs } = setup([{ ok: true, stream: false, status: 500, body: TEXTO }]);
    await service.analyze("auto");
    for (const motivo of logs) expect(ANALYSIS_LOG_REASONS).toContain(motivo);
    expect(JSON.stringify(logs)).not.toMatch(/CANARIO|tok\.|6f1c2a52/);
    expect(ANALYSIS_LOG_REASONS).toEqual([
      "analise_sem_api",
      "analise_sem_consentimento",
      "analise_sem_vaga",
      "analise_sem_token",
      "analise_em_curso",
      "analise_recusada",
      "analise_indisponivel",
      "analise_violacao",
      "analise_erro_servidor",
      "analise_falha_interna",
    ]);
  });
});

// F1-EXT-09 (ADR-017, emenda da sessão 34; condição 1): a tabela de ApiError que o teste da API confere pelo
// `apiError` dela, lida aqui pelo `analysis-service` real. Nenhum import cruzado: os dois lados leem o mesmo arquivo.
const ContractTable = (raw: unknown) => {
  const table = raw as { serverRequestId: string; rows: Array<{ status: number; body: ApiError }> };
  return { serverRequestId: table.serverRequestId, rows: table.rows.map((row) => ({ status: row.status, body: ApiErrorSchema.parse(row.body) })) };
};
const contract = ContractTable(JSON.parse(readFileSync(new URL("../../../packages/contracts/fixtures/api-errors.json", import.meta.url), "utf8")));

describe("a tabela de ApiError do contrato, pelo analysis-service real (F1-EXT-09)", () => {
  test("o id do servidor nunca é o do pedido da extensão", () => {
    expect(contract.serverRequestId).not.toBe(ID);
    for (const row of contract.rows) expect(row.body.requestId).toBe(contract.serverRequestId);
  });

  test.each(contract.rows.map((row) => [`${row.status} ${row.body.code}`, row] as const))("%s, antes do stream: nunca vira violação", async (_name, row) => {
    const answer: AnalyzeResult = { ok: true, stream: false, status: row.status, body: JSON.stringify(row.body) };
    const { service, events, deps, logs, calls } = setup([answer, { sse: [frame(RESULT)] }]);
    await service.analyze("auto");
    expect(logs).not.toContain("analise_violacao");
    if (row.status === 401 && row.body.code === "NAO_AUTENTICADO") {
      // A sessão: uma renovação e o reenvio do mesmo pedido.
      expect(deps.auth.onUnauthorized).toHaveBeenCalledWith(1, TOKEN);
      expect(calls.map((call) => call.body.requestId)).toEqual([ID, ID]);
      expect(events()).toEqual([RESULT]);
    } else {
      expect(deps.auth.onUnauthorized).not.toHaveBeenCalled();
      expect(events()).toEqual([{ type: "error", error: row.body }]);
    }
  });

  test.each(contract.rows.map((row) => [row.body.code, row] as const))("%s no evento error do stream: vai ao painel como veio", async (_name, row) => {
    const error = { type: "error", error: row.body } as Event;
    const { service, events, logs } = setup([{ sse: [frame(STAGE), frame(error)] }]);
    await service.analyze("auto");
    expect(events()).toEqual([STAGE, error]);
    expect(logs).not.toContain("analise_violacao");
  });
});

describe("o relatório entregue a cada porta (F1-EXT-10; ADR-025 §6.7 D29)", () => {
  test("o resultado entregue fica registrado na porta que o recebeu", async () => {
    const { service, panel } = setup();
    expect(service.deliveredReport(panel.port)).toBeUndefined();
    await service.analyze("auto");
    expect(service.deliveredReport(panel.port)).toBe(REPORT.analysisId);
  });

  // ADR-025 §6.10: o popup reaberto e o painel aberto pelo "Ver detalhes completos" mostram o mesmo resultado.
  test("a porta que entrou depois do resultado o recebe, sem outra análise, e a avaliação dela vale", async () => {
    const { service, panel, analyze, reports } = setup();
    await service.analyze("auto");
    const depois = fakePort();
    await service.attach(depois.port);
    expect(depois.received).toEqual([{ kind: "relatorio", report: REPORT }]);
    expect(service.deliveredReport(depois.port)).toBe(REPORT.analysisId);
    expect(service.deliveredReport(panel.port)).toBe(REPORT.analysisId);
    expect(analyze).toHaveBeenCalledOnce();
    expect(reports.memory.value).toEqual({ report: REPORT });
  });

  test("o Service Worker que voltou acha o relatório na memória de sessão", async () => {
    const reports = fakeReports();
    reports.memory.value = { report: REPORT };
    const { panel } = setup(undefined, { reports: reports.store });
    await vi.waitFor(() => expect(panel.received).toEqual([{ kind: "relatorio", report: REPORT }]));
  });

  test("a porta que entra no meio da análise recebe o estágio em curso, nunca o relatório de antes", async () => {
    const gate = deferred<AnalyzeResult>();
    const { service, analyze, panel } = setup([{ sse: [frame(RESULT)] }]);
    await service.analyze("auto");
    analyze.mockImplementation(async (_call, onText) => {
      onText(frame(STAGE));
      onText(frame(STAGE2));
      return gate.promise;
    });
    const running = service.analyze("aprofundada");
    await vi.waitFor(() => expect(panel.events().at(-1)).toEqual(STAGE2));
    const meio = fakePort();
    await service.attach(meio.port);
    expect(meio.received).toEqual([{ kind: "stream", event: STAGE2 }]);
    gate.resolve({ ok: true, stream: true, fim: "queda" });
    await running;
    // A análise que falhou já tinha apagado o relatório anterior.
    const fim = fakePort();
    await service.attach(fim.port);
    expect(fim.received).toEqual([]);
  });

  test("a porta que entra antes do 1º estágio não recebe nada, e segue recebendo os eventos", async () => {
    const gate = deferred<CapturedJob>();
    const { service } = setup(undefined, { job: vi.fn(() => gate.promise) });
    const running = service.analyze("auto");
    const cedo = fakePort();
    await service.attach(cedo.port);
    expect(cedo.received).toEqual([]);
    gate.resolve(JOB);
    await running;
    expect(cedo.events()).toEqual([STAGE, RESULT]);
  });

  test("a vaga que muda, a retirada do aceite (cancel) e o sair (forget) apagam o relatório guardado", async () => {
    for (const drop of ["cancel", "forget"] as const) {
      const { service, reports, panel } = setup();
      await service.analyze("auto");
      service[drop]();
      const depois = fakePort();
      await service.attach(depois.port);
      expect([drop, depois.received, reports.memory.value]).toEqual([drop, [], undefined]);
      // O que já está na tela fica, com a avaliação.
      expect(service.deliveredReport(panel.port)).toBe(REPORT.analysisId);
    }
  });

  test("sem conta aberta, o relatório guardado não sai (a sessão que o servidor recusou não passa pelo sair)", async () => {
    const reports = fakeReports();
    reports.memory.value = { report: REPORT };
    const hasSession = vi.fn(async () => false);
    const { service } = setup(undefined, { reports: reports.store, auth: { accessToken: vi.fn(async () => undefined), onUnauthorized: vi.fn(async () => undefined), hasSession } });
    const porta = fakePort();
    await service.attach(porta.port);
    expect(porta.received).toEqual([]);
    expect(service.deliveredReport(porta.port)).toBeUndefined();
    hasSession.mockResolvedValue(true);
    await service.attach(porta.port);
    expect(porta.received).toEqual([{ kind: "relatorio", report: REPORT }]);
  });

  test("a análise nova não mostra o estágio da cancelada à porta que entra antes do 1º estágio dela", async () => {
    const { service, analyze, panel } = setup();
    analyze.mockImplementation(async (_call, onText) => {
      onText(frame(STAGE2));
      return new Promise<never>(() => undefined);
    });
    void service.analyze("auto");
    await vi.waitFor(() => expect(panel.events()).toEqual([STAGE2]));
    service.cancel();
    analyze.mockImplementation(() => new Promise<never>(() => undefined));
    void service.analyze("auto");
    const nova = fakePort();
    await service.attach(nova.port);
    expect(nova.received).toEqual([]);
  });

  test("o forget não cancela a análise em curso", async () => {
    const gate = deferred<CapturedJob>();
    const { service, events } = setup(undefined, { job: vi.fn(() => gate.promise) });
    const running = service.analyze("auto");
    service.forget();
    gate.resolve(JOB);
    await running;
    expect(events()).toEqual([STAGE, RESULT]);
  });

  test("a leitura da memória que perde a corrida: vaga nova, análise nova ou porta caída não recebem o relatório velho", async () => {
    for (const race of ["cancel", "analyze", "drop"] as const) {
      const reading = deferred<{ report: typeof REPORT } | undefined>();
      const reports = fakeReports();
      const { service } = setup(undefined, { reports: reports.store, job: vi.fn(() => new Promise<never>(() => undefined)) });
      await vi.waitFor(() => expect(reports.store.get).toHaveBeenCalledOnce());
      reports.store.get.mockImplementation(() => reading.promise);
      const porta = fakePort();
      const attached = service.attach(porta.port);
      await vi.waitFor(() => expect(reports.store.get).toHaveBeenCalledTimes(2));
      if (race === "cancel") service.cancel();
      if (race === "analyze") void service.analyze("auto");
      if (race === "drop") porta.drop();
      reading.resolve({ report: REPORT });
      await attached;
      expect([race, porta.received]).toEqual([race, []]);
    }
  });

  test("a porta que lança na entrega do relatório guardado não fica com ele; a memória que falha não derruba a análise", async () => {
    const { service, reports, events } = setup([{ sse: [frame(RESULT)] }, { sse: [frame(RESULT)] }]);
    await service.analyze("auto");
    const quebrada = fakePort();
    quebrada.port.postMessage.mockImplementation(() => {
      throw new Error("porta fechada");
    });
    await service.attach(quebrada.port);
    expect(service.deliveredReport(quebrada.port)).toBeUndefined();
    reports.store.set.mockRejectedValueOnce(new Error("cheia"));
    await service.analyze("auto");
    expect(events()).toEqual([RESULT, RESULT]);
    // As gravações seguem na ordem depois da falha.
    service.forget();
    await vi.waitFor(() => expect(reports.memory.writes).toEqual(["remove", "set", "remove", "remove"]));
  });

  test("um resultado novo troca o registro de todas as portas que o receberam", async () => {
    const novo = { ...REPORT, analysisId: OUTRO_ID };
    const { service, panel } = setup([{ sse: [frame(RESULT)] }, { sse: [frame({ type: "result", report: novo })] }]);
    const outra = fakePort();
    void service.attach(outra.port);
    await service.analyze("auto");
    await service.analyze("aprofundada");
    expect(service.deliveredReport(panel.port)).toBe(OUTRO_ID);
    expect(service.deliveredReport(outra.port)).toBe(OUTRO_ID);
  });

  test("o stage e o erro não trocam o registro: ele é o do último relatório", async () => {
    const { service, panel } = setup([{ sse: [frame(RESULT)] }, { sse: [frame(STAGE), frame(local("ERRO_INTERNO", null))] }, { ok: false, reason: "sem_resposta" }]);
    await service.analyze("auto");
    await service.analyze("auto");
    await service.analyze("auto");
    expect(service.deliveredReport(panel.port)).toBe(REPORT.analysisId);
  });

  test("a porta que lança no envio do resultado não fica com ele", async () => {
    const { service } = setup();
    const quebrada = fakePort();
    quebrada.port.postMessage.mockImplementation(() => {
      throw new Error("porta fechada");
    });
    void service.attach(quebrada.port);
    await service.analyze("auto");
    expect(service.deliveredReport(quebrada.port)).toBeUndefined();
  });

  test("a porta que caiu perde o registro", async () => {
    const { service, panel } = setup();
    await service.analyze("auto");
    panel.drop();
    expect(service.deliveredReport(panel.port)).toBeUndefined();
  });

  test("o resultado da análise cancelada não chega e não é registrado", async () => {
    const gate = deferred<void>();
    const job = vi.fn(async () => {
      await gate.promise;
      return JOB;
    });
    const { service, panel } = setup(undefined, { job });
    const running = service.analyze("auto");
    service.cancel();
    gate.resolve();
    await running;
    expect(service.deliveredReport(panel.port)).toBeUndefined();
  });
});

describe("a nota para o radar (ADR-039 D2)", () => {
  test("só o resultado da análise vigente avisa, uma vez, com a vaga lida e a nota", async () => {
    const { service, deps } = setup();
    await service.analyze("auto");
    expect(deps.onScored).toHaveBeenCalledExactlyOnceWith(JOB, REPORT.score);
  });

  test("o resultado do reenvio depois da renovação também avisa", async () => {
    const { service, deps } = setup([{ ok: true, stream: false, status: 401, body: JSON.stringify(apiError("NAO_AUTENTICADO")) } as AnalyzeResult, { sse: [frame(RESULT)] }]);
    await service.analyze("auto");
    expect(deps.onScored).toHaveBeenCalledExactlyOnceWith(JOB, REPORT.score);
  });

  test("sair ou entrar no meio da análise: o resultado chega à tela aberta, mas nem o relatório nem a nota ficam guardados", async () => {
    const { service, deps, events, reports } = setup([{ sse: [frame(RESULT)] }, { sse: [frame(RESULT)] }]);
    const running = service.analyze("auto");
    service.forget();
    await running;
    await vi.waitFor(() => expect(events()).toContainEqual(RESULT));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(deps.onScored).not.toHaveBeenCalled();
    expect(reports.memory.writes).not.toContain("set");
    // A conta nova analisa normalmente.
    await service.analyze("auto");
    await vi.waitFor(() => expect(reports.memory.writes.at(-1)).toBe("set"));
    expect(deps.onScored).toHaveBeenCalledTimes(1);
  });

  test("erro, recusa e análise cancelada não avisam", async () => {
    const failed = setup([{ sse: [frame(STAGE)], fim: "queda" }]);
    await failed.service.analyze("auto");
    expect(failed.deps.onScored).not.toHaveBeenCalled();
    const cancelled = setup();
    const running = cancelled.service.analyze("auto");
    cancelled.service.cancel();
    await running;
    expect(cancelled.deps.onScored).not.toHaveBeenCalled();
  });
});
