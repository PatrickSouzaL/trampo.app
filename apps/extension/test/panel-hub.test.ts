// O hub de portas do painel (ADR-024 D4; ADR-025 D2). F1-EXT-10 (ADR-025 §6.7 D29): o `broadcast` avisa só as portas que
// receberam a mensagem; a que lança no envio sai da lista e não é avisada.
import { describe, expect, test, vi } from "vitest";

import { createPanelHub } from "../src/messaging/panel-hub";
import type { WorkerToPanel } from "../src/messaging/protocol";
import type { PanelPort } from "../src/messaging/worker-port";

const MESSAGE: WorkerToPanel = { kind: "consentimento", dado: true };

function fakePort(throws = false) {
  const onDisconnect: Array<() => void> = [];
  const port = {
    name: "p",
    postMessage: vi.fn(() => {
      if (throws) throw new Error("porta fechada");
    }),
    disconnect: vi.fn(),
    onMessage: { addListener: vi.fn() },
    onDisconnect: { addListener: (l: () => void) => void onDisconnect.push(l) },
  } satisfies PanelPort;
  return { port, drop: () => onDisconnect.forEach((l) => l()) };
}

describe("createPanelHub", () => {
  test("o broadcast avisa cada porta que recebeu, e só ela", () => {
    const hub = createPanelHub();
    const a = fakePort();
    const b = fakePort(true);
    const c = fakePort();
    for (const p of [a, b, c]) hub.add(p.port);
    const delivered: PanelPort[] = [];
    hub.broadcast(MESSAGE, (port) => delivered.push(port));
    expect(delivered).toEqual([a.port, c.port]);
    expect(hub.has(b.port)).toBe(false);
    expect(hub.has(a.port)).toBe(true);
  });

  test("sem o aviso, o broadcast segue como antes", () => {
    const hub = createPanelHub();
    const a = fakePort();
    hub.add(a.port);
    hub.broadcast(MESSAGE);
    expect(a.port.postMessage).toHaveBeenCalledExactlyOnceWith(MESSAGE);
  });

  test("o send diz se a porta recebeu; a que lança sai da lista", () => {
    const hub = createPanelHub();
    const ok = fakePort();
    const broken = fakePort(true);
    hub.add(ok.port);
    hub.add(broken.port);
    expect(hub.send(ok.port, MESSAGE)).toBe(true);
    expect(hub.send(broken.port, MESSAGE)).toBe(false);
    expect(hub.has(broken.port)).toBe(false);
  });

  test("a porta que cai sai da lista e não recebe mais o broadcast", () => {
    const hub = createPanelHub();
    const a = fakePort();
    hub.add(a.port);
    a.drop();
    const delivered: PanelPort[] = [];
    hub.broadcast(MESSAGE, (port) => delivered.push(port));
    expect(delivered).toEqual([]);
    expect(a.port.postMessage).not.toHaveBeenCalled();
  });
});
