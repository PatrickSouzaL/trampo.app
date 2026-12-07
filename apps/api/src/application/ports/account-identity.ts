// A identidade da conta na exportação (F1-PORTAL-05; ADR-029 §7 P1 a P3): o e-mail, os provedores de login e a data
// da conta, que só o serviço de autenticação conhece (a API só tem o `sub`). O adapter lê com o Bearer do próprio
// usuário e a chave *publishable* (zero chave *secret*) e já projeta só os três campos; o caso de uso revalida pelo
// contrato. Nunca rejeita: qualquer falha é `{ ok: false }`, e a exportação inteira cai (falha fechada).
import type { ExportedIdentity } from "@trampo/contracts/account";

export type AccountIdentityRead = { readonly ok: true; readonly identity: ExportedIdentity } | { readonly ok: false };

export interface AccountIdentityReader {
  read(accessToken: string, signal: AbortSignal): Promise<AccountIdentityRead>;
}
