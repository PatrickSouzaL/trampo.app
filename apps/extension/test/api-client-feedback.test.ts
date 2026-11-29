// F1-EXT-10 (ADR-025 §6.7 D30): a rota da avaliação na lista fechada do api-client. O caminho concreto sai só do
// analysisFeedbackPath do contrato (que lança fora do UUID), o Bearer só pelo AccessTokenSchema, as opções do B9 e
// nenhum cabeçalho além do content-type e do authorization.
import { ANALYSIS_FEEDBACK_ROUTE, analysisFeedbackPath } from "@trampo/contracts/api";
import { describe, expect, test } from "vitest";

import { type ApiCall, type FetchLike, createApiClient } from "../src/api/api-client";

const ORIGIN = "https://api.trampo.test";
const TOKEN = "aaa.bbb.ccc";
const ANALYSIS_ID = "3d8f0a6e-2b4c-4e7a-9c1d-5f6a7b8c9d0e";

const FEEDBACK: ApiCall = {
  path: ANALYSIS_FEEDBACK_ROUTE,
  analysisId: ANALYSIS_ID,
  body: { agreement: "discordo", reason: "nota_alta_demais" },
  accessToken: TOKEN,
};

interface Recorded {
  readonly url: string;
  readonly init: RequestInit;
}

function recordingFetch(respond: (init: RequestInit) => Response = () => new Response(null, { status: 204 })) {
  const calls: Recorded[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return respond(init);
  };
  return { calls, fetch };
}

function client(fetch: FetchLike) {
  return createApiClient({ apiOrigin: ORIGIN, fetch });
}

describe("a avaliação (ADR-025 §6.7 D30)", () => {
  test("POST no caminho do contrato, com o Bearer, o corpo validado e as opções do B9; o 204 volta com o corpo vazio", async () => {
    const { calls, fetch } = recordingFetch();
    expect(await client(fetch).post(FEEDBACK)).toEqual({ ok: true, status: 204, body: "" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${ORIGIN}${analysisFeedbackPath(ANALYSIS_ID)}`);
    expect(calls[0]?.url).toBe(`${ORIGIN}/v1/analyses/${ANALYSIS_ID}/feedback`);
    expect(calls[0]?.init).toStrictEqual({
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ agreement: "discordo", reason: "nota_alta_demais" }),
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: expect.any(AbortSignal),
    });
  });

  test("o concordo sem motivo também sai", async () => {
    const { calls, fetch } = recordingFetch();
    const call = { ...FEEDBACK, body: { agreement: "concordo", reason: null } } as ApiCall;
    expect(await client(fetch).post(call)).toEqual({ ok: true, status: 204, body: "" });
    expect(calls[0]?.init.body).toBe('{"agreement":"concordo","reason":null}');
  });

  test("qualquer status volta a quem chamou, com o corpo (o ApiError do 404, por exemplo)", async () => {
    const error = JSON.stringify({ code: "PROIBIDO", message: "x", requestId: ANALYSIS_ID, retryAfterSeconds: null });
    const { fetch } = recordingFetch(() => new Response(error, { status: 404 }));
    expect(await client(fetch).post(FEEDBACK)).toEqual({ ok: true, status: 404, body: error });
  });

  test.each<[string, unknown]>([
    ["fora do UUID", "nao-e-uuid"],
    ["com subida de pasta", "../../v1/account"],
    ["com barra codificada", `${ANALYSIS_ID}%2F..`],
    ["com o caminho inteiro", `${ANALYSIS_ID}/feedback`],
    ["com espaço", ` ${ANALYSIS_ID}`],
    ["vazio", ""],
    ["ausente", undefined],
    ["que nem é string", 42],
  ])("id %s: recusado sem rede (o analysisFeedbackPath lança)", async (_caso, analysisId) => {
    const { calls, fetch } = recordingFetch();
    expect(await client(fetch).post({ ...FEEDBACK, analysisId } as unknown as ApiCall)).toEqual({ ok: false, reason: "pedido_recusado" });
    expect(calls).toHaveLength(0);
  });

  test.each<[string, unknown]>([
    ["com motivo em texto livre", { agreement: "discordo", reason: "a nota está errada" }],
    ["sem motivo", { agreement: "discordo" }],
    ["com acordo desconhecido", { agreement: "talvez", reason: null }],
    ["com chave extra", { agreement: "concordo", reason: null, userId: ANALYSIS_ID }],
    ["que nem é objeto", "concordo"],
  ])("corpo %s: recusado sem rede", async (_caso, body) => {
    const { calls, fetch } = recordingFetch();
    expect(await client(fetch).post({ ...FEEDBACK, body } as unknown as ApiCall)).toEqual({ ok: false, reason: "pedido_recusado" });
    expect(calls).toHaveLength(0);
  });

  test.each<[string, unknown]>([
    ["ausente", undefined],
    ["fora da forma de JWS", "aaa.bbb"],
    ["com quebra de linha", "aaa.bbb.ccc\r\nx-evil: 1"],
  ])("token %s: recusado sem rede", async (_caso, accessToken) => {
    const { calls, fetch } = recordingFetch();
    expect(await client(fetch).post({ ...FEEDBACK, accessToken } as unknown as ApiCall)).toEqual({ ok: false, reason: "pedido_recusado" });
    expect(calls).toHaveLength(0);
  });

  test("o caminho concreto cru não está na lista: só o padrão, com o id à parte", async () => {
    const { calls, fetch } = recordingFetch();
    const api = client(fetch);
    const concrete = analysisFeedbackPath(ANALYSIS_ID);
    expect(await api.post({ path: concrete, body: FEEDBACK.body, accessToken: TOKEN } as unknown as ApiCall)).toEqual({ ok: false, reason: "pedido_recusado" });
    expect(await api.post({ path: concrete, analysisId: ANALYSIS_ID, body: FEEDBACK.body, accessToken: TOKEN } as unknown as ApiCall)).toEqual({ ok: false, reason: "pedido_recusado" });
    // O id só vale na rota com parâmetro: nas outras, a chave a mais recusa o pedido.
    expect(await api.post({ path: "/v1/auth/logout", analysisId: ANALYSIS_ID, body: { schemaVersion: 1 }, accessToken: TOKEN } as unknown as ApiCall)).toEqual({
      ok: false,
      reason: "pedido_recusado",
    });
    expect(calls).toHaveLength(0);
  });

  test("o id é lido uma vez: um getter não troca o caminho entre a checagem e o envio", async () => {
    const { calls, fetch } = recordingFetch();
    let reads = 0;
    const call = {
      path: ANALYSIS_FEEDBACK_ROUTE,
      get analysisId() {
        reads += 1;
        return reads === 1 ? ANALYSIS_ID : "../../v1/account";
      },
      body: FEEDBACK.body,
      accessToken: TOKEN,
    } as unknown as ApiCall;
    expect(await client(fetch).post(call)).toEqual({ ok: true, status: 204, body: "" });
    expect(calls[0]?.url).toBe(`${ORIGIN}/v1/analyses/${ANALYSIS_ID}/feedback`);
    expect(reads).toBe(1);
  });

  test("16 KiB de resposta passam; um byte a mais é resposta_ilegivel", async () => {
    const max = 16_384;
    const exact = recordingFetch(() => new Response("a".repeat(max), { status: 404 }));
    expect(await client(exact.fetch).post(FEEDBACK)).toEqual({ ok: true, status: 404, body: "a".repeat(max) });
    const over = recordingFetch(() => new Response("a".repeat(max + 1), { status: 404 }));
    expect(await client(over.fetch).post(FEEDBACK)).toEqual({ ok: false, reason: "resposta_ilegivel" });
  });
});
