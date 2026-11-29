// O GFE simulado (S-5a; ADR-030 §8.2 D2): um proxy reverso local em Node que faz o que o Google Front End do Cloud Run
// deve fazer, e que a sonda do HITL-047 parte 3 confere: repassa o pedido ao contêiner e ACRESCENTA `, <IP do socket>`
// ao X-Forwarded-For que o cliente mandou (ou o cria). O valor do cliente fica à esquerda, intacto. Nenhum outro
// cabeçalho muda; o corpo e a resposta passam em fluxo.
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeGfe {
  readonly port: number;
  /** Quantos pedidos o GFE repassou. */
  readonly forwarded: () => number;
  close(): Promise<void>;
}

/** O X-Forwarded-For que o GFE manda adiante: o do cliente (já juntado pelo Node, se repetido) e o IP do socket. */
export function appendForwardedFor(headers: IncomingHttpHeaders, socketAddress: string): string {
  const existing = headers["x-forwarded-for"];
  return existing === undefined || existing === "" ? socketAddress : `${existing}, ${socketAddress}`;
}

export async function startFakeGfe(targetPort: number): Promise<FakeGfe> {
  let forwarded = 0;
  const server: Server = createServer((incoming, outgoing) => {
    forwarded += 1;
    const headers = { ...incoming.headers, "x-forwarded-for": appendForwardedFor(incoming.headers, incoming.socket.remoteAddress ?? "") };
    const upstream = request(
      { host: "127.0.0.1", port: targetPort, method: incoming.method, path: incoming.url, headers },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);
      },
    );
    upstream.on("error", () => outgoing.destroy());
    incoming.pipe(upstream);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    forwarded: () => forwarded,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
