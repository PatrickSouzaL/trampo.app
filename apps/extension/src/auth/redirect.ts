// Leitura da URL de retorno do `launchWebAuthFlow` (ADR-004 D3 passo 7; SR-18), em falha fechada.
// A URL é dado hostil: nada dela é exibido nem registrado, e o texto de `error` é do atacante.
// F1-AUTH-02 (ADR-004, emenda da sessão 42, A3): o `state` saiu do fluxo, e o retorno bom é só `?code=<UUID v4>`.
import { AuthCodeSchema } from "@trampo/contracts/auth";

/**
 * - `ok`: o código, pronto para a troca;
 * - `cancelado`: negação ou cancelamento no IdP (`error` ou `error_code`), `{ false, null }` no painel (D12);
 * - `recusado`: retorno adulterado, `{ false, "ERRO_INTERNO" }` no painel, sem troca (D12).
 */
export type AuthRedirectResult = { readonly ok: true; readonly code: string } | { readonly ok: false; readonly motivo: "cancelado" | "recusado" };

const RECUSADO: AuthRedirectResult = { ok: false, motivo: "recusado" };
const CANCELADO: AuthRedirectResult = { ok: false, motivo: "cancelado" };

/** O fragmento só pode trazer o erro do IdP. Qualquer outra chave, como `access_token`, é *downgrade* para *implicit*. */
const FRAGMENT_KEYS: ReadonlySet<string> = new Set(["error", "error_code", "error_description"]);
const ERROR_KEYS = ["error", "error_code"] as const;
/** A query inteira do retorno bom: a chave `code` e o valor, nada antes nem depois (C-A2). */
const CODE_QUERY_PREFIX = "?code=";

function keysOf(params: URLSearchParams): string[] {
  return [...params.keys()];
}

/**
 * Aceita só `<redirectUri>?code=<código>`:
 * - o trecho antes de `?` ou `#` é igual ao `redirectUri`, byte a byte (sem barra final, sem `userinfo`,
 *   sem porta, sem caixa diferente). A raiz do host, destino do Site URL na opção A do D15, é recusada;
 * - o fragmento só pode ter `error`, `error_code` e `error_description`;
 * - `error` ou `error_code` na query ou no fragmento é cancelamento, sem ecoar o texto;
 * - a query crua é exatamente `?code=` e um valor que casa com o `AuthCodeSchema` (o UUID v4 em minúsculas, que não
 *   tem `&` nem `=`): o `?st=` antigo, uma chave a mais (mesmo vazia), o `code` repetido ou fora da forma são recusa.
 */
export function parseAuthRedirect(url: string, redirectUri: string): AuthRedirectResult {
  const cut = url.search(/[?#]/);
  const base = cut === -1 ? url : url.slice(0, cut);
  if (base !== redirectUri || !URL.canParse(url)) return RECUSADO;

  const parsed = new URL(url);
  const fragment = new URLSearchParams(parsed.hash.slice(1));
  if (keysOf(fragment).some((key) => !FRAGMENT_KEYS.has(key))) return RECUSADO;

  const query = parsed.searchParams;
  if (ERROR_KEYS.some((key) => query.has(key) || fragment.has(key))) return CANCELADO;

  if (!parsed.search.startsWith(CODE_QUERY_PREFIX)) return RECUSADO;
  const code = AuthCodeSchema.safeParse(parsed.search.slice(CODE_QUERY_PREFIX.length));
  if (!code.success) return RECUSADO;
  return { ok: true, code: code.data };
}
