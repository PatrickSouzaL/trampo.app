// O registro dos streams SSE abertos (S-5a; ADR-030 §8.2 D8 e §8.3 condição 17; emenda da sessão 36 do ADR-007 D5).
// A rota de análise registra cada stream com o id da requisição; o encerramento no SIGTERM (composition/shutdown.ts)
// os fecha antes de fechar o servidor: cada um recebe um `error` SERVICO_INDISPONIVEL inteiro e o fim. Um evento é um
// `push` só, então o cliente nunca vê um `result` pela metade; a análise que termina depois escreve num stream fechado
// (o `write` devolve `false`) e nada vai ao histórico. Um stream registrado com o encerramento em curso fecha na hora.
import { apiError } from "../api-error.js";
import type { SseStream } from "./sse-stream.js";

function interrupt(stream: SseStream, requestId: string): boolean {
  if (!stream.open) return false;
  stream.write({ type: "error", error: apiError("SERVICO_INDISPONIVEL", requestId).body });
  stream.end();
  return true;
}

export class OpenStreams {
  readonly #open = new Map<SseStream, string>();
  #closing = false;

  /** Quantos streams registrados ainda não fecharam. */
  get size(): number {
    return this.#open.size;
  }

  /** Acompanha o stream até ele fechar. Com o encerramento em curso, fecha na hora. */
  track(stream: SseStream, requestId: string): void {
    if (this.#closing) {
      interrupt(stream, requestId);
      return;
    }
    this.#open.set(stream, requestId);
    stream.readable.once("close", () => this.#open.delete(stream));
  }

  /** O encerramento: fecha cada stream aberto e os que vierem depois. Devolve quantos estavam abertos. */
  closeAll(): number {
    this.#closing = true;
    let closed = 0;
    for (const [stream, requestId] of this.#open) {
      if (interrupt(stream, requestId)) closed += 1;
    }
    this.#open.clear();
    return closed;
  }
}
