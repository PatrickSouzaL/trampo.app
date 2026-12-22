// Side Panel. Só texto via React (zero innerHTML, AGENTS §1.3). O painel nunca recebe o texto da vaga (ADR-024 D4). A porta,
// o relógio e os cliques são do `usePanel`, o mesmo do popup (ADR-025 §6.10); aqui só o layout. A tela é a `panelView`
// (ADR-025 §6.9 D36): na religação silenciosa, a de antes da queda, sem aviso.
import { useState, type FormEvent } from "react";

import { CONSENT_VERSION, PASTE_MAX_UTF16, type AnalysisMode, type FeedbackAgreement, type FeedbackReason } from "../../messaging/protocol";
import { analysisControl, canReconnect, feedbackView, knownScore, type PanelState } from "../../panel/panel-state";
import { ANALYZE_AGAIN_LABEL, ANALYZE_LABELS, SESSION_ACTION_LABELS, describeCapture, describeConnection, describeKnownScore } from "../../panel/texts";
import { AnalyzeButton, CompactReport, Consent, ErrorNotice, Feedback, Progress, Report, Sending } from "./Analysis";
import { Radar } from "./Radar";
import { Session } from "./Session";
import { usePanel, type Post } from "./use-panel";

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
 * função com que o redutor aceita o clique: o botão que a lógica não oferece não existe na tela. `compacta` é a do popup
 * (§6.10): do relatório, só o placar e o resumo; reanalisar e avaliar ficam no painel lateral.
 */
export function AnalysisArea({
  state,
  post,
  onAnalisar,
  onAvaliar,
  compacta = false,
}: {
  state: PanelState;
  post: Post;
  onAnalisar: (mode: AnalysisMode) => void;
  onAvaliar: (agreement: FeedbackAgreement, reason: FeedbackReason) => void;
  compacta?: boolean;
}) {
  const { analise } = state;
  const oferta = analysisControl(state);
  const avaliacao = feedbackView(state);
  const nota = knownScore(state);
  const controle =
    oferta === null ? null : oferta === "aviso" ? (
      <Consent onAccept={() => post({ kind: "consentir", versao: CONSENT_VERSION })} />
    ) : (
      <AnalyzeButton
        label={nota === null ? ANALYZE_LABELS[oferta.mode] : ANALYZE_AGAIN_LABEL}
        aviso={nota === null ? null : describeKnownScore(nota)}
        bloqueio={oferta.bloqueio}
        onClick={() => onAnalisar(oferta.mode)}
      />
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
      if (compacta) return <CompactReport report={analise.report} />;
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
  const { state, view, post, reconectar, entrar, sair, analisar, avaliar } = usePanel();
  // O `data-connection` é a conexão real, sem texto; o resto é a tela (D36).
  const online = view.conexao === "pronto";
  const status = describeCapture(view.captura);
  return (
    <main>
      <h1>Trampo</h1>
      <p data-connection={state.conexao}>{describeConnection(view)}</p>
      {canReconnect(view) && (
        <p>
          <button type="button" onClick={reconectar}>
            {SESSION_ACTION_LABELS.reconectar}
          </button>
        </p>
      )}
      <Session state={view} onEntrar={entrar} onSair={sair} />
      {status !== null && <p data-captura={view.captura.estado}>{status}</p>}
      {online && view.captura.estado === "falhou" && <PasteForm post={post} />}
      {online && <AnalysisArea state={view} post={post} onAnalisar={analisar} onAvaliar={avaliar} />}
      {online && view.radar !== null && <Radar radar={view.radar} />}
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
