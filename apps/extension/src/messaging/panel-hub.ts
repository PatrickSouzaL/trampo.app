// Portas confiáveis do painel que recebem um tipo de estado do Service Worker (ADR-024 D4; ADR-025 D2).
// Uma porta que cai, ou que lança no envio, sai da lista sem derrubar as outras.
import type { WorkerToPanel } from "./protocol";
import type { PanelPort } from "./worker-port";

export interface PanelHub {
  add(port: PanelPort): void;
  has(port: PanelPort): boolean;
  /** `true` se a porta recebeu a mensagem; a que lança sai da lista. */
  send(port: PanelPort, message: WorkerToPanel): boolean;
  /** O `onDelivered` é chamado para cada porta que recebeu (F1-EXT-10: o relatório entregue a cada porta, ADR-025 §6.7 D29). */
  broadcast(message: WorkerToPanel, onDelivered?: (port: PanelPort) => void): void;
}

export function createPanelHub(): PanelHub {
  const ports = new Set<PanelPort>();
  const send = (port: PanelPort, message: WorkerToPanel): boolean => {
    try {
      port.postMessage(message);
      return true;
    } catch {
      // Porta desconectada entre o evento e o envio.
      ports.delete(port);
      return false;
    }
  };
  return {
    add(port) {
      ports.add(port);
      port.onDisconnect.addListener(() => ports.delete(port));
    },
    has: (port) => ports.has(port),
    send,
    broadcast(message, onDelivered) {
      for (const port of ports) if (send(port, message)) onDelivered?.(port);
    },
  };
}
