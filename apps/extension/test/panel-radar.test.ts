// O radar no redutor e nos textos (ADR-039 D2; ADR-025 D3): os sites ligados, a nota conhecida da vaga na tela e quando ela some.
import { describe, expect, test } from "vitest";

import { CONSENT_VERSION, WorkerToPanelSchema, type WorkerToPanel } from "../src/messaging/protocol";
import { INITIAL_PANEL_STATE, type PanelState, knownScore, reducePanel } from "../src/panel/panel-state";
import { ANALYZE_AGAIN_LABEL, describeIconScore, describeKnownScore, describeRadar, describeRadarToggle } from "../src/panel/texts";
import { RADAR_PLATFORMS } from "../src/radar/platforms";
import { REPORT } from "./fixtures/stream";

const PRONTO: WorkerToPanel = { kind: "captura", captura: { estado: "pronto", origem: "pagina", caracteres: 900, truncado: false } };
const RADAR: WorkerToPanel = { kind: "radar", ligadas: ["gupy"], nota: 82 };
const play = (...messages: WorkerToPanel[]): PanelState => messages.reduce((state, message) => reducePanel(state, { type: "mensagem", message }), INITIAL_PANEL_STATE);
const HANDSHAKE: WorkerToPanel[] = [
  { kind: "ready", protocolVersion: 1, envio: true },
  PRONTO,
  { kind: "consentimento", dado: true },
  { kind: "sessao", sessao: { autenticado: true, erro: null } },
];

describe("a mensagem do radar", () => {
  test("estrita: site fora da lista, nota fora de 0 a 100 e chave a mais (um endereço) são recusados", () => {
    expect(WorkerToPanelSchema.safeParse(RADAR).success).toBe(true);
    for (const bad of [{ ligadas: ["outro"] }, { nota: 101 }, { nota: -1 }, { url: "https://empresa.gupy.io/jobs/1" }, { ligadas: [...RADAR_PLATFORMS, "gupy"] }]) {
      expect(WorkerToPanelSchema.safeParse({ ...RADAR, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  test("a nota conhecida só aparece com o botão da 1ª análise na tela", () => {
    expect(play(...HANDSHAKE).radar).toBeNull();
    expect(knownScore(play(...HANDSHAKE))).toBeNull();
    const known = play(...HANDSHAKE, RADAR);
    expect(known.radar).toEqual({ ligadas: ["gupy"], nota: 82 });
    expect(knownScore(known)).toBe(82);
    expect(knownScore(play(...HANDSHAKE, { ...RADAR, nota: null }))).toBeNull();
    // Com o relatório na tela, o botão é o de reanalisar, e a nota já está à vista.
    expect(knownScore(play(...HANDSHAKE, RADAR, { kind: "relatorio", report: REPORT }))).toBeNull();
    // Sem o aceite, a tela é a do aviso; sem captura, nada.
    expect(knownScore(play(...HANDSHAKE, RADAR, { kind: "consentimento", dado: false }))).toBeNull();
    expect(knownScore(play(...HANDSHAKE.filter((m) => m !== PRONTO), RADAR))).toBeNull();
  });

  test("a captura nova apaga a nota da vaga anterior e mantém os sites ligados", () => {
    const next = play(...HANDSHAKE, RADAR, { kind: "captura", captura: { estado: "lendo" } }, PRONTO);
    expect(next.radar).toEqual({ ligadas: ["gupy"], nota: null });
    expect(knownScore(next)).toBeNull();
  });
});

describe("os textos do radar", () => {
  test("o resumo, os botões, a nota conhecida e o título do ícone", () => {
    expect([0, 1, 3].map(describeRadar)).toEqual([
      "Avisar quando houver vaga aberta (desligado)",
      "Avisar quando houver vaga aberta (1 site ligado)",
      "Avisar quando houver vaga aberta (3 sites ligados)",
    ]);
    expect(RADAR_PLATFORMS.flatMap((p) => [describeRadarToggle(p, false), describeRadarToggle(p, true)])).toEqual([
      "Ligar o LinkedIn",
      "Desligar o LinkedIn",
      "Ligar a Gupy",
      "Desligar a Gupy",
      "Ligar a Sólides",
      "Desligar a Sólides",
    ]);
    expect(describeKnownScore(82)).toContain("nota 82");
    expect(describeKnownScore(82)).toContain(ANALYZE_AGAIN_LABEL);
    expect(describeIconScore(0)).toBe("Trampo: esta vaga já tem nota 0");
  });

  test("o radar não muda o aviso de envio: ele não envia nada", () => {
    expect(CONSENT_VERSION).toBe("aviso-2");
  });
});
