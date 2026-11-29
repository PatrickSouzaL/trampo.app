// POST /conta/dados/historico (ADR-031 §7.2 D6.5): liga ou desliga (e apaga) o histórico das análises. `Origin`
// exato e `Sec-Fetch-Site` `same-origin`, um campo só no formulário e um `PUT` na API. Sem `GET` (405): um link de
// outro site não muda nada. Fora do segmento da página (cuidado 37). A lógica é da DAL (`server/account.ts`); aqui só a
// tradução.
import { COOKIE_NAMES, readCookie } from "../../../../server/cookies";
import { toResponse } from "../../../../server/edge";
import { getPortalAccount } from "../../../../server/runtime";

export async function POST(request: Request): Promise<Response> {
  return toResponse(
    await getPortalAccount().setHistory({
      origin: request.headers.get("origin"),
      secFetchSite: request.headers.get("sec-fetch-site"),
      contentType: request.headers.get("content-type"),
      body: request.body,
      sessionCookie: readCookie(request.headers.get("cookie"), COOKIE_NAMES.sessao),
    }),
  );
}
