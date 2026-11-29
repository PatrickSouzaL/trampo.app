// Página "Seu histórico de análises" (ADR-031 §7.10, F1-PORTAL-06): Server Component, sem JS próprio. A DAL verifica a
// sessão (sem renovar: o proxy já renovou), fecha a query (só `cursor` e `aviso`) e faz uma chamada à API por visita.
// A "Próxima página" é um link com o cursor opaco da resposta; "Voltar ao começo", um link sem cursor. Cada linha tem dois
// formulários sem JS, que postam em `POST /conta/analises/avaliar` (fora deste segmento, cuidado 37) com o id da análise
// e o cursor desta página. Nenhum texto do servidor vai à tela: só os catálogos.
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { COOKIE_NAMES, readCookie } from "../../../server/cookies";
import { SESSION_STATE_HEADER } from "../../../server/edge";
import { HISTORY_POLICY, type HistoryRow } from "../../../server/history";
import { FEEDBACK_REASON_LABELS } from "../../../server/history-labels";
import { HISTORY_NOTICES, HISTORY_PAGE_TEXTS, type HistoryNotice } from "../../../server/notices";
import { homeFor } from "../../../server/page-state";
import { getPortalHistory } from "../../../server/runtime";

const ACTION = `${HISTORY_POLICY.path}/avaliar`;
const { analysis, agreement, reason, cursor: cursorField } = HISTORY_POLICY.fields;

function Notice({ notice }: { readonly notice: HistoryNotice | null }) {
  return notice === null ? null : (
    <p role="status" data-aviso={notice} className="rounded border px-3 py-2">
      {HISTORY_NOTICES[notice]}
    </p>
  );
}

function RateForms({ row, cursor }: { readonly row: HistoryRow; readonly cursor: string | null }) {
  const position = cursor === null ? null : <input type="hidden" name={cursorField} value={cursor} />;
  return (
    <div className="flex flex-col gap-2">
      <form method="post" action={ACTION} data-avaliar="concordo">
        <input type="hidden" name={analysis} value={row.id} />
        <input type="hidden" name={agreement} value="concordo" />
        {position}
        <button type="submit" className="rounded border px-3 py-1">
          {HISTORY_PAGE_TEXTS.concordo}
        </button>
      </form>
      <form method="post" action={ACTION} data-avaliar="discordo" className="flex flex-col gap-1">
        <input type="hidden" name={analysis} value={row.id} />
        <input type="hidden" name={agreement} value="discordo" />
        {position}
        <label className="flex flex-col gap-1">
          <span>{HISTORY_PAGE_TEXTS.motivo}</span>
          <select name={reason} defaultValue={HISTORY_POLICY.noReason} className="rounded border px-2 py-1">
            <option value={HISTORY_POLICY.noReason}>{HISTORY_PAGE_TEXTS.semMotivo}</option>
            {Object.entries(FEEDBACK_REASON_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="rounded border px-3 py-1">
          {HISTORY_PAGE_TEXTS.discordo}
        </button>
      </form>
    </div>
  );
}

export default async function Analises({ searchParams }: PageProps<"/conta/analises">) {
  const requestHeaders = await headers();
  const view = await getPortalHistory().page({
    sessionCookie: readCookie(requestHeaders.get("cookie"), COOKIE_NAMES.sessao),
    query: await searchParams,
  });
  if (view.kind === "sem_sessao") redirect(homeFor(requestHeaders.get(SESSION_STATE_HEADER)));

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-6 py-16" data-historico={view.kind}>
      <h1 className="text-2xl font-semibold">{HISTORY_PAGE_TEXTS.titulo}</h1>
      {view.kind === "link_invalido" ? (
        <p data-historico-estado="link_invalido">{HISTORY_PAGE_TEXTS.linkInvalido}</p>
      ) : (
        <>
          <Notice notice={view.notice} />
          <p>{HISTORY_PAGE_TEXTS.explicacao}</p>
        </>
      )}
      {view.kind === "indisponivel" ? <p data-historico-estado="indisponivel">{HISTORY_PAGE_TEXTS.indisponivel}</p> : null}
      {view.kind === "desligada" ? (
        <section className="flex flex-col gap-3" data-historico-estado="desligada">
          <p>{HISTORY_PAGE_TEXTS.desligada}</p>
          <p>{HISTORY_PAGE_TEXTS.convite}</p>
          <a href="/conta/dados" className="underline">
            {HISTORY_PAGE_TEXTS.irParaDados}
          </a>
        </section>
      ) : null}
      {view.kind === "lista" && view.rows.length === 0 ? <p data-historico-estado="vazia">{HISTORY_PAGE_TEXTS.vazia}</p> : null}
      {view.kind === "lista" && view.rows.length > 0 ? (
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr>
              <th className="border-b px-2 py-1">{HISTORY_PAGE_TEXTS.colunaData}</th>
              <th className="border-b px-2 py-1">{HISTORY_PAGE_TEXTS.colunaNota}</th>
              <th className="border-b px-2 py-1">{HISTORY_PAGE_TEXTS.colunaVeredito}</th>
              <th className="border-b px-2 py-1">{HISTORY_PAGE_TEXTS.colunaCaminho}</th>
              <th className="border-b px-2 py-1">{HISTORY_PAGE_TEXTS.colunaAvaliacao}</th>
              <th className="border-b px-2 py-1">{HISTORY_PAGE_TEXTS.colunaCodigo}</th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row) => (
              <tr key={row.id} data-analise={row.id} className="align-top">
                <td className="border-b px-2 py-2">{row.quando}</td>
                <td className="border-b px-2 py-2">{row.nota}</td>
                <td className="border-b px-2 py-2">{row.veredito}</td>
                <td className="border-b px-2 py-2">{row.caminho}</td>
                <td className="border-b px-2 py-2">
                  <p data-avaliacao={row.avaliacao?.acordo ?? "nenhuma"}>{row.avaliacao?.texto ?? HISTORY_PAGE_TEXTS.semAvaliacao}</p>
                  <RateForms row={row} cursor={view.cursor} />
                </td>
                <td className="border-b px-2 py-2 font-mono text-xs">{row.id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <nav className="flex gap-4">
        {view.kind === "lista" && view.nextCursor !== null ? (
          <a href={`${HISTORY_POLICY.path}?cursor=${view.nextCursor}`} className="underline" data-paginacao="proxima">
            {HISTORY_PAGE_TEXTS.proxima}
          </a>
        ) : null}
        {view.kind === "link_invalido" || (view.kind === "lista" && view.cursor !== null) ? (
          <a href={HISTORY_POLICY.path} className="underline" data-paginacao="comeco">
            {HISTORY_PAGE_TEXTS.comeco}
          </a>
        ) : null}
        <a href="/conta" className="underline">
          {HISTORY_PAGE_TEXTS.voltarConta}
        </a>
      </nav>
    </main>
  );
}
