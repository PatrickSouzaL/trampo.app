// POST /conta/criterios/baixar (ADR-028 §4.8): os critérios salvos como anexo JSON, com as barreiras da exportação
// (`Origin` exato e `Sec-Fetch-Site` `same-origin`). Sem `GET` (405). A lógica é da DAL; aqui só a tradução.
import { COOKIE_NAMES, readCookie } from "../../../../server/cookies";
import { toResponse } from "../../../../server/edge";
import { getPortalCriteria } from "../../../../server/runtime";

export async function POST(request: Request): Promise<Response> {
  return toResponse(
    await getPortalCriteria().download({
      origin: request.headers.get("origin"),
      secFetchSite: request.headers.get("sec-fetch-site"),
      sessionCookie: readCookie(request.headers.get("cookie"), COOKIE_NAMES.sessao),
    }),
  );
}
