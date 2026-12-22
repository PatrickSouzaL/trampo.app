// Página "Seus dados" (ADR-029 D9): Server Component, sem JS próprio. A DAL verifica a sessão (sem renovar: o proxy já
// renovou). O formulário de baixar posta em `POST /conta/dados/exportar` (os dados nunca passam por URL), e a exclusão
// é só um link para a página de confirmação: daqui nada posta na rota que exclui.
// A opção do histórico (ADR-031 §7.2 D6.5): o estado lido da API e um formulário só, que posta em
// `POST /conta/dados/historico` (fora deste segmento, cuidado 37). O desligar avisa ANTES do clique que apaga; a
// opção que não deu para ler não mostra formulário nenhum (nunca aparece como desligada). O segundo aceite, o do cargo, da
// empresa e do link (ADR-037, D-37-3 A), só aparece com o histórico ligado e posta na mesma rota, com outro campo. As ações que apagam
// (desligar o histórico e excluir a conta) ficam em zonas de perigo, em vermelho suave (sessão 53, MVP Polish).
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { COOKIE_NAMES, readCookie } from "../../../server/cookies";
import { SESSION_STATE_HEADER } from "../../../server/edge";
import { ACCOUNT_NOTICES, ACCOUNT_PAGE_TEXTS, HISTORY_PAGE_TEXTS } from "../../../server/notices";
import { homeFor } from "../../../server/page-state";
import { PRIVACY_LINK_TEXT } from "../../../server/privacy";
import { getPortalAccount } from "../../../server/runtime";
import { AccountNav } from "../nav";

export default async function Dados({ searchParams }: PageProps<"/conta/dados">) {
  const requestHeaders = await headers();
  const view = await getPortalAccount().page({
    sessionCookie: readCookie(requestHeaders.get("cookie"), COOKIE_NAMES.sessao),
    aviso: (await searchParams)["aviso"],
  });
  if (view.kind === "sem_sessao") redirect(homeFor(requestHeaders.get(SESSION_STATE_HEADER)));

  return (
    <main className="page max-w-3xl">
      <AccountNav active="dados" />
      <h1 className="page-title">{ACCOUNT_PAGE_TEXTS.titulo}</h1>
      {view.notice === null ? null : (
        <p role="status" data-aviso={view.notice}>
          {ACCOUNT_NOTICES[view.notice]}
        </p>
      )}
      <section className="card flex flex-col gap-3">
        <h2 className="section-title">Baixar uma cópia</h2>
        <p data-dados="exportar">{ACCOUNT_PAGE_TEXTS.exportar}</p>
        <p data-dados="exportar-fora" className="hint">
          {ACCOUNT_PAGE_TEXTS.exportarFora}
        </p>
        <form method="post" action="/conta/dados/exportar">
          <button type="submit" className="btn-primary">
            {ACCOUNT_PAGE_TEXTS.baixar}
          </button>
        </form>
      </section>
      <section className="card flex flex-col gap-3" data-historico={view.history === null ? "nao_lido" : view.history ? "ligado" : "desligado"}>
        <h2 className="section-title">{ACCOUNT_PAGE_TEXTS.historicoTitulo}</h2>
        <p>{ACCOUNT_PAGE_TEXTS.historicoGuarda}</p>
        {view.history === null ? (
          <p data-historico-estado="nao_lido" className="hint">
            {ACCOUNT_PAGE_TEXTS.historicoNaoLido}
          </p>
        ) : view.history ? (
          <>
            <p data-historico-estado="ligado" className="tag self-start bg-ok-soft text-ok">
              {ACCOUNT_PAGE_TEXTS.historicoLigado}
            </p>
            <a href="/conta/analises" className="link self-start">
              {HISTORY_PAGE_TEXTS.linkHistorico}
            </a>
            <div className="flex flex-col gap-3 rounded-xl border border-line p-4" data-identificacao={view.identity === true ? "ligada" : "desligada"}>
              <h3 className="font-semibold">{ACCOUNT_PAGE_TEXTS.identificacaoTitulo}</h3>
              {view.identity === true ? (
                <>
                  <p data-identificacao-estado="ligada" className="tag self-start bg-ok-soft text-ok">
                    {ACCOUNT_PAGE_TEXTS.identificacaoLigada}
                  </p>
                  <p data-identificacao-aviso="desligar" className="text-sm text-danger">
                    {ACCOUNT_PAGE_TEXTS.identificacaoAvisoDesligar}
                  </p>
                  <form method="post" action="/conta/dados/historico">
                    <input type="hidden" name="identificacao" value="desligar" />
                    <button type="submit" className="btn-danger-outline">
                      {ACCOUNT_PAGE_TEXTS.identificacaoDesligar}
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <p data-identificacao-estado="desligada">{ACCOUNT_PAGE_TEXTS.identificacaoConvite}</p>
                  <p className="hint">{ACCOUNT_PAGE_TEXTS.identificacaoGuarda}</p>
                  <form method="post" action="/conta/dados/historico">
                    <input type="hidden" name="identificacao" value="ligar" />
                    <button type="submit" className="btn-primary">
                      {ACCOUNT_PAGE_TEXTS.identificacaoLigar}
                    </button>
                  </form>
                </>
              )}
            </div>
            <div className="danger-zone flex flex-col gap-3">
              <p data-historico-aviso="desligar" className="text-sm text-danger">
                {ACCOUNT_PAGE_TEXTS.historicoAvisoDesligar}
              </p>
              <form method="post" action="/conta/dados/historico">
                <input type="hidden" name="historico" value="desligar" />
                <button type="submit" className="btn-danger-outline">
                  {ACCOUNT_PAGE_TEXTS.historicoDesligar}
                </button>
              </form>
            </div>
          </>
        ) : (
          <>
            <p data-historico-estado="desligado" className="tag self-start bg-gray-100 text-gray-700">
              {ACCOUNT_PAGE_TEXTS.historicoDesligado}
            </p>
            <form method="post" action="/conta/dados/historico">
              <input type="hidden" name="historico" value="ligar" />
              <button type="submit" className="btn-primary">
                {ACCOUNT_PAGE_TEXTS.historicoLigar}
              </button>
            </form>
          </>
        )}
      </section>
      <section className="danger-zone flex flex-col items-start gap-3">
        <h2 className="section-title text-danger">Zona de perigo</h2>
        <p className="text-sm">A exclusão apaga a conta e todos os seus dados. A próxima página explica e pede confirmação.</p>
        <a href="/conta/dados/excluir" className="btn-danger-outline">
          {ACCOUNT_PAGE_TEXTS.excluirLink}
        </a>
      </section>
      <div className="flex flex-wrap gap-4">
        <a href="/privacidade" className="link" data-dados="privacidade">
          {PRIVACY_LINK_TEXT}
        </a>
        <a href="/conta" className="link">
          {ACCOUNT_PAGE_TEXTS.voltarConta}
        </a>
      </div>
    </main>
  );
}
