// ADR-027 §13 (HITL-052), condição C13.6: a regra do `redirect_to` no GoTrue da CLI fixada no CI. A Redirect URL exata
// casa a URL inteira sem o fragmento, **com a query**: o `redirect_to` do portal só volta ao portal se for igual à entrada,
// sem query. Fora dela, o GoTrue cai no Site URL, sem erro (o que derrubou o login do portal hospedado com o `?st=`).
//
// O caminho é o `GET /auth/v1/verify` com um token que não existe: ele redireciona pela mesma função do `authorize`
// (`GetReferrer`), sem IdP, sem e-mail e sem criar usuário. A entrada `https://portal.exemplo.test/auth/retorno` está no
// `additional_redirect_urls` do config.toml, num host fora do Site URL (`127.0.0.1:3000`) e fora do loopback, que o
// GoTrue aceitaria por outras regras. Nenhum pedido segue o redirecionamento.
import { describe, expect, test } from "vitest";

import { parseLocalStackEnv, type LocalStack } from "./support/local-stack-env.js";

const stack: LocalStack = parseLocalStackEnv(process.env);
const ENTRY = "https://portal.exemplo.test/auth/retorno";
const SITE_URL = "http://127.0.0.1:3000/";

/** Origem e caminho do destino que o GoTrue escolheu para `redirectTo`. */
async function destination(redirectTo: string): Promise<string> {
  const url = new URL("/auth/v1/verify", stack.apiUrl);
  url.search = new URLSearchParams({ token: "000000", type: "magiclink", redirect_to: redirectTo }).toString();
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5_000) });
  expect(response.status).toBe(303);
  const target = new URL(response.headers.get("location") ?? "about:blank");
  return `${target.origin}${target.pathname}`;
}

describe("ADR-027 §13: a Redirect URL exata no GoTrue real (C13.6)", () => {
  test("a entrada exata, sem query, volta ao destino pedido (o redirect_to do portal)", async () => {
    expect(await destination(ENTRY)).toBe(ENTRY);
  });

  test.each([
    ["a entrada com ?st= (a forma que derrubou o HITL-052)", `${ENTRY}?st=${"s".repeat(22)}`],
    ["a entrada com uma query qualquer", `${ENTRY}?x=1`],
    ["a entrada com barra final", `${ENTRY}/`],
    ["outro caminho no mesmo host", "https://portal.exemplo.test/conta"],
    ["outro host", "https://outro.exemplo.test/auth/retorno"],
  ])("%s cai no Site URL", async (_caso, redirectTo) => {
    expect(await destination(redirectTo)).toBe(SITE_URL);
  });
});
