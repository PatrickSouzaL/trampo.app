// O Service Worker vivo enquanto houver painel (F1-EXT-11; ADR-025 §6.8 D33). O MV3 encerra o SW depois de ~30 s sem
// eventos, e a porta parada não reinicia o relógio (Chrome 114+); uma chamada de API da extensão reinicia (Chrome 110+).
// Um intervalo só, armado pela 1ª porta confiável depois do `hello` e desarmado no `onDisconnect` da última: sem painel
// aberto, o SW volta a suspender. O tique não faz rede, não lê dado e não loga; a falha é engolida e o intervalo segue.
import type { PanelPort } from "./worker-port";

/** Abaixo dos ~30 s de ociosidade do MV3. */
export const KEEPALIVE_INTERVAL_MS = 20_000;

/** Devolve o `keepAlive` do `PortContext`: chamado com a porta confiável no `hello`. */
export function createKeepAlive(ping: () => Promise<unknown>): (port: PanelPort) => void {
  const ports = new Set<PanelPort>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const tick = (): void => {
    try {
      void ping().catch(() => undefined);
    } catch {
      // A exceção síncrona da API também não derruba o intervalo.
    }
  };
  return (port) => {
    if (ports.has(port)) return;
    ports.add(port);
    port.onDisconnect.addListener(() => {
      ports.delete(port);
      if (ports.size > 0) return;
      clearInterval(timer);
      timer = undefined;
    });
    timer ??= setInterval(tick, KEEPALIVE_INTERVAL_MS);
  };
}
