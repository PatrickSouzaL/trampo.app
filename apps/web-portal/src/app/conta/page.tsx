// Área logada (ADR-027 D5): a DAL verifica o access a cada pedido e nunca confia no cookie nem no estado do proxy.
// Mostra que há sessão, o resumo das análises (ADR-040 D2: uma chamada à API; a falha dela não derruba a página) e os cartões de atalho: os critérios (ADR-028), o histórico (ADR-031 §7.10), os dados
// (ADR-029) e a página de confirmação do "Sair de todos os dispositivos" (ADR-027 §9.2: daqui nada posta na rota do
// escopo global); o "Sair" (POST, ADR-027 D7) é o único formulário. Nenhum e-mail ou nome vai à tela.
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { COOKIE_NAMES, readCookie } from "../../server/cookies";
import { SESSION_STATE_HEADER } from "../../server/edge";
import { HISTORY_PAGE_TEXTS, LOGOUT_EVERYWHERE_TEXTS } from "../../server/notices";
import { homeFor } from "../../server/page-state";
import { getPortalAuth, getPortalHistory } from "../../server/runtime";
import { AccountNav } from "./nav";
import { Overview } from "./overview";

const CARDS = Object.freeze([
  { href: "/conta/criterios", link: "Seus critérios", texto: "O que você procura numa vaga e o que é eliminatório. A nota usa só estas regras." },
  { href: "/conta/analises", link: HISTORY_PAGE_TEXTS.linkHistorico, texto: "As análises guardadas por 90 dias, com a nota, o veredito e a sua avaliação." },
  { href: "/conta/dados", link: "Seus dados", texto: "Baixe uma cópia, ligue ou desligue o histórico, ou exclua a sua conta." },
]);

export default async function Conta() {
  const requestHeaders = await headers();
  const session = await getPortalAuth().readSession(readCookie(requestHeaders.get("cookie"), COOKIE_NAMES.sessao));
  if (!session.ok) redirect(homeFor(requestHeaders.get(SESSION_STATE_HEADER)));
  const overview = await getPortalHistory().overview(readCookie(requestHeaders.get("cookie"), COOKIE_NAMES.sessao));
  if (overview.kind === "sem_sessao") redirect(homeFor(requestHeaders.get(SESSION_STATE_HEADER)));

  return (
    <main className="page max-w-5xl">
      <AccountNav active="painel" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="page-title">Sua conta</h1>
          <p data-sessao="ativa" className="lead">
            Você está conectado.
          </p>
        </div>
        <form method="post" action="/auth/sair">
          <button type="submit" className="btn-secondary">
            Sair
          </button>
        </form>
      </div>
      <Overview view={overview} />
      <ul className="grid gap-4 sm:grid-cols-2">
        {CARDS.map((card) => (
          <li key={card.href} className="card flex flex-col gap-3">
            <a href={card.href} className="text-lg font-semibold text-brand hover:underline">
              {card.link}
            </a>
            <p className="hint">{card.texto}</p>
          </li>
        ))}
        <li className="card flex flex-col gap-3 border-danger/30">
          <a href="/conta/sair-de-tudo" className="text-lg font-semibold text-danger hover:underline">
            {LOGOUT_EVERYWHERE_TEXTS.titulo}
          </a>
          <p className="hint">Encerra a sessão aqui, na extensão e em todo outro navegador. Pede confirmação antes.</p>
        </li>
      </ul>
    </main>
  );
}
