// O encerramento no SIGTERM (S-5a; ADR-030 §8.2 D8 e §8.3 condição 17; emenda da sessão 36 do ADR-007 D5). O Cloud
// Run manda o SIGTERM e dá 10 s antes do SIGKILL (F17). O tratador, com o relógio injetado:
// 1. vale só na 1ª chamada (um 2º sinal não faz nada);
// 2. arma o prazo de 8 s, num timer `unref`, que força `exit(1)`;
// 3. fecha os streams SSE abertos (cada um recebe um `error` inteiro e o fim; os que abrirem depois fecham na hora);
// 4. fecha o servidor (o Fastify já responde 503 aos pedidos novos) e sai com 0, ou com 1 se o `close` rejeitar;
// 5. depois do 1º `exit`, nada mais: nem o prazo nem um `close` atrasado saem de novo.
// O main.ts só liga o tratador aos sinais.
import type { OpenStreams } from "../presentation/streaming/open-streams.js";

/** Abaixo dos 10 s do SIGKILL do Cloud Run, com folga para o `exit`. */
export const SHUTDOWN_DEADLINE_MS = 8_000;

export interface ShutdownTimer {
  unref(): void;
}

export interface ShutdownDeps {
  /** Fecha o servidor (o `app.close()` do Fastify). */
  readonly close: () => Promise<void>;
  readonly streams: Pick<OpenStreams, "closeAll">;
  readonly exit: (code: number) => void;
  /** O relógio: arma o prazo (o `setTimeout` em produção). */
  readonly setTimer: (fn: () => void, ms: number) => ShutdownTimer;
  /** A linha `encerrando` com o sinal (a lista fechada do ADR-010). */
  readonly log: (signal: string) => void;
}

export function createShutdown(deps: ShutdownDeps): (signal: string) => void {
  let started = false;
  let exited = false;
  const exitOnce = (code: number): void => {
    if (exited) return;
    exited = true;
    deps.exit(code);
  };
  return (signal) => {
    if (started) return;
    started = true;
    deps.log(signal);
    deps.setTimer(() => exitOnce(1), SHUTDOWN_DEADLINE_MS).unref();
    deps.streams.closeAll();
    deps.close().then(
      () => exitOnce(0),
      () => exitOnce(1),
    );
  };
}
