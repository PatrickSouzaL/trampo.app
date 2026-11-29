// S-5a (ADR-030 §8.2 D2 e §8.3 condição 3; emenda da sessão 36 do ADR-007 D5): o modo de IP lê juntos o
// `API_CLIENT_IP_SOURCE`, o `API_BEHIND_PROXY` e o `TRUST_PROXY`, em falha fechada e sem ecoar valor. Herda os casos do
// `API_BEHIND_PROXY` do 07e (ADR-004 D8 item 4), que agora mora aqui.
import { describe, expect, test } from "vitest";

import { ClientIpModeConfigError, readClientIpMode } from "../src/presentation/edge/client-ip-mode.js";
import { EdgeEnvSchema } from "../src/presentation/edge/edge-env.js";

const HOPS = ["173.245.48.0/20"] as const;
const MESSAGE =
  /^API_CLIENT_IP_SOURCE, API_BEHIND_PROXY e TRUST_PROXY incoerentes \(socket ou ultimo-xff; ultimo-xff exige API_BEHIND_PROXY=true e TRUST_PROXY=false; EDGE_AUTH_KEYS não é mais lida\)$/;

type Source = Readonly<Record<string, string | undefined>>;

function refused(source: Source, trustProxy: false | readonly string[]): Error {
  let error: unknown;
  try {
    readClientIpMode(source, trustProxy);
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(ClientIpModeConfigError);
  return error as Error;
}

describe("modo socket (o de hoje): API_BEHIND_PROXY concorda com o TRUST_PROXY", () => {
  test("socket, false, sem saltos: a estação", () => {
    expect(readClientIpMode({ API_CLIENT_IP_SOURCE: "socket", API_BEHIND_PROXY: "false" }, false)).toEqual({ source: "socket", behindProxy: false });
  });

  test("socket, true, com os saltos do proxy", () => {
    expect(readClientIpMode({ API_CLIENT_IP_SOURCE: "socket", API_BEHIND_PROXY: "true" }, HOPS)).toEqual({ source: "socket", behindProxy: true });
  });

  test("true com TRUST_PROXY vazio derruba o boot (o limite viraria global no balde do proxy)", () => {
    const trustProxy = EdgeEnvSchema.parse({ TRUST_PROXY: "" }).TRUST_PROXY;
    refused({ API_CLIENT_IP_SOURCE: "socket", API_BEHIND_PROXY: "true" }, trustProxy);
  });

  test("false com saltos configurados é contradição e derruba o boot", () => {
    refused({ API_CLIENT_IP_SOURCE: "socket", API_BEHIND_PROXY: "false" }, HOPS);
  });
});

describe("modo ultimo-xff (o Cloud Run): API_BEHIND_PROXY=true e TRUST_PROXY=false, nada mais", () => {
  test("ultimo-xff, true, sem saltos: sobe", () => {
    expect(readClientIpMode({ API_CLIENT_IP_SOURCE: "ultimo-xff", API_BEHIND_PROXY: "true" }, false)).toEqual({
      source: "ultimo-xff",
      behindProxy: true,
    });
  });

  test("ultimo-xff com TRUST_PROXY derruba o boot (dois mecanismos de confiança)", () => {
    refused({ API_CLIENT_IP_SOURCE: "ultimo-xff", API_BEHIND_PROXY: "true" }, HOPS);
  });

  test.each([["false"], [""], [undefined]])("ultimo-xff com API_BEHIND_PROXY=%j derruba o boot", (behind) => {
    refused({ API_CLIENT_IP_SOURCE: "ultimo-xff", API_BEHIND_PROXY: behind }, false);
  });

  test("em NODE_ENV=test, o ultimo-xff ainda exige o API_BEHIND_PROXY=true escrito", () => {
    refused({ NODE_ENV: "test", API_CLIENT_IP_SOURCE: "ultimo-xff" }, false);
    expect(readClientIpMode({ NODE_ENV: "test", API_CLIENT_IP_SOURCE: "ultimo-xff", API_BEHIND_PROXY: "true" }, false).source).toBe("ultimo-xff");
  });
});

describe("obrigatórios fora de NODE_ENV=test exato", () => {
  test.each([[{}], [{ NODE_ENV: "production" }], [{ NODE_ENV: "development" }], [{ NODE_ENV: "Test" }], [{ NODE_ENV: "test ", API_BEHIND_PROXY: "false" }]])(
    "sem API_CLIENT_IP_SOURCE com %j derruba o boot",
    (source) => {
      refused({ API_BEHIND_PROXY: "false", ...source }, false);
    },
  );

  test.each([[{}], [{ NODE_ENV: "production" }], [{ NODE_ENV: "Test" }]])("sem API_BEHIND_PROXY com %j derruba o boot", (source) => {
    refused({ API_CLIENT_IP_SOURCE: "socket", ...source }, false);
  });

  test("em NODE_ENV=test, os dois ausentes viram socket e seguem o TRUST_PROXY", () => {
    expect(readClientIpMode({ NODE_ENV: "test" }, false)).toEqual({ source: "socket", behindProxy: false });
    expect(readClientIpMode({ NODE_ENV: "test", API_CLIENT_IP_SOURCE: "", API_BEHIND_PROXY: "" }, HOPS)).toEqual({ source: "socket", behindProxy: true });
  });

  test("em NODE_ENV=test, o valor declarado ainda precisa concordar", () => {
    refused({ NODE_ENV: "test", API_BEHIND_PROXY: "true" }, false);
  });
});

describe("só os valores exatos", () => {
  test.each(["cloudflare", "SOCKET", "Socket", " socket", "socket ", "ultimo_xff", "ULTIMO-XFF", "xff", "primeiro-xff", "socket,ultimo-xff"])(
    "API_CLIENT_IP_SOURCE=%j derruba o boot",
    (raw) => {
      refused({ API_CLIENT_IP_SOURCE: raw, API_BEHIND_PROXY: "false" }, false);
    },
  );

  test.each(["TRUE", "True", "1", "yes", " true", "true ", "false,", "on"])("API_BEHIND_PROXY=%j derruba o boot", (raw) => {
    refused({ API_CLIENT_IP_SOURCE: "socket", API_BEHIND_PROXY: raw }, HOPS);
  });
});

describe("EDGE_AUTH_KEYS (o segredo de borda do Koyeb) saiu do plano: presente, mesmo vazia, derruba o boot", () => {
  test.each([
    ["vazia", ""],
    ["com um anel", "k1.valor-de-borda"],
  ])("%s, no modo socket e no ultimo-xff", (_name, value) => {
    refused({ API_CLIENT_IP_SOURCE: "socket", API_BEHIND_PROXY: "false", EDGE_AUTH_KEYS: value }, false);
    refused({ API_CLIENT_IP_SOURCE: "ultimo-xff", API_BEHIND_PROXY: "true", EDGE_AUTH_KEYS: value }, false);
    refused({ NODE_ENV: "test", EDGE_AUTH_KEYS: value }, false);
  });

  test("ausente (undefined) não pesa", () => {
    expect(readClientIpMode({ API_CLIENT_IP_SOURCE: "socket", API_BEHIND_PROXY: "false", EDGE_AUTH_KEYS: undefined }, false).source).toBe("socket");
  });
});

describe("nenhuma mensagem repete valor (condição S5a-3)", () => {
  const CANARY = "canario-7f3e";
  test.each<[string, Source, false | readonly string[]]>([
    ["modo desconhecido", { API_CLIENT_IP_SOURCE: CANARY, API_BEHIND_PROXY: "false" }, false],
    ["API_BEHIND_PROXY desconhecido", { API_CLIENT_IP_SOURCE: "socket", API_BEHIND_PROXY: CANARY }, false],
    ["EDGE_AUTH_KEYS com valor", { API_CLIENT_IP_SOURCE: "socket", API_BEHIND_PROXY: "false", EDGE_AUTH_KEYS: CANARY }, false],
    ["ultimo-xff com saltos", { API_CLIENT_IP_SOURCE: "ultimo-xff", API_BEHIND_PROXY: "true" }, [`10.0.0.0/8`]],
  ])("%s: a mensagem é a fixa", (_name, source, trustProxy) => {
    const error = refused(source, trustProxy);
    expect(error.message).toMatch(MESSAGE);
    expect(error.message).not.toContain(CANARY);
    expect(error.message).not.toContain("10.0.0.0");
    expect(error.name).toBe("ClientIpModeConfigError");
  });
});
