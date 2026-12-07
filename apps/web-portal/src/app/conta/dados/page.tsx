// Página "Seus dados" (ADR-029 D9): Server Component, sem JS próprio. A DAL verifica a sessão (sem renovar: o proxy já
// renovou). O formulário de baixar posta em `POST /conta/dados/exportar` (os dados nunca passam por URL), e a exclusão
// é só um link para a página de confirmação: daqui nada posta na rota que exclui.
// A opção do histórico (ADR-031 §7.2 D6.5): o estado lido da API e um formulário só, que posta em
// `POST /conta/dados/historico` (fora deste segmento, cuidado 37). O desligar avisa ANTES do clique que apaga; a
// opção que não deu para ler não mostra formulário nenhum (nunca aparece como desligada).
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { COOKIE_NAMES, readCookie } from "../../../server/cookies";
import { SESSION_STATE_HEADER } from "../../../server/edge";
import { ACCOUNT_NOTICES, ACCOUNT_PAGE_TEXTS, HISTORY_PAGE_TEXTS } from "../../../server/notices";
import { homeFor } from "../../../server/page-state";
import { PRIVACY_LINK_TEXT } from "../../../server/privacy";
import { getPortalAccount } from "../../../server/runtime";

export default async function Dados({ searchParams }: PageProps<"/conta/dados">) {
  const requestHeaders = await headers();
  const view = await getPortalAccount().page({
    sessionCookie: readCookie(requestHeaders.get("cookie"), COOKIE_NAMES.sessao),
    aviso: (await searchParams)["aviso"],
  });
  if (view.kind === "sem_sessao") redirect(homeFor(requestHeaders.get(SESSION_STATE_HEADER)));

  return (
    <main className="mx-auto flex max-w-md flex-col gap-6 px-6 py-16">
      <h1 className="text-2xl font-semibold">{ACCOUNT_PAGE_TEXTS.titulo}</h1>
      {view.notice === null ? null : (
        <p role="status" data-aviso={view.notice} className="rounded border px-3 py-2">
          {ACCOUNT_NOTICES[view.notice]}
        </p>
      )}
      <section className="flex flex-col gap-3">
        <p data-dados="exportar">{ACCOUNT_PAGE_TEXTS.exportar}</p>
        <p data-dados="exportar-fora">{ACCOUNT_PAGE_TEXTS.exportarFora}</p>
        <form method="post" action="/conta/dados/exportar">
          <button type="submit" className="rounded border px-4 py-2">
            {ACCOUNT_PAGE_TEXTS.baixar}
          </button>
        </form>
      </section>
      <section className="flex flex-col gap-3" data-historico={view.history === null ? "nao_lido" : view.history ? "ligado" : "desligado"}>
        <h2 className="text-lg font-semibold">{ACCOUNT_PAGE_TEXTS.historicoTitulo}</h2>
        <p>{ACCOUNT_PAGE_TEXTS.historicoGuarda}</p>
        {view.history === null ? (
          <p data-historico-estado="nao_lido">{ACCOUNT_PAGE_TEXTS.historicoNaoLido}</p>
        ) : view.history ? (
          <>
            <p data-historico-estado="ligado">{ACCOUNT_PAGE_TEXTS.historicoLigado}</p>
            <a href="/conta/analises" className="underline">
              {HISTORY_PAGE_TEXTS.linkHistorico}
            </a>
            <p data-historico-aviso="desligar">{ACCOUNT_PAGE_TEXTS.historicoAvisoDesligar}</p>
            <form method="post" action="/conta/dados/historico">
              <input type="hidden" name="historico" value="desligar" />
              <button type="submit" className="rounded border px-4 py-2">
                {ACCOUNT_PAGE_TEXTS.historicoDesligar}
              </button>
            </form>
          </>
        ) : (
          <>
            <p data-historico-estado="desligado">{ACCOUNT_PAGE_TEXTS.historicoDesligado}</p>
            <form method="post" action="/conta/dados/historico">
              <input type="hidden" name="historico" value="ligar" />
              <button type="submit" className="rounded border px-4 py-2">
                {ACCOUNT_PAGE_TEXTS.historicoLigar}
              </button>
            </form>
          </>
        )}
      </section>
      <a href="/conta/dados/excluir" className="underline">
        {ACCOUNT_PAGE_TEXTS.excluirLink}
      </a>
      <a href="/privacidade" className="underline" data-dados="privacidade">
        {PRIVACY_LINK_TEXT}
      </a>
      <a href="/conta" className="underline">
        {ACCOUNT_PAGE_TEXTS.voltarConta}
      </a>
    </main>
  );
}
