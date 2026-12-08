// A identidade da conta no GoTrue (F1-PORTAL-05; ADR-029 §7 P1 a P3; condições P-1 a P-4). Sem SDK, no molde do
// gotrue-token-client: `GET /auth/v1/user` com o Bearer **do próprio usuário** e a chave *publishable* no `apikey` (zero
// chave *secret*), URL fixa derivada de `SUPABASE_URL`, `redirect: "error"`, prazo de 1.500 ms, resposta com no máximo
// 32 KiB e lista fechada de cabeçalhos. Do objeto do usuário, só três coisas saem: o e-mail (vazio é `null`), os
// provedores de login (fora de `github` e `google`, `outro`; sem repetição, na ordem do contrato) e a data da conta. O
// nome e a foto que o IdP deu, o id, o telefone e o resto nunca passam daqui. Nunca rejeita, e nada do token nem da
// resposta vai a mensagem ou log.
import { ExportedIdentitySchema, ExportedProviderSchema, type ExportedProvider } from "@trampo/contracts/account";
import { z } from "zod";

import { parseJsonWithoutPrototypeKeys } from "../../application/llm/llm-output-guard.js";
import type { AccountIdentityRead, AccountIdentityReader } from "../../application/ports/account-identity.js";
import { decodeUtf8, readCapped } from "../llm/llm-http.js";

export const GOTRUE_USER_READER_POLICY = Object.freeze({
  timeoutMs: 1_500,
  maxResponseBytes: 32 * 1024,
  /** Os únicos cabeçalhos que o adapter põe, na ordem. */
  outboundHeaders: Object.freeze(["apikey", "authorization", "accept"] as const),
});

export interface GotrueUserReaderConfig {
  /** Origem do projeto (a mesma `SUPABASE_URL` do JWT). */
  readonly url: URL;
  readonly publishableKey: string;
  /** Só para os testes encurtarem o prazo. */
  readonly timeoutMs?: number;
}

/** Mensagem fixa: nunca repete a chave recebida. */
export class GotrueUserReaderConfigError extends Error {
  constructor() {
    super("SUPABASE_PUBLISHABLE_KEY precisa ser uma chave publishable (sb_publishable_...); secret e legada são recusadas");
    this.name = "GotrueUserReaderConfigError";
  }
}

const PUBLISHABLE_KEY = /^sb_publishable_[\w-]{1,256}$/;
const UNAVAILABLE: AccountIdentityRead = { ok: false };

/** Só as chaves que a projeção lê; o resto do objeto do GoTrue é ignorado e nunca copiado. */
const UserSchema = z.object({
  email: z.string().optional(),
  created_at: z.string(),
  app_metadata: z.object({ provider: z.string().optional(), providers: z.array(z.string()).optional() }),
});

function providersOf(meta: z.infer<typeof UserSchema>["app_metadata"]): ExportedProvider[] {
  const raw = meta.providers ?? (meta.provider === undefined ? [] : [meta.provider]);
  const named = new Set(raw.map((provider): ExportedProvider => (provider === "github" || provider === "google" ? provider : "outro")));
  return ExportedProviderSchema.options.filter((provider) => named.has(provider));
}

export function createGotrueUserReader(config: GotrueUserReaderConfig): AccountIdentityReader {
  if (!PUBLISHABLE_KEY.test(config.publishableKey)) throw new GotrueUserReaderConfigError();
  const endpoint = new URL("/auth/v1/user", config.url);
  const timeoutMs = config.timeoutMs ?? GOTRUE_USER_READER_POLICY.timeoutMs;
  const apikey = config.publishableKey;

  return {
    async read(accessToken, signal): Promise<AccountIdentityRead> {
      try {
        const response = await fetch(endpoint, {
          method: "GET",
          headers: { apikey, authorization: `Bearer ${accessToken}`, accept: "application/json" },
          // Seguir um redirecionamento levaria o Bearer para outro host.
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        });
        if (response.status !== 200 || response.body === null) {
          await response.body?.cancel();
          return UNAVAILABLE;
        }
        const bytes = await readCapped(response.body, GOTRUE_USER_READER_POLICY.maxResponseBytes);
        const text = bytes === null ? null : decodeUtf8(bytes);
        if (text === null) return UNAVAILABLE;
        const parsed = parseJsonWithoutPrototypeKeys(text);
        if (!parsed.ok) return UNAVAILABLE;
        const user = UserSchema.safeParse(parsed.value);
        if (!user.success) return UNAVAILABLE;
        const created = new Date(user.data.created_at);
        const email = user.data.email === undefined || user.data.email === "" ? null : user.data.email;
        const identity = ExportedIdentitySchema.safeParse({
          email,
          providers: providersOf(user.data.app_metadata),
          createdAt: Number.isNaN(created.getTime()) ? "" : created.toISOString(),
        });
        return identity.success ? { ok: true, identity: identity.data } : UNAVAILABLE;
      } catch {
        return UNAVAILABLE;
      }
    },
  };
}
