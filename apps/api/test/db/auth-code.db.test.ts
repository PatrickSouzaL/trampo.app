// F1-AUTH-01 (ADR-004 D7, emenda da sessão 38; condição A4) contra o GoTrue local do runner: um código de autorização
// de verdade, emitido pelo GoTrue da CLI fixada no CI, tem a forma exata do `AuthCodeSchema` (o UUID v4 em minúsculas),
// e a troca `grant_type=pkce` com ele dá a sessão pelo adapter real. Se uma troca de CLI mudar o formato do código,
// este caso derruba o PR antes de o login real falhar fechado.
//
// O caminho é o do e-mail com PKCE, o único que a pilha local completa sem um IdP: `POST /auth/v1/otp` com o
// `code_challenge` (S256), o link lido no Mailpit da pilha (o `[local_smtp]` do config.toml, ligado para isto), e o
// `GET /auth/v1/verify` que redireciona com `?code=`. O usuário é sintético (`@example.com`) e só existe nesta pilha.
// Um e-mail por execução: o `email_sent` do config.toml é 2 por hora.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

import { AuthCodeSchema } from "@trampo/contracts/auth";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import { createGotrueTokenClient } from "../../src/infrastructure/supabase/gotrue-token-client.js";
import { rawAuthPost } from "./support/auth-stack.js";
import { parseLocalStackEnv, type LocalStack } from "./support/local-stack-env.js";

const stack: LocalStack = parseLocalStackEnv(process.env);
const client = createGotrueTokenClient({ url: stack.apiUrl, publishableKey: stack.publishableKey });
const HEADERS = { apikey: stack.publishableKey, "content-type": "application/json" } as const;

/** O Mailpit da pilha, sempre em 127.0.0.1, na porta do `[local_smtp]` do config.toml (a CLI não a imprime). */
function mailpitOrigin(): URL {
  const config = readFileSync(new URL("../../../../supabase/config.toml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const section = /^\[local_smtp\]\n((?:(?!^\[).*\n)*)/m.exec(config)?.[1] ?? "";
  expect(section).toMatch(/^enabled = true$/m);
  const port = /^port = (\d{1,5})$/m.exec(section)?.[1];
  expect(port).toBeDefined();
  return new URL(`http://127.0.0.1:${port}`);
}

const SearchSchema = z.object({ messages: z.array(z.object({ ID: z.string().regex(/^[\w-]{1,64}$/) })) });
const MessageSchema = z.object({ Text: z.string().max(65_536) });

/** O link de verificação do e-mail mandado a `email`, com algumas tentativas (o SMTP é assíncrono). */
async function verifyLink(mailpit: URL, email: string): Promise<URL> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const search = await fetch(new URL(`/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`, mailpit), { signal: AbortSignal.timeout(5_000) });
    const [first] = SearchSchema.parse(await search.json()).messages;
    if (first !== undefined) {
      const message = MessageSchema.parse(await (await fetch(new URL(`/api/v1/message/${first.ID}`, mailpit), { signal: AbortSignal.timeout(5_000) })).json());
      const href = /https?:\/\/\S+\/auth\/v1\/verify\?\S+/.exec(message.Text)?.[0];
      expect(href).toBeDefined();
      return new URL(href as string);
    }
    await sleep(250);
  }
  throw new Error("o e-mail do link não chegou ao Mailpit em 10 s");
}

describe("F1-AUTH-01: o código real do GoTrue da CLI (A4)", () => {
  test("o fluxo de e-mail com PKCE dá um código na forma exata (o UUID v4 em minúsculas), e a troca pkce com ele dá a sessão", async () => {
    const mailpit = mailpitOrigin();
    const email = `trampo-db-${randomUUID()}@example.com`;
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    // O `redirect_to` na forma do portal (ADR-027 §13, C13.6): a Redirect URL exata do config.toml, sem query.
    const redirectTo = "https://portal.exemplo.test/auth/retorno";
    const otp = await rawAuthPost(stack, `/auth/v1/otp?redirect_to=${encodeURIComponent(redirectTo)}`, HEADERS, JSON.stringify({ email, create_user: true, code_challenge: challenge, code_challenge_method: "s256" }));
    expect(otp.status).toBe(200);

    const link = await verifyLink(mailpit, email);
    // Só a origem da pilha: nada do corpo do e-mail escolhe para onde o teste vai.
    expect(link.origin).toBe(stack.apiUrl.origin);
    expect(link.pathname).toBe("/auth/v1/verify");
    const verified = await fetch(link, { redirect: "manual", signal: AbortSignal.timeout(5_000) });
    expect([302, 303]).toContain(verified.status);
    const returned = new URL(verified.headers.get("location") ?? "about:blank");
    // O retorno que o portal aceita (§13): a Redirect URL exata, só com a chave `code` e sem fragmento.
    expect(`${returned.origin}${returned.pathname}`).toBe(redirectTo);
    expect([...returned.searchParams.keys()]).toEqual(["code"]);
    expect(returned.hash).toBe("");
    const code = returned.searchParams.get("code");

    // A forma exata (A1) e o fato da emenda: v4, 36 caracteres, minúsculas.
    expect(AuthCodeSchema.safeParse(code).success).toBe(true);
    expect(code).toHaveLength(36);
    expect(code).toBe(code?.toLowerCase());

    const exchanged = await client.exchangePkce(code as string, verifier);
    expect(exchanged).toMatchObject({ ok: true, tokens: { expiresIn: 900 } });
    // O código vale uma vez: a 2ª troca é recusada pelo GoTrue (o fluxo foi consumido).
    await expect(client.exchangePkce(code as string, verifier)).resolves.toEqual({ ok: false, reason: "recusado" });
  });

  test("o mesmo código em maiúsculas nem sai do adapter (A2): a forma que o GoTrue nunca emite", async () => {
    const code = randomUUID();
    await expect(client.exchangePkce(code.toUpperCase(), "v".repeat(43))).resolves.toEqual({ ok: false, reason: "nao_recebido" });
  });
});
