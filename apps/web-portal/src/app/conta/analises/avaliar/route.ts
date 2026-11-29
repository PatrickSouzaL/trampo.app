// POST /conta/analises/avaliar (ADR-031 §7.10 D10.5): a avaliação de uma análise do histórico. `Origin` exato e
// `Sec-Fetch-Site` `same-origin` antes de tudo, o formulário exato e um `POST` na API servidor a servidor. Sem `GET`
// (405): um link de outro site não avalia nada. Fora do segmento da página (cuidado 37). A lógica é da DAL
// (`server/history.ts`); aqui só a tradução.
import { COOKIE_NAMES, readCookie } from "../../../../server/cookies";
import { toResponse } from "../../../../server/edge";
import { getPortalHistory } from "../../../../server/runtime";

export async function POST(request: Request): Promise<Response> {
  return toResponse(
    await getPortalHistory().rate({
      origin: request.headers.get("origin"),
      secFetchSite: request.headers.get("sec-fetch-site"),
      contentType: request.headers.get("content-type"),
      body: request.body,
      sessionCookie: readCookie(request.headers.get("cookie"), COOKIE_NAMES.sessao),
    }),
  );
}
