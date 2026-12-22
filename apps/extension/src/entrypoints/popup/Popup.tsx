// O popup do ícone (ADR-001 §5.0.1, emenda da sessão 58; ADR-025 §6.10): a visão compacta da mesma sessão, do mesmo
// consentimento e da mesma análise do painel lateral, pela mesma porta e pelo mesmo redutor. Só texto via React e só botões.
// Nenhum token chega aqui: o Service Worker manda só o que o contrato privado deixa.
import { useEffect, useState } from "react";
import { browser } from "wxt/browser";

import { canReconnect } from "../../panel/panel-state";
import { POPUP_TEXTS, SESSION_ACTION_LABELS, describeCapture, describeConnection, describeExpand } from "../../panel/texts";
import { AnalysisArea } from "../sidepanel/App";
import { Session } from "../sidepanel/Session";
import { usePanel } from "../sidepanel/use-panel";

/** A janela do popup, lida na abertura: no clique, o `sidePanel.open` tem de ser a primeira chamada (o gesto do usuário). */
function useWindowId(): number | null {
  const [windowId, setWindowId] = useState<number | null>(null);
  useEffect(() => {
    browser.windows.getCurrent().then(
      (current) => setWindowId(current.id ?? null),
      () => undefined,
    );
  }, []);
  return windowId;
}

export function Popup() {
  const { state, view, post, reconectar, entrar, sair, analisar, avaliar } = usePanel();
  const windowId = useWindowId();
  // O handshake só termina depois da leitura da aba: antes dele, a vaga ainda está sendo lida.
  const pronto = view.conexao === "pronto" && view.sessao !== null;
  const status = describeCapture(view.captura);
  const expandir = (id: number): void => {
    // Só fecha se o painel abriu; se o navegador recusar, o popup continua na tela.
    browser.sidePanel.open({ windowId: id }).then(
      () => window.close(),
      () => undefined,
    );
  };
  return (
    <main>
      <div className="cabecalho">
        <h1>Trampo</h1>
        <p data-connection={state.conexao}>{describeConnection(view)}</p>
      </div>
      {canReconnect(view) && (
        <button type="button" onClick={reconectar}>
          {SESSION_ACTION_LABELS.reconectar}
        </button>
      )}
      {view.conexao !== "desconectado" && !pronto && <p data-captura="lendo">{POPUP_TEXTS.lendo}</p>}
      {pronto && (
        <>
          {status !== null && <p data-captura={view.captura.estado}>{status}</p>}
          <AnalysisArea state={view} post={post} onAnalisar={analisar} onAvaliar={avaliar} compacta />
          <Session state={view} onEntrar={entrar} onSair={sair} />
        </>
      )}
      {windowId !== null && (
        <button type="button" className="secundario" data-expandir="" onClick={() => expandir(windowId)}>
          {describeExpand(view)}
        </button>
      )}
    </main>
  );
}
