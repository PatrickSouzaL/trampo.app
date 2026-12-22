// O popup do ícone (ADR-001 §5.0.1, emenda da sessão 58; ADR-025 §6.10): a visão compacta da mesma sessão, do mesmo
// consentimento e da mesma análise do painel lateral, pela mesma porta e pelo mesmo redutor. Só texto via React e só botões.
// Nenhum token chega aqui: o Service Worker manda só o que o contrato privado deixa.
import { type RefObject, useEffect, useRef, useState } from "react";
import { browser } from "wxt/browser";

import { canReconnect } from "../../panel/panel-state";
import { POPUP_TEXTS, SESSION_ACTION_LABELS, describeCapture, describeConnection, describeExpand, describeVerdict } from "../../panel/texts";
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

/**
 * O foco vai para a ação principal quando ela aparece, e só se a pessoa não o levou a outro lugar: ele está no corpo da
 * página (o botão clicado saiu da tela) ou onde este efeito o deixou. No aviso de envio, vai para o aviso e não para o "Concordo": quem usa teclado ou leitor de tela lê
 * antes, e um Enter distraído nunca vira consentimento.
 */
function useMainFocus(main: RefObject<HTMLElement | null>, momento: string): void {
  const last = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const root = main.current;
    if (root === null) return;
    const active = root.ownerDocument.activeElement;
    if (root.contains(active) && active !== last.current) return;
    const alvo =
      root.querySelector<HTMLElement>("[data-consentimento]") ??
      (root.querySelector('[data-analise="concluida"]') === null ? root.querySelector<HTMLElement>("section button:enabled, [data-acao] button:enabled") : null) ??
      root.querySelector<HTMLElement>("[data-expandir]");
    last.current = alvo;
    alvo?.focus();
  }, [main, momento]);
}

export function Popup() {
  const main = useRef<HTMLElement>(null);
  const { state, view, post, reconectar, entrar, sair, analisar, avaliar } = usePanel();
  const windowId = useWindowId();
  // O handshake só termina depois da leitura da aba: antes dele, a vaga ainda está sendo lida.
  const pronto = view.conexao === "pronto" && view.sessao !== null;
  const status = describeCapture(view.captura);
  useMainFocus(main, `${pronto} ${view.analise.estado} ${view.sessao?.autenticado} ${view.consentimento} ${windowId}`);
  const expandir = (id: number): void => {
    // Só fecha se o painel abriu; se o navegador recusar, o popup continua na tela.
    browser.sidePanel.open({ windowId: id }).then(
      () => window.close(),
      () => undefined,
    );
  };
  return (
    <main ref={main}>
      <div className="cabecalho">
        <h1>Trampo</h1>
        <p data-connection={state.conexao}>{describeConnection(view)}</p>
      </div>
      <p role="status" className="so-leitor" data-anuncio="">
        {view.analise.estado === "concluida" ? describeVerdict(view.analise.report) : null}
      </p>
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
