// F1-EXT-10 (ADR-025 §6.7 D32 e D33): a avaliação "concordo/discordo" na lógica pura do painel. O `feedbackView` decide
// o que a tela mostra e o redutor só aceita o clique que ela oferece; o motivo só com "discordo"; uma avaliação por vez;
// a resposta só vale para o relatório na tela; o teto de 40 s; tudo zera quando a análise da tela muda.
import { containsUrlLike } from "@trampo/contracts/primitives";
import { AnalysisFeedbackRequestSchema } from "@trampo/contracts/api";
import { describe, expect, test } from "vitest";

import { API_CLIENT_POLICY } from "../src/api/api-client";
import { FEEDBACK_RESULTS, type CaptureView, type FeedbackResult, type SessaoView, type WorkerToPanel } from "../src/messaging/protocol";
import {
  AVALIANDO_TETO_MS,
  ENTRANDO_TIQUE_MS,
  INITIAL_PANEL_STATE,
  acceptsFeedback,
  feedbackView,
  parseWorkerMessage,
  reducePanel,
  type PanelAction,
  type PanelState,
} from "../src/panel/panel-state";
import { FEEDBACK_REASON_LABELS, FEEDBACK_RESULT_TEXTS, FEEDBACK_TEXTS } from "../src/panel/texts";
import { REPORT, apiError, result, stage } from "./fixtures/stream";

const OUTRO = "3d8f0a6e-2b4c-4e7a-9c1d-5f6a7b8c9d0e";
const SERVIDOR = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

const msg = (raw: unknown): PanelAction => {
  const message = parseWorkerMessage(raw);
  if (message === null) throw new Error(`fixture fora do contrato: ${JSON.stringify(raw)}`);
  return { type: "mensagem", message };
};
const run = (start: PanelState, ...actions: PanelAction[]): PanelState => actions.reduce(reducePanel, start);
const ready = (envio: boolean) => msg({ kind: "ready", protocolVersion: 1, envio } satisfies WorkerToPanel);
const captura = (c: CaptureView) => msg({ kind: "captura", captura: c } satisfies WorkerToPanel);
const consentimento = (dado: boolean) => msg({ kind: "consentimento", dado } satisfies WorkerToPanel);
const sessao = (view: SessaoView) => msg({ kind: "sessao", sessao: view } satisfies WorkerToPanel);
const avaliacao = (resultado: FeedbackResult, requestId: string | null = null, analysisId = REPORT.analysisId) =>
  msg({ kind: "avaliacao", analysisId, resultado, requestId } satisfies WorkerToPanel);
const concordo = (agora = 2_000): PanelAction => ({ type: "avaliar", agreement: "concordo", reason: null, agora });
const discordo = (reason: "nota_alta_demais" | null = "nota_alta_demais", agora = 2_000): PanelAction => ({ type: "avaliar", agreement: "discordo", reason, agora });
const tique = (agora: number): PanelAction => ({ type: "tique", agora });

const PRONTO: CaptureView = { estado: "pronto", origem: "pagina", caracteres: 900, truncado: false };
const DENTRO: SessaoView = { autenticado: true, erro: null };
const FORA: SessaoView = { autenticado: false, erro: null };

const semRelatorio = run(INITIAL_PANEL_STATE, ready(true), captura(PRONTO), consentimento(true), sessao(DENTRO));
const comRelatorio = run(semRelatorio, { type: "analisar", mode: "auto", agora: 1_000 }, msg(stage("recebido", 0)), msg(result(REPORT)));
const avaliando = reducePanel(comRelatorio, concordo(2_000));

describe("feedbackView (D32): o que a avaliação mostra", () => {
  test("começa livre, e sem relatório na tela não mostra nada", () => {
    expect(INITIAL_PANEL_STATE.avaliacao).toStrictEqual({ estado: "livre" });
    expect(feedbackView(INITIAL_PANEL_STATE)).toBeNull();
    expect(feedbackView(semRelatorio)).toBeNull();
    expect(feedbackView(run(semRelatorio, { type: "analisar", mode: "auto", agora: 1 }, msg(stage("recebido", 0))))).toBeNull();
    expect(feedbackView(run(semRelatorio, msg(apiError("ERRO_INTERNO"))))).toBeNull();
  });

  test("com o relatório, a API e a sessão: oferece os botões, com o id do relatório da tela", () => {
    expect(feedbackView(comRelatorio)).toStrictEqual({ analysisId: REPORT.analysisId, enviando: false, resposta: null, oferta: true });
  });

  test("sem API ou sem sessão, não oferece (o relatório fica); o consentimento de envio não é portão", () => {
    expect(feedbackView(reducePanel(comRelatorio, sessao(FORA)))?.oferta).toBe(false);
    expect(feedbackView(reducePanel(comRelatorio, ready(false)))?.oferta).toBe(false);
    const semConsentimento = reducePanel(comRelatorio, consentimento(false));
    expect(semConsentimento.analise.estado).toBe("concluida");
    expect(feedbackView(semConsentimento)?.oferta).toBe(true);
  });

  test("a sessão com erro transitório da renovação continua autenticada e oferece", () => {
    expect(feedbackView(reducePanel(comRelatorio, sessao({ autenticado: true, erro: "SERVICO_INDISPONIVEL" })))?.oferta).toBe(true);
  });

  test("sem conexão pronta, nada", () => {
    expect(feedbackView(reducePanel(comRelatorio, { type: "desconectou" }))).toBeNull();
  });
});

describe("o clique (D32, condições 1 e 6)", () => {
  test("concordo aceito: o enviando com a hora do relógio injetado, sem mexer no resto", () => {
    expect(avaliando).toStrictEqual({ ...comRelatorio, avaliacao: { estado: "enviando", desde: 2_000 } });
    expect(feedbackView(avaliando)).toStrictEqual({ analysisId: REPORT.analysisId, enviando: true, resposta: null, oferta: false });
  });

  test("discordo com e sem motivo é aceito", () => {
    expect(reducePanel(comRelatorio, discordo("nota_alta_demais")).avaliacao).toStrictEqual({ estado: "enviando", desde: 2_000 });
    expect(reducePanel(comRelatorio, discordo(null)).avaliacao).toStrictEqual({ estado: "enviando", desde: 2_000 });
  });

  test("concordo com motivo é ignorado (o motivo só vale com discordo)", () => {
    const action: PanelAction = { type: "avaliar", agreement: "concordo", reason: "outro", agora: 2_000 };
    expect(reducePanel(comRelatorio, action)).toBe(comRelatorio);
    expect(acceptsFeedback(comRelatorio, "concordo", "outro")).toBe(false);
  });

  test("o acceptsFeedback é o mesmo critério do redutor", () => {
    expect(acceptsFeedback(comRelatorio, "concordo", null)).toBe(true);
    expect(acceptsFeedback(comRelatorio, "discordo", "veredito_errado")).toBe(true);
    for (const state of [INITIAL_PANEL_STATE, semRelatorio, avaliando, reducePanel(comRelatorio, sessao(FORA)), reducePanel(comRelatorio, ready(false))]) {
      expect(acceptsFeedback(state, "concordo", null)).toBe(false);
      expect(reducePanel(state, concordo())).toBe(state);
    }
  });

  test("o 2º clique com a avaliação em curso é ignorado e não reinicia o teto", () => {
    expect(reducePanel(avaliando, concordo(9_000))).toBe(avaliando);
    expect(reducePanel(avaliando, discordo(null, 9_000))).toBe(avaliando);
  });
});

describe("a resposta do SW (D32)", () => {
  test.each(FEEDBACK_RESULTS.map((r) => [r] as const))("%s com o id do relatório na tela encerra o envio e fica na tela", (resultado) => {
    const respondido = reducePanel(avaliando, avaliacao(resultado, SERVIDOR));
    expect(respondido).toStrictEqual({ ...comRelatorio, avaliacao: { estado: "resposta", resultado, requestId: SERVIDOR } });
    expect(feedbackView(respondido)?.resposta).toStrictEqual({ resultado, requestId: SERVIDOR });
  });

  test("registrada e nao_guardada são finais; nao_confirmada, sem_sessao e falha deixam tentar de novo", () => {
    for (const resultado of ["registrada", "nao_guardada"] as const) {
      const final = reducePanel(avaliando, avaliacao(resultado));
      expect(feedbackView(final)?.oferta, resultado).toBe(false);
      expect(reducePanel(final, concordo(3_000)), resultado).toBe(final);
    }
    for (const resultado of ["nao_confirmada", "sem_sessao", "falha"] as const) {
      const denovo = reducePanel(avaliando, avaliacao(resultado));
      expect(feedbackView(denovo)?.oferta, resultado).toBe(true);
      expect(reducePanel(denovo, discordo(null, 3_000)).avaliacao, resultado).toStrictEqual({ estado: "enviando", desde: 3_000 });
    }
  });

  test("a resposta de outro relatório, ou sem envio em curso, é ignorada (não derruba a porta)", () => {
    expect(reducePanel(avaliando, avaliacao("registrada", null, OUTRO))).toBe(avaliando);
    expect(reducePanel(comRelatorio, avaliacao("registrada"))).toBe(comRelatorio);
    expect(reducePanel(semRelatorio, avaliacao("registrada"))).toBe(semRelatorio);
    const respondido = reducePanel(avaliando, avaliacao("falha"));
    expect(reducePanel(respondido, avaliacao("registrada"))).toBe(respondido);
  });
});

describe("zera quando a análise da tela muda (D32)", () => {
  const respondido = reducePanel(avaliando, avaliacao("registrada", SERVIDOR));
  test.each<[string, PanelAction[]]>([
    ["outro relatório", [msg(result({ ...REPORT, analysisId: OUTRO }))]],
    ["um stage (análise nova)", [msg(stage("recebido", 0))]],
    ["um erro", [msg(apiError("ERRO_INTERNO"))]],
    ["uma captura nova", [captura(PRONTO)]],
    ["o clique em Reanalisar", [{ type: "analisar", mode: "aprofundada", agora: 5_000 }]],
    ["a resposta inválida que derruba a porta", [{ type: "recusada" }]],
  ])("%s: a avaliação volta a livre", (_caso, actions) => {
    for (const start of [avaliando, respondido]) expect(run(start, ...actions).avaliacao).toStrictEqual({ estado: "livre" });
  });

  test("o Reconectar volta ao estado inicial", () => {
    expect(run(respondido, { type: "desconectou" }, { type: "reconectar" }).avaliacao).toStrictEqual({ estado: "livre" });
  });

  test("o mesmo relatório de novo ainda é outra análise: zera", () => {
    expect(reducePanel(respondido, msg(result(REPORT))).avaliacao).toStrictEqual({ estado: "livre" });
  });

  test("a retirada do consentimento e a sessão que sai não mexem na avaliação (o relatório fica)", () => {
    expect(reducePanel(respondido, consentimento(false)).avaliacao).toStrictEqual(respondido.avaliacao);
    expect(reducePanel(avaliando, sessao(FORA)).avaliacao).toStrictEqual(avaliando.avaliacao);
  });
});

describe("teto da avaliação (D32)", () => {
  test("o teto é 3 × o prazo do api-client (envio, renovação e reenvio) + 10 s, e o tique cabe na folga", () => {
    expect(AVALIANDO_TETO_MS).toBe(40_000);
    expect(AVALIANDO_TETO_MS).toBe(3 * API_CLIENT_POLICY.timeoutMs + 10_000);
    expect(ENTRANDO_TIQUE_MS).toBeLessThan(AVALIANDO_TETO_MS - 3 * API_CLIENT_POLICY.timeoutMs);
  });

  test("o tique desliga no teto, e não antes: nao_confirmada local, sem requestId", () => {
    expect(reducePanel(avaliando, tique(2_000))).toBe(avaliando);
    expect(reducePanel(avaliando, tique(2_000 + AVALIANDO_TETO_MS - 1))).toBe(avaliando);
    const vencido = reducePanel(avaliando, tique(2_000 + AVALIANDO_TETO_MS));
    expect(vencido).toStrictEqual({ ...comRelatorio, avaliacao: { estado: "resposta", resultado: "nao_confirmada", requestId: null } });
    expect(feedbackView(vencido)?.oferta).toBe(true);
  });

  test("relógio que volta desliga", () => {
    expect(reducePanel(avaliando, tique(1_999)).avaliacao).toStrictEqual({ estado: "resposta", resultado: "nao_confirmada", requestId: null });
  });

  test("a resposta que chega depois do teto é ignorada (o envio já não está em curso)", () => {
    const vencido = reducePanel(avaliando, tique(2_000 + AVALIANDO_TETO_MS));
    expect(reducePanel(vencido, avaliacao("registrada"))).toBe(vencido);
  });

  test("o tique sem avaliação em curso não mexe nela", () => {
    expect(reducePanel(comRelatorio, tique(999_999))).toBe(comRelatorio);
  });
});

describe("textos da avaliação (D33, condição 7)", () => {
  test("um rótulo por motivo do contrato, e um texto por resultado", () => {
    const motivos = AnalysisFeedbackRequestSchema.shape.reason.unwrap().options;
    expect(Object.keys(FEEDBACK_REASON_LABELS).sort()).toEqual([...motivos].sort());
    expect(Object.keys(FEEDBACK_RESULT_TEXTS).sort()).toEqual([...FEEDBACK_RESULTS].sort());
  });

  test("os textos combinados", () => {
    expect(FEEDBACK_TEXTS.pergunta).toBe("Você concorda com esta nota?");
    expect(FEEDBACK_TEXTS.concordo).toBe("Concordo com a nota");
    expect(FEEDBACK_TEXTS.discordo).toBe("Discordo da nota");
    expect(FEEDBACK_RESULT_TEXTS.registrada.titulo).toBe("Avaliação registrada. Obrigado!");
    // O 404 do histórico desligado: o convite para ligar a opção no portal, em texto (D33).
    expect(FEEDBACK_RESULT_TEXTS.nao_guardada.titulo).toBe("Esta análise não foi guardada, então não dá para avaliá-la.");
    expect(FEEDBACK_RESULT_TEXTS.nao_guardada.acao).toContain("Guardar o meu histórico por 90 dias");
    expect(FEEDBACK_RESULT_TEXTS.nao_confirmada.titulo).toBe("A avaliação não foi confirmada. Tente de novo.");
    expect(FEEDBACK_RESULT_TEXTS.nao_guardada.titulo).not.toBe(FEEDBACK_RESULT_TEXTS.nao_confirmada.titulo);
  });

  test("nenhum texto parece link nem tem < ou >", () => {
    const all = [
      ...Object.values(FEEDBACK_TEXTS),
      ...Object.values(FEEDBACK_REASON_LABELS),
      ...Object.values(FEEDBACK_RESULT_TEXTS).flatMap((t) => [t.titulo, ...(t.acao === null ? [] : [t.acao])]),
    ];
    for (const text of all) {
      expect(containsUrlLike(text), text).toBe(false);
      expect(text, text).not.toMatch(/[<>]/);
      expect(text, text).not.toMatch(/https?:|www\.|\.app\b|\.com\b|@/i);
    }
  });
});
