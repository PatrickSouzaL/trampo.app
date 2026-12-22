// HITL-066 2ª rodada, `painel2` (ADR-025 §6.9 D36 a D38, emenda da sessão 56): a queda da porta não aparece na tela
// enquanto houver religação silenciosa; a religação guarda o que está na tela; o "Analisar" com a porta caída religa já e
// guarda o pedido até o fim do handshake da porta nova; o relatório da porta caída fica na tela, sem os botões da
// avaliação. Lógica pura: o App renderiza a `panelView` e manda o pedido guardado depois da `sessao`.
import { describe, expect, test } from "vitest";

import type { SessaoView, WorkerToPanel } from "../src/messaging/protocol";
import {
  INITIAL_PANEL_STATE,
  SENDING_TIMEOUT_ERROR,
  analysisControl,
  autoReconnectDelay,
  canReconnect,
  feedbackView,
  panelView,
  parseWorkerMessage,
  pendingAnalysis,
  reducePanel,
  silentReconnect,
  type PanelAction,
  type PanelState,
} from "../src/panel/panel-state";
import { describeExpand, describeWarningCount } from "../src/panel/texts";
import { REPORT, result, stage } from "./fixtures/stream";

const msg = (raw: WorkerToPanel): PanelAction => {
  const message = parseWorkerMessage(raw);
  if (message === null) throw new Error(`fixture fora do contrato: ${JSON.stringify(raw)}`);
  return { type: "mensagem", message };
};
const run = (start: PanelState, ...actions: PanelAction[]): PanelState => actions.reduce(reducePanel, start);

const DENTRO: SessaoView = { autenticado: true, erro: null };
const FORA: SessaoView = { autenticado: false, erro: null };
const READY = msg({ kind: "ready", protocolVersion: 1, envio: true });
const SEM_API = msg({ kind: "ready", protocolVersion: 1, envio: false });
const VAGA = { estado: "pronto", origem: "pagina", caracteres: 1800, truncado: false } as const;
const PRONTO = msg({ kind: "captura", captura: VAGA });
const OUTRA = msg({ kind: "captura", captura: { ...VAGA, caracteres: 1801 } });
const CONSENTIU = msg({ kind: "consentimento", dado: true });
const RETIROU = msg({ kind: "consentimento", dado: false });
const SESSAO = msg({ kind: "sessao", sessao: DENTRO });
const SAIU = msg({ kind: "sessao", sessao: FORA });
const HANDSHAKE = [READY, PRONTO, CONSENTIU, SESSAO];
const CAIU: PanelAction = { type: "desconectou" };
const RECUSADA: PanelAction = { type: "recusada" };
const RELIGAR: PanelAction = { type: "religar" };
const ENVIADO: PanelAction = { type: "pendente_enviado" };
const RELATORIO = msg(result(REPORT) as WorkerToPanel);
const analisar = (mode: "auto" | "aprofundada", agora = 1_000): PanelAction => ({ type: "analisar", mode, agora });

const pronto = run(INITIAL_PANEL_STATE, ...HANDSHAKE);
const comRelatorio = run(pronto, RELATORIO);
/** Três quedas seguidas sem handshake completo: o teto do D34. */
const noTeto = (s: PanelState): PanelState => run(s, CAIU, RELIGAR, CAIU, RELIGAR, CAIU, RELIGAR, CAIU);

// ADR-025 §6.10: o relatório que o SW guarda, entregue à porta que abriu depois dele.
describe("o relatorio guardado (§6.10)", () => {
  const GUARDADO = msg({ kind: "relatorio", report: REPORT });
  const andamento = run(pronto, msg(stage("pontuando", 900) as WorkerToPanel));

  test("no painel recém-aberto, vira o resultado na tela, com a avaliação oferecida", () => {
    const aberto = run(pronto, GUARDADO);
    expect(aberto.analise).toStrictEqual({ estado: "concluida", report: REPORT });
    expect(feedbackView(aberto)?.oferta).toBe(true);
    expect(analysisControl(aberto)).toEqual({ mode: "aprofundada", bloqueio: null });
  });

  test("não passa por cima de um pedido, de uma análise em curso nem de uma tela sem a vaga", () => {
    const enviando = run(pronto, analisar("auto"));
    const guardando = run(pronto, CAIU, RELIGAR, analisar("auto"), READY, PRONTO, CONSENTIU, SESSAO);
    expect(pendingAnalysis(guardando)).toBe("auto");
    for (const state of [enviando, guardando, andamento, INITIAL_PANEL_STATE]) expect(run(state, GUARDADO)).toBe(state);
  });

  test("o mesmo relatório depois da religação deixa de ser herdado e guarda a avaliação já dada; outro entra livre", () => {
    const voltou = run(comRelatorio, CAIU, RELIGAR, ...HANDSHAKE);
    expect(feedbackView(voltou)?.oferta).toBe(false);
    expect(feedbackView(run(voltou, GUARDADO))?.oferta).toBe(true);
    const avaliado = run(comRelatorio, { type: "avaliar", agreement: "concordo", reason: null, agora: 1 }, msg({ kind: "avaliacao", analysisId: REPORT.analysisId, resultado: "registrada", requestId: null }));
    const depois = run(avaliado, CAIU, RELIGAR, ...HANDSHAKE, GUARDADO);
    expect(feedbackView(depois)).toMatchObject({ oferta: false, resposta: { resultado: "registrada" } });
    const outro = run(voltou, msg({ kind: "relatorio", report: { ...REPORT, analysisId: "0b1c2a52-3b7e-4c1d-9a55-0d6b3f4e8a99" } }));
    expect(feedbackView(outro)).toMatchObject({ oferta: true, resposta: null });
  });

  test("o erro local da queda dá lugar ao relatório que chegou enquanto a porta estava caída", () => {
    const caiu = run(andamento, CAIU, RELIGAR, ...HANDSHAKE);
    expect(caiu.analise).toStrictEqual({ estado: "erro", error: SENDING_TIMEOUT_ERROR });
    expect(run(caiu, GUARDADO).analise).toStrictEqual({ estado: "concluida", report: REPORT });
  });

  test("fora do contrato, não passa", () => {
    expect(parseWorkerMessage({ kind: "relatorio", report: { ...REPORT, score: 101 } })).toBeNull();
    expect(parseWorkerMessage({ kind: "relatorio", report: REPORT, extra: 1 })).toBeNull();
  });
});

describe("os textos do popup (§6.10)", () => {
  test("o botão diz o que há no painel lateral agora", () => {
    expect(describeExpand(comRelatorio)).toBe("Ver detalhes completos");
    expect(describeExpand(pronto)).toBe("Abrir o painel lateral");
    expect(describeExpand(run(pronto, msg({ kind: "captura", captura: { estado: "falhou", motivo: "erro" } })))).toBe("Colar o texto no painel lateral");
  });

  test("a contagem dos avisos, no singular e no plural", () => {
    expect(describeWarningCount(1)).toBe("Há 1 aviso sobre esta análise nos detalhes.");
    expect(describeWarningCount(3)).toBe("Há 3 avisos sobre esta análise nos detalhes.");
  });
});

describe("silentReconnect e panelView (D36)", () => {
  test("a queda da porta com espera, e a porta nova antes da sessao, são silenciosas; o resto não", () => {
    expect(INITIAL_PANEL_STATE.religando).toBe(false);
    expect(silentReconnect(INITIAL_PANEL_STATE)).toBe(false);
    expect(silentReconnect(pronto)).toBe(false);
    expect(silentReconnect(reducePanel(pronto, CAIU))).toBe(true);
    const religado = run(pronto, CAIU, RELIGAR);
    expect(religado.religando).toBe(true);
    expect(silentReconnect(religado)).toBe(true);
    expect(silentReconnect(run(religado, READY, PRONTO, CONSENTIU))).toBe(true);
    expect(silentReconnect(run(religado, ...HANDSHAKE))).toBe(false);
    expect(silentReconnect(reducePanel(pronto, RECUSADA))).toBe(false);
    expect(silentReconnect(noTeto(pronto))).toBe(false);
  });

  test("na religação silenciosa, a tela é a mesma de antes da queda: conectada, sem queda e com o que já estava", () => {
    const caido = reducePanel(comRelatorio, CAIU);
    expect(panelView(caido)).toStrictEqual({ ...caido, conexao: "pronto", queda: null });
    expect(panelView(caido).captura).toStrictEqual(VAGA);
    expect(panelView(caido).analise).toBe(comRelatorio.analise);
    expect(canReconnect(panelView(caido))).toBe(false);
    const religado = reducePanel(caido, RELIGAR);
    expect(panelView(religado)).toMatchObject({ conexao: "pronto", queda: null, captura: VAGA, sessao: DENTRO, consentimento: true, api: true });
  });

  test("fora da religação silenciosa, a tela é o próprio estado (o mesmo objeto)", () => {
    for (const s of [INITIAL_PANEL_STATE, pronto, reducePanel(pronto, RECUSADA), noTeto(pronto)]) expect(panelView(s)).toBe(s);
    // Depois do teto, a queda volta a ser visível, com o Reconectar.
    expect(canReconnect(panelView(noTeto(pronto)))).toBe(true);
  });
});

describe("a religação silenciosa guarda a tela (D36 e D38)", () => {
  test("a religar aceita muda só a geração, o contador, a conexão e o religando", () => {
    const caido = run(comRelatorio, CAIU);
    expect(reducePanel(caido, RELIGAR)).toStrictEqual({ ...caido, geracao: caido.geracao + 1, religacoes: 1, conexao: "conectando", queda: null, religando: true });
  });

  test("o handshake com a mesma captura deixa o relatório; com outra captura, o relatório sai", () => {
    const religado = run(comRelatorio, CAIU, RELIGAR);
    const mesma = run(religado, ...HANDSHAKE);
    expect(mesma.analise).toBe(comRelatorio.analise);
    expect(mesma).toMatchObject({ conexao: "pronto", religando: false, religacoes: 0 });
    expect(run(religado, READY, OUTRA, CONSENTIU, SESSAO).analise).toStrictEqual({ estado: "nenhuma" });
    // Fora da religação, a captura igual continua zerando a análise (a captura nova é outra vaga, D35).
    expect(run(comRelatorio, PRONTO).analise).toStrictEqual({ estado: "nenhuma" });
  });

  test("a captura igual é o mesmo estado com os mesmos metadados, um por um", () => {
    const comCaptura = (captura: WorkerToPanel & { kind: "captura" }): PanelState => run(INITIAL_PANEL_STATE, READY, msg(captura), CONSENTIU, SESSAO, CAIU, RELIGAR);
    const iguais: Array<WorkerToPanel & { kind: "captura" }> = [
      { kind: "captura", captura: VAGA },
      { kind: "captura", captura: { estado: "falhou", motivo: "sem_acesso" } },
      { kind: "captura", captura: { estado: "lendo" } },
      { kind: "captura", captura: { estado: "ocioso" } },
    ];
    for (const captura of iguais) {
      const s = comCaptura(captura);
      expect(reducePanel(s, msg(captura)), JSON.stringify(captura)).toBe(s);
    }
    const diferentes: Array<[WorkerToPanel & { kind: "captura" }, WorkerToPanel & { kind: "captura" }]> = [
      [{ kind: "captura", captura: VAGA }, { kind: "captura", captura: { ...VAGA, origem: "texto_colado" } }],
      [{ kind: "captura", captura: VAGA }, { kind: "captura", captura: { ...VAGA, truncado: true } }],
      [{ kind: "captura", captura: VAGA }, { kind: "captura", captura: { estado: "lendo" } }],
      [{ kind: "captura", captura: { estado: "falhou", motivo: "sem_acesso" } }, { kind: "captura", captura: { estado: "falhou", motivo: "erro" } }],
      [{ kind: "captura", captura: { estado: "lendo" } }, { kind: "captura", captura: { estado: "ocioso" } }],
    ];
    for (const [antes, depois] of diferentes) {
      expect(reducePanel(comCaptura(antes), msg(depois)).captura, JSON.stringify(depois)).toStrictEqual(depois.captura);
    }
  });

  test("o relatório da porta caída vira herdado: os botões da avaliação somem, a resposta já dada fica", () => {
    expect(INITIAL_PANEL_STATE.herdada).toBe(false);
    expect(feedbackView(comRelatorio)?.oferta).toBe(true);
    const religado = run(comRelatorio, CAIU, RELIGAR, ...HANDSHAKE);
    expect(religado.herdada).toBe(true);
    expect(feedbackView(religado)).toStrictEqual({ analysisId: REPORT.analysisId, enviando: false, resposta: null, oferta: false });
    expect(reducePanel(religado, { type: "avaliar", agreement: "concordo", reason: null, agora: 5 })).toBe(religado);
    // Na tela da queda (a panelView), também sem oferta.
    expect(feedbackView(panelView(reducePanel(comRelatorio, CAIU)))?.oferta).toBe(false);
    const registrada = run(comRelatorio, { type: "avaliar", agreement: "concordo", reason: null, agora: 5 });
    const respondida = run(registrada, msg({ kind: "avaliacao", analysisId: REPORT.analysisId, resultado: "registrada", requestId: null }), CAIU);
    expect(feedbackView(panelView(respondida))?.resposta).toStrictEqual({ resultado: "registrada", requestId: null });
  });

  test("a avaliação em curso na queda vira não confirmada", () => {
    const enviando = run(comRelatorio, { type: "avaliar", agreement: "discordo", reason: "outro", agora: 5 }, CAIU);
    expect(enviando.avaliacao).toStrictEqual({ estado: "resposta", resultado: "nao_confirmada", requestId: null });
  });

  test("um relatório novo nunca é herdado", () => {
    const religado = run(comRelatorio, CAIU, RELIGAR, ...HANDSHAKE);
    const novo = reducePanel(religado, msg(result({ ...REPORT, analysisId: "0b6a1f3e-5c2d-4e8f-9a7b-1c2d3e4f5a6b" }) as WorkerToPanel));
    expect(novo.herdada).toBe(false);
    expect(feedbackView(novo)?.oferta).toBe(true);
  });

  test("a análise em curso na queda vira o erro do catálogo: o terminal dela nunca chega à porta nova", () => {
    const enviando = run(pronto, analisar("auto"), CAIU);
    expect(enviando).toMatchObject({ enviandoDesde: null, pendente: null, analise: { estado: "erro", error: SENDING_TIMEOUT_ERROR } });
    const andamento = run(pronto, analisar("auto"), msg(stage("pontuando", 900) as WorkerToPanel), CAIU);
    expect(andamento.analise).toStrictEqual({ estado: "erro", error: SENDING_TIMEOUT_ERROR });
    // Sem análise em curso, nada muda na análise.
    expect(reducePanel(pronto, CAIU).analise).toStrictEqual({ estado: "nenhuma" });
  });

  test("a resposta inválida na porta nova é definitiva e visível: desliga o religando e tira a análise", () => {
    const s = run(comRelatorio, CAIU, RELIGAR, READY, RECUSADA);
    expect(s).toMatchObject({ conexao: "desconectado", queda: "resposta_invalida", religando: false, pendente: null, analise: { estado: "nenhuma" } });
    expect(panelView(s)).toBe(s);
  });

  test("o Reconectar depois do teto recomeça do estado inicial", () => {
    const teto = noTeto(comRelatorio);
    expect(reducePanel(teto, { type: "reconectar" })).toStrictEqual({ ...INITIAL_PANEL_STATE, geracao: teto.geracao + 1 });
  });
});

describe("o Analisar com a porta caída (D37)", () => {
  test("com a porta caída: guarda o pedido, liga o enviando e religa já (conta para o teto)", () => {
    const caido = reducePanel(pronto, CAIU);
    expect(analysisControl(caido)).toBeNull();
    expect(analysisControl(panelView(caido))).toStrictEqual({ mode: "auto", bloqueio: null });
    const s = reducePanel(caido, analisar("auto", 7));
    expect(s).toStrictEqual({
      ...caido,
      pendente: "auto",
      enviandoDesde: 7,
      geracao: caido.geracao + 1,
      religacoes: 1,
      conexao: "conectando",
      queda: null,
      religando: true,
    });
  });

  test("com a porta nova antes da sessao: guarda o pedido sem religar de novo", () => {
    const religado = run(pronto, CAIU, RELIGAR, READY);
    const s = reducePanel(religado, analisar("auto", 7));
    expect(s).toStrictEqual({ ...religado, pendente: "auto", enviandoDesde: 7 });
  });

  test("só o botão que a tela oferece, no modo dela e sem bloqueio; o segundo clique não guarda outro", () => {
    const caido = reducePanel(pronto, CAIU);
    expect(reducePanel(caido, analisar("aprofundada"))).toBe(caido);
    const comRelatorioCaido = reducePanel(comRelatorio, CAIU);
    expect(reducePanel(comRelatorioCaido, analisar("aprofundada")).pendente).toBe("aprofundada");
    const semSessao = run(INITIAL_PANEL_STATE, READY, PRONTO, CONSENTIU, SAIU, CAIU);
    expect(reducePanel(semSessao, analisar("auto"))).toBe(semSessao);
    const guardado = reducePanel(caido, analisar("auto"));
    expect(reducePanel(guardado, analisar("auto", 9))).toBe(guardado);
    // Depois do teto, a tela não oferece o botão, e o clique não religa.
    const teto = noTeto(pronto);
    expect(reducePanel(teto, analisar("auto"))).toBe(teto);
  });

  test("no fim do handshake com o estado que ainda permite, o pedido fica para o App mandar; a confirmação o apaga", () => {
    const pedido = run(pronto, CAIU, analisar("auto", 7), ...HANDSHAKE);
    expect(pedido).toMatchObject({ pendente: "auto", enviandoDesde: 7, religando: false, conexao: "pronto" });
    expect(silentReconnect(pedido)).toBe(false);
    expect(pendingAnalysis(pedido)).toBe("auto");
    const enviado = reducePanel(pedido, ENVIADO);
    expect(enviado).toStrictEqual({ ...pedido, pendente: null });
    expect(reducePanel(enviado, ENVIADO)).toBe(enviado);
    expect(reducePanel(pronto, ENVIADO)).toBe(pronto);
  });

  test("antes do handshake completo, o App não manda o pedido, e a confirmação é ignorada", () => {
    const caido = run(pronto, CAIU, analisar("auto", 7));
    // A porta nova conectando, com o ready mas sem a sessao, e com a sessao antes do ready (fora de ordem).
    for (const s of [caido, run(caido, READY), run(caido, READY, PRONTO, CONSENTIU), run(caido, SESSAO)]) {
      expect(s.pendente).toBe("auto");
      expect(pendingAnalysis(s)).toBeNull();
      expect(reducePanel(s, ENVIADO)).toBe(s);
    }
    expect(pendingAnalysis(run(caido, SESSAO, READY))).toBe("auto");
    expect(pendingAnalysis(pronto)).toBeNull();
  });

  test("o pedido cai, com o enviando, quando o estado novo não permite mais", () => {
    const caido = run(pronto, CAIU, analisar("auto", 7));
    const casos: Array<[string, PanelAction[]]> = [
      ["sem API", [SEM_API, PRONTO, CONSENTIU, SESSAO]],
      ["sem consentimento", [READY, PRONTO, RETIROU, SESSAO]],
      ["sem sessão", [READY, PRONTO, CONSENTIU, SAIU]],
      ["captura diferente", [READY, OUTRA, CONSENTIU, SESSAO]],
      ["captura lendo", [READY, msg({ kind: "captura", captura: { estado: "lendo" } }), CONSENTIU, SESSAO]],
    ];
    for (const [caso, handshake] of casos) {
      expect(run(caido, ...handshake), caso).toMatchObject({ pendente: null, enviandoDesde: null });
    }
  });

  test("a porta nova que cai de novo mantém o pedido enquanto houver religação silenciosa; no teto, ele cai", () => {
    const pedido = run(pronto, CAIU, analisar("auto", 7), READY, CAIU);
    expect(pedido).toMatchObject({ pendente: "auto", enviandoDesde: 7, conexao: "desconectado" });
    expect(autoReconnectDelay(pedido)).toBe(10_000);
    const teto = run(pedido, RELIGAR, CAIU, RELIGAR, CAIU);
    expect(teto).toMatchObject({ pendente: null, enviandoDesde: null, religacoes: 3 });
    expect(silentReconnect(teto)).toBe(false);
  });

  test("o teto do enviando derruba o pedido", () => {
    const pedido = run(pronto, CAIU, analisar("auto", 7), READY);
    expect(reducePanel(pedido, { type: "tique", agora: 7 + 55_000 })).toMatchObject({ pendente: null, enviandoDesde: null, analise: { estado: "erro" } });
  });
});
