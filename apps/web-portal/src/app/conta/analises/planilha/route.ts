// POST /conta/analises/planilha (ADR-040 D3): o histórico em CSV, como anexo. As mesmas barreiras da exportação: `Origin`
// exato e `Sec-Fetch-Site` `same-origin` antes de tudo, e sem `GET` (405), porque um link de outro site gastaria o limite da
// pessoa. A lógica é da DAL (`server/account.ts`); aqui só a tradução.
import { COOKIE_NAMES, readCookie } from "../../../../server/cookies";
import { toResponse } from "../../../../server/edge";
import { getPortalAccount } from "../../../../server/runtime";

export async function POST(request: Request): Promise<Response> {
  return toResponse(
    await getPortalAccount().exportSheet({
      origin: request.headers.get("origin"),
      secFetchSite: request.headers.get("sec-fetch-site"),
      sessionCookie: readCookie(request.headers.get("cookie"), COOKIE_NAMES.sessao),
    }),
  );
}
