// O ponto único do IP do cliente (S-5a; ADR-030 §8.2 D2 e §8.3 condição 2; emenda da sessão 36 do ADR-007 D5 e do
// ADR-014 D4 e D10). O buildApp decora a requisição com o getter `request.clientIp`, e só ele é lido: o limitador antes
// do JWT e o rate limit por IP contam pelo mesmo valor. Nenhum outro arquivo de `src/` lê `request.ip` nem cabeçalho
// de encaminhamento (um teste confere pelo código).
// - `socket`: o `request.ip` do Fastify, que já respeita o `trustProxy` do ADR-007 D5.
// - `ultimo-xff`: a ÚLTIMA entrada do X-Forwarded-For, a que o GFE do Cloud Run acrescenta (a primeira é do cliente),
//   conferida por `net.isIP`. Vazia, ausente, com porta, com colchetes ou fora da forma: o balde único do ADR-014 D4,
//   nunca outra posição e nunca o socket (o socket é o do GFE). O Node junta cabeçalhos repetidos com ", ", então a
//   última de todas vence. O corte é pela última vírgula, sem montar a lista.
// O `X-Real-IP` e o `Forwarded` não são lidos em modo nenhum.
import { isIP } from "node:net";

import type { FastifyRequest } from "fastify";

import { INVALID_ADDRESS_BUCKET } from "./client-address.js";
import type { ClientIpSource } from "./client-ip-mode.js";

declare module "fastify" {
  interface FastifyRequest {
    /** O IP do cliente pelo modo do boot (S-5a). Fora da forma: `INVALID_ADDRESS_BUCKET`. */
    readonly clientIp: string;
  }
}

/** A última entrada do X-Forwarded-For, se for um IP; senão, o balde único. */
export function lastForwardedForAddress(header: string | readonly string[] | undefined): string {
  if (header === undefined) return INVALID_ADDRESS_BUCKET;
  const joined = typeof header === "string" ? header : header.join(",");
  const last = joined.slice(joined.lastIndexOf(",") + 1).trim();
  return isIP(last) === 0 ? INVALID_ADDRESS_BUCKET : last;
}

/** O getter do `request.clientIp` para o modo dado. */
export function clientIpReader(source: ClientIpSource): (request: FastifyRequest) => string {
  if (source === "ultimo-xff") return (request) => lastForwardedForAddress(request.headers["x-forwarded-for"]);
  return (request) => request.ip;
}
