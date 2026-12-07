// F1-EXT-05a (ADR-004 D3 passos 5 e 7 e §4.1; SR-18): URL do authorize e leitura do retorno em falha
// fechada. O retorno é dado hostil: só a forma exata `<redirectUri>?code=…` vira troca.
// F1-AUTH-02 (ADR-004, emenda da sessão 42; C-A1 a C-A3): o `redirect_to` é a Redirect URL exata, sem o `?st=`, e o
// `state` saiu do fluxo; o `?st=` antigo no retorno é entrada hostil como qualquer chave a mais.
import { describe, expect, test } from "vitest";

import { AUTH_REDIRECT_PATH, buildAuthorizeUrl } from "../src/auth/authorize-url";
import { parseAuthRedirect } from "../src/auth/redirect";

const HOST = "https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org";
const REDIRECT = `${HOST}/${AUTH_REDIRECT_PATH}`;
const CODE = "6b7f2c1e-4a3d-4e5f-9a8b-0c1d2e3f4a5b";
const OLD_STATE = "q1w2e3r4t5y6u7i8o9p0Aa";
const ok = { ok: true, code: CODE } as const;
const recusado = { ok: false, motivo: "recusado" } as const;
const cancelado = { ok: false, motivo: "cancelado" } as const;

const parse = (url: string) => parseAuthRedirect(url, REDIRECT);

describe("buildAuthorizeUrl", () => {
  const input = {
    supabaseOrigin: "https://projeto.supabase.co",
    provider: "github",
    redirectUri: REDIRECT,
    challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  } as const;

  test("parâmetros exatos, nesta ordem e codificados; método s256 e nenhum response_type", () => {
    const url = buildAuthorizeUrl(input);
    expect(url).toBe(
      "https://projeto.supabase.co/auth/v1/authorize?provider=github" +
        "&redirect_to=https%3A%2F%2Fabcdefghijklmnopabcdefghijklmnop.chromiumapp.org%2Fauth" +
        "&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=s256",
    );
    const parsed = new URL(url);
    expect([...parsed.searchParams.keys()]).toEqual(["provider", "redirect_to", "code_challenge", "code_challenge_method"]);
    expect(url).not.toMatch(/response_type|plain|code_verifier|verifier/);
  });

  test("C-A1: o redirect_to é o redirectUri por igualdade de texto: sem query, sem fragmento, sem barra a mais", () => {
    for (const id of ["abcdefghijklmnopabcdefghijklmnop", "ponmlkjihgfedcbaponmlkjihgfedcba"]) {
      const redirectUri = `https://${id}.chromiumapp.org/auth`;
      expect(new URL(buildAuthorizeUrl({ ...input, redirectUri })).searchParams.get("redirect_to")).toBe(redirectUri);
    }
    expect(buildAuthorizeUrl(input)).not.toMatch(/st%3D|%3F|%23|st=/);
  });

  test("o redirect_to vai codificado: o `:` e as barras dele não viram parte do authorize", () => {
    const url = buildAuthorizeUrl({ ...input, provider: "google" });
    expect(url).toContain("provider=google&");
    expect(url).toContain("redirect_to=https%3A%2F%2Fabcdefghijklmnopabcdefghijklmnop.chromiumapp.org%2Fauth&");
  });

  test.each([
    ["http", "http://projeto.supabase.co"],
    ["barra final", "https://projeto.supabase.co/"],
    ["caminho", "https://projeto.supabase.co/x"],
    ["query", "https://projeto.supabase.co?x=1"],
    ["userinfo", "https://u@projeto.supabase.co"],
    ["caixa alta", "https://Projeto.supabase.co"],
    ["vazia", ""],
    ["não é URL", "projeto.supabase.co"],
  ])("origem do Supabase fora da forma (%s) lança", (_nome, supabaseOrigin) => {
    expect(() => buildAuthorizeUrl({ ...input, supabaseOrigin })).toThrow(/TRAMPO_SUPABASE_ORIGIN/);
  });

  test("aceita origem com porta explícita", () => {
    expect(buildAuthorizeUrl({ ...input, supabaseOrigin: "https://127.0.0.1:54321" })).toMatch(/^https:\/\/127\.0\.0\.1:54321\/auth\/v1\/authorize\?/);
  });
});

describe("parseAuthRedirect: a forma exata", () => {
  test("só o code, uma vez", () => {
    expect(parse(`${REDIRECT}?code=${CODE}`)).toEqual(ok);
  });

  test("fragmento vazio não muda nada", () => {
    expect(parse(`${REDIRECT}?code=${CODE}#`)).toEqual(ok);
  });

  test("só o UUID v4 em minúsculas passa (F1-AUTH-01, ADR-004 D7): a forma larga antiga, a maiúscula, a versão 1, 35 e 37, recusados", () => {
    const v4 = "0f1e2d3c-4b5a-4968-8776-5a4b3c2d1e0f";
    expect(parse(`${REDIRECT}?code=${v4}`)).toEqual({ ok: true, code: v4 });
    for (const code of ["abcdefgh", "a".repeat(128), v4.toUpperCase(), `${v4.slice(0, 14)}1${v4.slice(15)}`, v4.slice(1), `${v4}a`, `%20${v4}`]) {
      expect(parse(`${REDIRECT}?code=${code}`), code).toEqual(recusado);
    }
  });
});

describe("parseAuthRedirect: host e caminho, byte a byte", () => {
  test.each([
    ["raiz do host (o Site URL da opção A)", `${HOST}/?code=${CODE}`],
    ["raiz sem barra", `${HOST}?code=${CODE}`],
    ["barra final", `${REDIRECT}/?code=${CODE}`],
    ["caminho mais longo", `${REDIRECT}x?code=${CODE}`],
    ["subcaminho", `${REDIRECT}/x?code=${CODE}`],
    ["caminho com ..", `${HOST}/x/../auth?code=${CODE}`],
    ["caminho codificado", `${HOST}/%61uth?code=${CODE}`],
    ["caixa alta no caminho", `${HOST}/Auth?code=${CODE}`],
    ["caixa alta no host", `${REDIRECT.replace("abcdefgh", "ABCDEFGH")}?code=${CODE}`],
    ["outro ID de chromiumapp", `https://zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz.chromiumapp.org/auth?code=${CODE}`],
    ["outro host", `https://evil.example/auth?code=${CODE}`],
    ["host como sufixo", `${HOST}.evil.example/auth?code=${CODE}`],
    ["userinfo", `https://u@${HOST.slice(8)}/auth?code=${CODE}`],
    ["porta explícita", `${HOST}:443/auth?code=${CODE}`],
    ["http", `${REDIRECT.replace("https:", "http:")}?code=${CODE}`],
    ["prefixo do redirect noutra URL", `https://evil.example/?u=${REDIRECT}?code=${CODE}`],
    ["vazio", ""],
  ])("recusa %s", (_nome, url) => {
    expect(parse(url)).toEqual(recusado);
  });

  test("um redirectUri que não é URL recusa tudo, inclusive a própria string", () => {
    expect(parseAuthRedirect(`auth?code=${CODE}`, "auth")).toEqual(recusado);
  });
});

describe("parseAuthRedirect: fragmento e downgrade para implicit", () => {
  test.each([
    ["access_token no fragmento", `${REDIRECT}?code=${CODE}#access_token=eyJ.x.y`],
    ["fragmento só com token, sem query", `${REDIRECT}#access_token=eyJ.x.y&refresh_token=r&token_type=bearer`],
    ["code no fragmento", `${REDIRECT}#code=${CODE}`],
    ["code na query e no fragmento", `${REDIRECT}?code=${CODE}#code=${CODE}`],
    ["chave vazia no fragmento", `${REDIRECT}?code=${CODE}#=x`],
    ["erro com token junto", `${REDIRECT}#error=access_denied&access_token=eyJ.x.y`],
  ])("recusa %s", (_nome, url) => {
    expect(parse(url)).toEqual(recusado);
  });

  test("error_description sozinho no fragmento não é erro nem atalho: a query ainda decide", () => {
    expect(parse(`${REDIRECT}?code=${CODE}#error_description=x`)).toEqual(ok);
    expect(parse(`${REDIRECT}#error_description=x`)).toEqual(recusado);
  });
});

describe("parseAuthRedirect: erro do IdP é cancelamento, sem ecoar o texto (C-A3)", () => {
  test.each([
    ["error na query", `${REDIRECT}?error=access_denied&error_description=%3Cscript%3E`],
    ["error_code na query", `${REDIRECT}?error_code=bad_oauth_state`],
    ["error na query com o st antigo", `${REDIRECT}?st=${OLD_STATE}&error=access_denied`],
    ["error no fragmento", `${REDIRECT}#error=access_denied&error_code=401&error_description=texto+do+atacante`],
    ["error_code no fragmento, com código na query", `${REDIRECT}?code=${CODE}#error_code=x`],
  ])("%s", (_nome, url) => {
    const result = parse(url);
    expect(result).toEqual(cancelado);
    expect(JSON.stringify(result)).not.toMatch(/access_denied|script|atacante|bad_oauth/);
  });
});

describe("parseAuthRedirect: a query só com o code, uma vez (C-A2)", () => {
  test.each([
    ["o st antigo junto do code", `${REDIRECT}?code=${CODE}&st=${OLD_STATE}`],
    ["o st antigo antes do code", `${REDIRECT}?st=${OLD_STATE}&code=${CODE}`],
    ["só o st antigo", `${REDIRECT}?st=${OLD_STATE}`],
    ["sem code", `${REDIRECT}?x=1`],
    ["sem query", REDIRECT],
    ["query vazia", `${REDIRECT}?`],
    ["parâmetro extra", `${REDIRECT}?code=${CODE}&x=1`],
    ["parâmetro extra vazio", `${REDIRECT}?code=${CODE}&`],
    ["code repetido", `${REDIRECT}?code=${CODE}&code=${CODE}`],
    ["code repetido, o 2º diferente", `${REDIRECT}?code=${CODE}&code=0f1e2d3c-4b5a-4968-8776-5a4b3c2d1e0f`],
    ["code fora do formato", `${REDIRECT}?code=abc_def_ghi`],
    ["code com espaço (+)", `${REDIRECT}?code=abcd+efgh`],
    ["code vazio", `${REDIRECT}?code=`],
    ["chave Code em maiúscula", `${REDIRECT}?Code=${CODE}`],
  ])("recusa %s", (_nome, url) => {
    expect(parse(url)).toEqual(recusado);
  });
});
