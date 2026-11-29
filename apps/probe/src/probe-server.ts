// A sonda do HITL-047 parte 3 (S-5b; ADR-030 §8.2 D2, D8 e §8.3 condições 7 e 18; runbook hospedagem-s5 §6). Um
// servidor Node sem dependência e sem nenhuma variável do projeto, que roda no Cloud Run antes da API para medir:
// - `GET /eco`: o número de entradas do X-Forwarded-For e a última (a que o GFE deve acrescentar com o IP de quem
//   mede, deixando o valor forjado pelo cliente à esquerda), e se o `Forwarded` e o `X-Real-IP` chegaram;
// - `GET /caminho/*`: o caminho cru como chegou ao contêiner (o que o GFE faz com `..`, `%2F`, `//` e `%41`);
// - `GET /sse`: um stream sintético de 45 s, um evento por segundo com o tempo do servidor (o buffer do GFE);
// - `GET /health`.
// O log tem só a rota, o status e o número de entradas: nunca um IP, o caminho cru ou a query (SR-12). As respostas
// cortam o que ecoam (64 caracteres na entrada, 256 no caminho). Roda direto no Node: só `node:` e tipos apagáveis.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export const PROBE_DEFAULTS = Object.freeze({ sseDurationMs: 45_000, tickMs: 1_000 });

export interface ProbeOptions {
  readonly sseDurationMs?: number;
  readonly tickMs?: number;
  /** Uma linha JSON por pedido (o main.ts passa o stdout). */
  readonly log: (line: string) => void;
}

const ENTRY_MAX = 64;
const PATH_MAX = 256;

/** O Node já junta o cabeçalho repetido com ", "; a lista (o tipo do Node permite) é juntada do mesmo jeito. */
export function forwardedForSummary(value: string | readonly string[] | undefined): { entradas: number; ultimaEntrada: string | null } {
  const header = [value ?? ""].flat().join(", ");
  if (header === "") return { entradas: 0, ultimaEntrada: null };
  const last = header.slice(header.lastIndexOf(",") + 1);
  return { entradas: header.split(",").length, ultimaEntrada: last.trim().slice(0, ENTRY_MAX) };
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function streamSse(res: ServerResponse, durationMs: number, tickMs: number): void {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
  const started = performance.now();
  let seq = 0;
  const timer = setInterval(() => {
    const ms = Math.round(performance.now() - started);
    if (ms >= durationMs) {
      clearInterval(timer);
      res.end("event: fim\ndata: {}\n\n");
      return;
    }
    seq += 1;
    res.write(`event: tique\ndata: ${JSON.stringify({ seq, ms })}\n\n`);
  }, tickMs);
  res.on("close", () => clearInterval(timer));
}

export function createProbeServer(options: ProbeOptions): Server {
  const durationMs = options.sseDurationMs ?? PROBE_DEFAULTS.sseDurationMs;
  const tickMs = options.tickMs ?? PROBE_DEFAULTS.tickMs;
  const { log } = options;
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const raw = String(req.url);
    const query = raw.indexOf("?");
    const path = query === -1 ? raw : raw.slice(0, query);
    if (req.method !== "GET") {
      res.writeHead(405, { allow: "GET" });
      res.end();
      log(JSON.stringify({ rota: "metodo", status: 405 }));
      return;
    }
    if (path === "/health") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      res.end("ok");
      log(JSON.stringify({ rota: "/health", status: 200 }));
    } else if (path === "/eco") {
      const summary = forwardedForSummary(req.headers["x-forwarded-for"]);
      json(res, 200, { ...summary, temForwarded: req.headers["forwarded"] !== undefined, temXRealIp: req.headers["x-real-ip"] !== undefined });
      log(JSON.stringify({ rota: "/eco", status: 200, entradas: summary.entradas }));
    } else if (path.startsWith("/caminho/")) {
      json(res, 200, { caminhoCru: path.slice(0, PATH_MAX) });
      log(JSON.stringify({ rota: "/caminho", status: 200 }));
    } else if (path === "/sse") {
      streamSse(res, durationMs, tickMs);
      log(JSON.stringify({ rota: "/sse", status: 200 }));
    } else {
      json(res, 404, { erro: "rota inexistente" });
      log(JSON.stringify({ rota: "outra", status: 404 }));
    }
  });
}
