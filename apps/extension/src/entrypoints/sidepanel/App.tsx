// Side Panel. Só texto via React (zero innerHTML, AGENTS §1.3). Tudo o que chega do Service Worker é
// revalidado com Zod antes de mudar o estado (ADR-001 §5.0, item 6); mensagem fora do contrato derruba
// a porta e nada dela é renderizado. O painel nunca recebe o texto da vaga (ADR-024 D4). O estado é
// o redutor puro de src/panel (ADR-025 D3); aqui só a ligação com a porta, o relógio, a espera da religação e o layout.
// A tela é a `panelView` (ADR-025 §6.9 D36): na religação silenciosa, a de antes da queda, sem aviso.
import { useEffect, useReducer, useRef, useState, type FormEvent } from "react";
import { browser } from "wxt/browser";

import {
  CONSENT_VERSION,
  PANEL_PORT_NAME,
  PASTE_MAX_UTF16,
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
  analysisControl,
  autoReconnectDelay,
  canReconnect,
  feedbackView,
  panelView,
  parseWorkerMessage,
  pendingAnalysis,
  reducePanel,
  silentReconnect,
  type PanelState,
} from "../../panel/panel-state";
import { ANALYZE_LABELS, SESSION_ACTION_LABELS, describeCapture, describeConnection } from "../../panel/texts";
import { AnalyzeButton, Consent, ErrorNotice, Feedback, Progress, Report, Sending } from "./Analysis";
import { Session } from "./Session";

type Port = ReturnType<typeof browser.runtime.connect>;
/** `true` quando a mensagem saiu por uma porta viva. */
type Post = (message: PanelToWorker) => boolean;

function PasteForm({ post }: { post: Post }) {
  const [texto, setTexto] = useState("");
  const colar = (event: FormEvent): void => {
    event.preventDefault();
    // Com a porta caída, o texto fica no campo para o usuário mandar de novo (ADR-025 §6.9 D36).
    if (post({ kind: "colar", texto: texto.slice(0, PASTE_MAX_UTF16) })) setTexto("");
  };
  return (
    <form onSubmit={colar}>
      <label htmlFor="texto-da-vaga">Texto da vaga</label>
      <p className="nota" id="texto-da-vaga-dica">
        Cole o texto completo da vaga: título, requisitos, benefícios e salário, se houver.
      </p>
      <textarea id="texto-da-vaga" value={texto} maxLength={PASTE_MAX_UTF16} rows={12} aria-describedby="texto-da-vaga-dica texto-da-vaga-contador" onChange={(e) => setTexto(e.target.value)} />
      {/* O contador é só do tamanho do texto: o painel nunca guarda nem envia nada além do `colar` (ADR-024 D4). */}
      <p className="nota" id="texto-da-vaga-contador" data-contador="">
        {texto.length} de {PASTE_MAX_UTF16} caracteres
      </p>
      <button type="submit" disabled={texto.trim() === ""}>
        Usar este texto
      </button>
    </form>
  );
}

/**
 * A área da análise (ADR-025 §6.4 D19 e D20). O controle (nada, o aviso ou o botão) sai do `analysisControl`, a mesma
 * função com que o redutor aceita o clique: o botão que a lógica não oferece não existe na tela.
 */
function AnalysisArea({
  state,
  post,
  onAnalisar,
  onAvaliar,
}: {
  state: PanelState;
  post: Post;
  onAnalisar: (mode: AnalysisMode) => void;
  onAvaliar: (agreement: FeedbackAgreement, reason: FeedbackReason) => void;
}) {
  const { analise } = state;
  const oferta = analysisControl(state);
  const avaliacao = feedbackView(state);
  const controle =
    oferta === null ? null : oferta === "aviso" ? (
      <Consent onAccept={() => post({ kind: "consentir", versao: CONSENT_VERSION })} />
    ) : (
      <AnalyzeButton label={ANALYZE_LABELS[oferta.mode]} bloqueio={oferta.bloqueio} onClick={() => onAnalisar(oferta.mode)} />
    );
  switch (analise.estado) {
    case "andamento":
      return <Progress analise={analise} />;
    case "erro":
      return (
        <>
          <ErrorNotice error={analise.error} />
          {controle}
        </>
      );
    case "concluida":
      return (
        <>
          <Report report={analise.report} />
          {/* A chave remonta a avaliação a cada relatório: o motivo escolhido não passa para o seguinte. */}
          {avaliacao !== null && <Feedback key={avaliacao.analysisId} view={avaliacao} onRate={onAvaliar} />}
          {controle}
        </>
      );
    case "nenhuma":
      return state.enviandoDesde !== null ? <Sending /> : controle;
  }
}

export function App() {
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
  // A tela: na religação silenciosa, a de antes da queda (D36). O `data-connection` é a conexão real, sem texto.
  const view = panelView(state);
  const online = view.conexao === "pronto";
  const status = describeCapture(view.captura);
  return (
    <main>
      <h1>Trampo</h1>
      <p data-connection={state.conexao}>{describeConnection(view)}</p>
      {canReconnect(view) && (
        <p>
          <button type="button" onClick={() => dispatch({ type: "reconectar" })}>
            {SESSION_ACTION_LABELS.reconectar}
          </button>
        </p>
      )}
      <Session state={view} onEntrar={entrar} onSair={sair} />
      {status !== null && <p data-captura={view.captura.estado}>{status}</p>}
      {online && view.captura.estado === "falhou" && <PasteForm post={post} />}
      {online && <AnalysisArea state={view} post={post} onAnalisar={analisar} onAvaliar={avaliar} />}
      {online && view.consentimento === true && (
        <p className="rodape">
          <button type="button" className="secundario" onClick={() => post({ kind: "revogar" })}>
            Retirar o consentimento de envio
          </button>
        </p>
      )}
    </main>
  );
}
