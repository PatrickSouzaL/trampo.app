// F1-EXT-11 (ADR-025 §6.8 D34; a condição 3 do 05b-3 emendada na sessão 55): na queda `porta_fechada`, e só nela, o painel
// religa sozinho até 3 vezes seguidas, esperando 3 s, 10 s e 30 s. O contador zera no fim de um handshake completo (a
// `sessao`) e no clique em "Reconectar"; a `resposta_invalida` segue definitiva. Lógica pura: o App só arma o `setTimeout`
// do `autoReconnectDelay`.
import { containsUrlLike } from "@trampo/contracts/primitives";
import { describe, expect, test } from "vitest";

import type { SessaoView, WorkerToPanel } from "../src/messaging/protocol";
import {
  INITIAL_PANEL_STATE,
  RELIGAR_ESPERAS_MS,
  autoReconnectDelay,
  canReconnect,
  parseWorkerMessage,
  reducePanel,
  type PanelAction,
  type PanelState,
} from "../src/panel/panel-state";
import { SESSION_ACTION_LABELS, describeConnection } from "../src/panel/texts";
import { REPORT, result } from "./fixtures/stream";

const msg = (raw: WorkerToPanel): PanelAction => {
  const message = parseWorkerMessage(raw);
  if (message === null) throw new Error(`fixture fora do contrato: ${JSON.stringify(raw)}`);
  return { type: "mensagem", message };
};
const run = (start: PanelState, ...actions: PanelAction[]): PanelState => actions.reduce(reducePanel, start);

const DENTRO: SessaoView = { autenticado: true, erro: null };
const READY = msg({ kind: "ready", protocolVersion: 1, envio: true });
const OCIOSO = msg({ kind: "captura", captura: { estado: "ocioso" } });
const CONSENTIU = msg({ kind: "consentimento", dado: true });
const SESSAO = msg({ kind: "sessao", sessao: DENTRO });
const HANDSHAKE = [READY, OCIOSO, CONSENTIU, SESSAO];
const CAIU: PanelAction = { type: "desconectou" };
const RECUSADA: PanelAction = { type: "recusada" };
const RELIGAR: PanelAction = { type: "religar" };
const RECONECTAR: PanelAction = { type: "reconectar" };

const pronto = run(INITIAL_PANEL_STATE, ...HANDSHAKE);

describe("religação automática limitada (ADR-025 §6.8 D34)", () => {
  test("as esperas crescem (3 s, 10 s, 30 s) e o teto é 3", () => {
    expect(RELIGAR_ESPERAS_MS).toStrictEqual([3_000, 10_000, 30_000]);
    expect(INITIAL_PANEL_STATE.religacoes).toBe(0);
  });

  test("só a queda da porta tem espera; a resposta inválida, a conexão pronta e a inicial não", () => {
    expect(autoReconnectDelay(reducePanel(pronto, CAIU))).toBe(3_000);
    expect(autoReconnectDelay(reducePanel(pronto, RECUSADA))).toBeNull();
    expect(autoReconnectDelay(pronto)).toBeNull();
    expect(autoReconnectDelay(INITIAL_PANEL_STATE)).toBeNull();
  });

  test("a religação aceita recomeça do estado inicial, com a geração seguinte e o contador somado", () => {
    const caido = run(pronto, msg(result(REPORT) as WorkerToPanel), CAIU);
    expect(run(caido, RELIGAR)).toStrictEqual({ ...INITIAL_PANEL_STATE, geracao: pronto.geracao + 1, religacoes: 1 });
  });

  test("três religações seguidas sem handshake completo, e a quarta é ignorada (o teto)", () => {
    let s = reducePanel(pronto, CAIU);
    const esperas: Array<number | null> = [];
    for (let i = 0; i < 3; i += 1) {
      esperas.push(autoReconnectDelay(s));
      // A porta nova cai antes do handshake terminar (o `ready` chegou, a `sessao` não).
      s = run(s, RELIGAR, READY, CAIU);
    }
    expect(esperas).toStrictEqual([3_000, 10_000, 30_000]);
    expect(s).toMatchObject({ conexao: "desconectado", queda: "porta_fechada", religacoes: 3, geracao: 3 });
    expect(autoReconnectDelay(s)).toBeNull();
    expect(reducePanel(s, RELIGAR)).toBe(s);
    // O Reconectar segue oferecido depois do teto: é o gesto do usuário, e ele zera o contador.
    expect(canReconnect(s)).toBe(true);
    expect(reducePanel(s, RECONECTAR)).toStrictEqual({ ...INITIAL_PANEL_STATE, geracao: 4 });
  });

  test("o contador só zera no fim do handshake (a sessao): o ready, a captura e o consentimento não bastam", () => {
    const religado = run(pronto, CAIU, RELIGAR);
    expect(run(religado, READY, OCIOSO, CONSENTIU).religacoes).toBe(1);
    expect(run(religado, ...HANDSHAKE).religacoes).toBe(0);
    // Depois de um handshake completo, a queda seguinte volta à 1ª espera.
    expect(autoReconnectDelay(run(religado, ...HANDSHAKE, CAIU))).toBe(3_000);
  });

  test("a resposta inválida é definitiva: a religação nunca é aceita, com qualquer contador", () => {
    for (const religacoes of [0, 1, 2, 3]) {
      const s = reducePanel({ ...pronto, religacoes }, RECUSADA);
      expect(reducePanel(s, RELIGAR)).toBe(s);
    }
  });

  test("fora da queda, a religação não muda nada (nem com a conexão pronta, nem conectando)", () => {
    for (const s of [INITIAL_PANEL_STATE, pronto, run(pronto, CAIU, RELIGAR)]) expect(reducePanel(s, RELIGAR)).toBe(s);
  });

  test("o texto da conexão diz que a religação está em curso, e volta a pedir o clique depois do teto", () => {
    const espera = describeConnection({ conexao: "desconectado", queda: "porta_fechada", religacoes: 0 });
    expect(espera).toBe(`A conexão com o Trampo caiu. Reconectando sozinho em instantes; se preferir, clique em ${SESSION_ACTION_LABELS.reconectar}.`);
    expect(describeConnection({ conexao: "desconectado", queda: "porta_fechada", religacoes: 2 })).toBe(espera);
    expect(describeConnection({ conexao: "desconectado", queda: "porta_fechada", religacoes: 3 })).toBe(
      `A conexão com o Trampo caiu. Clique em ${SESSION_ACTION_LABELS.reconectar} para continuar.`,
    );
    expect(containsUrlLike(espera)).toBe(false);
    expect(espera).not.toMatch(/[<>]/);
  });
});
