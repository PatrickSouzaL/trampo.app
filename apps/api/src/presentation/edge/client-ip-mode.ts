// O modo de IP do cliente (S-5a; ADR-030 §8.2 D2 e §8.3 condição 3; emenda da sessão 36 do ADR-007 D5 e do ADR-014 D10),
// lido no boot em falha fechada. Uma função só lê juntos o `API_CLIENT_IP_SOURCE`, o `API_BEHIND_PROXY` e o
// `TRUST_PROXY` (já validado pelo `EdgeEnvSchema`), porque um sem os outros não diz de onde vem o IP:
// - `socket` (a estação, ou um proxy de IP fixo): o `request.ip` do Fastify; o `API_BEHIND_PROXY` concorda com o
//   `TRUST_PROXY` (true exige os saltos, false os proíbe), senão o limite antes do JWT vira global no IP do proxy;
// - `ultimo-xff` (o Cloud Run, só depois da sonda): a última entrada do X-Forwarded-For; exige `API_BEHIND_PROXY=true`
//   e `TRUST_PROXY=false` (o `request.ip` não é usado nesse modo).
// Os dois são obrigatórios fora de `NODE_ENV=test` exato (sem `NODE_ENV` conta como produção); em teste, ausentes, o
// modo é `socket` e o `API_BEHIND_PROXY` segue o `TRUST_PROXY`. O `EDGE_AUTH_KEYS` do plano do Koyeb saiu: presente,
// mesmo vazio, derruba o boot (variável morta não fica no ambiente). A mensagem é fixa e não repete valor.
export type ClientIpSource = "socket" | "ultimo-xff";

export interface ClientIpMode {
  readonly source: ClientIpSource;
  readonly behindProxy: boolean;
}

export class ClientIpModeConfigError extends Error {
  constructor() {
    super(
      "API_CLIENT_IP_SOURCE, API_BEHIND_PROXY e TRUST_PROXY incoerentes (socket ou ultimo-xff; ultimo-xff exige API_BEHIND_PROXY=true e TRUST_PROXY=false; EDGE_AUTH_KEYS não é mais lida)",
    );
    this.name = "ClientIpModeConfigError";
  }
}

const SOURCES: ReadonlySet<string> = new Set<ClientIpSource>(["socket", "ultimo-xff"]);

function isClientIpSource(value: string): value is ClientIpSource {
  return SOURCES.has(value);
}

export function readClientIpMode(
  source: Readonly<Record<string, string | undefined>>,
  trustProxy: false | readonly string[],
): ClientIpMode {
  if (source["EDGE_AUTH_KEYS"] !== undefined) throw new ClientIpModeConfigError();
  const testStack = source["NODE_ENV"] === "test";
  const hasHops = trustProxy !== false;

  const rawSource = source["API_CLIENT_IP_SOURCE"] ?? "";
  const ipSource = rawSource === "" && testStack ? "socket" : rawSource;
  if (!isClientIpSource(ipSource)) throw new ClientIpModeConfigError();

  const rawBehind = source["API_BEHIND_PROXY"] ?? "";
  if (ipSource === "socket" && rawBehind === "" && testStack) return { source: ipSource, behindProxy: hasHops };
  if (rawBehind !== "true" && rawBehind !== "false") throw new ClientIpModeConfigError();
  const behindProxy = rawBehind === "true";

  if (ipSource === "ultimo-xff") {
    if (!behindProxy || hasHops) throw new ClientIpModeConfigError();
  } else if (behindProxy !== hasHops) {
    throw new ClientIpModeConfigError();
  }
  return { source: ipSource, behindProxy };
}
