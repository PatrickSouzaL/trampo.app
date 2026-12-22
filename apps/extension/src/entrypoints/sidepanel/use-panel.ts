// A ligação das duas páginas (o painel lateral e o popup, ADR-025 §6.10) com a porta do Service Worker: a porta, o relógio,
// a espera da religação e os cliques. O estado é o redutor puro de src/panel (ADR-025 D3). Tudo o que chega é revalidado
// com Zod antes de mudar o estado (ADR-001 §5.0, item 6); mensagem fora do contrato derruba a porta e nada dela é renderizado.
import { useEffect, useReducer, useRef } from "react";
import { browser } from "wxt/browser";

import {
  PANEL_PORT_NAME,
  PROTOCOL_VERSION,
  type AnalysisMode,
  type AuthProvider,
  type FeedbackAgreement,
  type FeedbackReason,
  type PanelToWorker,
} from "../../messaging/protocol";
import {
  ENTRANDO_TIQUE_MS,
  INITIAL_PANEL_STATE,
  autoReconnectDelay,
  feedbackView,
  panelView,
  parseWorkerMessage,
  pendingAnalysis,
  reducePanel,
  silentReconnect,
  type PanelState,
} from "../../panel/panel-state";

type Port = ReturnType<typeof browser.runtime.connect>;
/** `true` quando a mensagem saiu por uma porta viva. */
export type Post = (message: PanelToWorker) => boolean;

export interface Panel {
  /** A conexão real, para o `data-connection`. */
  readonly state: PanelState;
  /** A tela: na religação silenciosa, a de antes da queda (D36). */
  readonly view: PanelState;
  readonly post: Post;
  readonly reconectar: () => void;
  readonly entrar: (provedor: AuthProvider) => void;
  readonly sair: () => void;
  readonly analisar: (mode: AnalysisMode) => void;
  readonly avaliar: (agreement: FeedbackAgreement, reason: FeedbackReason) => void;
}

export function usePanel(): Panel {
  const [state, dispatch] = useReducer(reducePanel, INITIAL_PANEL_STATE);
  const portRef = useRef<Port | null>(null);

  // Uma porta por geração: a primeira na abertura do painel, e uma nova a cada "Reconectar" aceito pelo redutor
  // (05b-3). Quando a porta cai ou é derrubada, ela deixa de valer: o que ainda chegar por ela é ignorado.
  useEffect(() => {
    let ativa = true;
    const port = browser.runtime.connect({ name: PANEL_PORT_NAME });
    portRef.current = port;
    const encerrar = (): void => {
      ativa = false;
      portRef.current = null;
    };
    port.onMessage.addListener((raw: unknown) => {
      if (!ativa) return;
      const message = parseWorkerMessage(raw);
      if (message === null) {
        // Fora do contrato: não é renderizada e a porta cai (fail closed).
        encerrar();
        port.disconnect();
        dispatch({ type: "recusada" });
        return;
      }
      dispatch({ type: "mensagem", message });
    });
    port.onDisconnect.addListener(() => {
      if (!ativa) return;
      encerrar();
      dispatch({ type: "desconectou" });
    });
    const hello: PanelToWorker = { kind: "hello", protocolVersion: PROTOCOL_VERSION };
    port.postMessage(hello);
    return () => {
      if (!ativa) return;
      encerrar();
      port.disconnect();
    };
  }, [state.geracao]);

  // O relógio do "entrando" (ADR-004 D12) e do "enviando" (ADR-025 §6.4 D20): um intervalo só, armado enquanto um dos
  // dois estiver ligado. O tique não sai do painel.
  const relogio = state.entrandoDesde !== null || state.enviandoDesde !== null || state.avaliacao.estado === "enviando";
  useEffect(() => {
    if (!relogio) return;
    const timer = setInterval(() => dispatch({ type: "tique", agora: Date.now() }), ENTRANDO_TIQUE_MS);
    return () => clearInterval(timer);
  }, [relogio]);

  // A religação automática (ADR-025 §6.8 D34): só a espera que o redutor oferece, na queda da porta e antes do teto; o
  // redutor confere de novo. A geração nova (a religação ou o "Reconectar") desarma a espera pendente.
  const espera = autoReconnectDelay(state);
  useEffect(() => {
    if (espera === null) return;
    const timer = setTimeout(() => dispatch({ type: "religar" }), espera);
    return () => clearTimeout(timer);
  }, [espera, state.geracao]);

  // O "Analisar" guardado na religação silenciosa sai pela porta nova depois do handshake completo (ADR-025 §6.9 D37),
  // pelo mesmo critério com que o redutor aceita a confirmação.
  const pedido = pendingAnalysis(state);
  useEffect(() => {
    if (pedido === null) return;
    portRef.current?.postMessage({ kind: "analisar", mode: pedido });
    dispatch({ type: "pendente_enviado" });
  }, [pedido]);

  // Um clique com a porta caída religa já (a mesma `religar`, aceita pelo critério do redutor) e não sai: o usuário
  // repete na porta nova (D36). O "Analisar" é o único guardado (D37).
  const post: Post = (message) => {
    const port = portRef.current;
    if (port === null) {
      dispatch({ type: "religar" });
      return false;
    }
    port.postMessage(message);
    return true;
  };
  // Os botões da sessão só existem quando o sessionActions os oferece; o redutor confere de novo.
  const entrar = (provedor: AuthProvider): void => {
    dispatch({ type: "entrar", agora: Date.now() });
    post({ kind: "entrar", provedor });
  };
  const sair = (): void => {
    dispatch({ type: "sair" });
    post({ kind: "sair" });
  };
  // O painel manda só o modo (ADR-025 §6 D12): o texto, o pedido e o token são do Service Worker.
  const analisar = (mode: AnalysisMode): void => {
    dispatch({ type: "analisar", mode, agora: Date.now() });
    // Na religação silenciosa, o redutor guarda o pedido, e o efeito acima o manda depois do handshake (D37).
    if (!silentReconnect(state)) post({ kind: "analisar", mode });
  };
  // A avaliação (ADR-025 §6.7 D32): o id vai do relatório na tela, nunca de um campo. Os botões só existem com a oferta
  // do feedbackView (o mesmo critério do redutor), e o clique aceito os tira da tela: o segundo clique não acha botão.
  const avaliar = (agreement: FeedbackAgreement, reason: FeedbackReason): void => {
    const avaliacao = feedbackView(state);
    if (avaliacao === null) return;
    dispatch({ type: "avaliar", agreement, reason, agora: Date.now() });
    post({ kind: "avaliar", analysisId: avaliacao.analysisId, agreement, reason });
  };
  return { state, view: panelView(state), post, reconectar: () => dispatch({ type: "reconectar" }), entrar, sair, analisar, avaliar };
}
