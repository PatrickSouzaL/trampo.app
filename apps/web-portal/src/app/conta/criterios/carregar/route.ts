// POST /conta/criterios/carregar (ADR-028 §4.8): o arquivo de critérios vira rascunho na tela, e nada se grava. Destino
// fixo (303), sem `GET` (405). A leitura com teto é da DAL (`server/criteria-file.ts`); aqui só a tradução.
import { COOKIE_NAMES, readCookie } from "../../../../server/cookies";
import { toResponse } from "../../../../server/edge";
import { getPortalCriteria } from "../../../../server/runtime";

export async function POST(request: Request): Promise<Response> {
  return toResponse(
    await getPortalCriteria().upload({
      origin: request.headers.get("origin"),
      secFetchSite: request.headers.get("sec-fetch-site"),
      contentType: request.headers.get("content-type"),
      body: request.body,
      sessionCookie: readCookie(request.headers.get("cookie"), COOKIE_NAMES.sessao),
    }),
  );
}
