// Página "Seu histórico de análises" (ADR-031 §7.10, F1-PORTAL-06): Server Component, sem JS próprio. A DAL verifica a
// sessão (sem renovar: o proxy já renovou), fecha a query (só `cursor` e `aviso`) e faz uma chamada à API por visita.
// A "Próxima página" é um link com o cursor opaco da resposta; "Voltar ao começo", um link sem cursor. Cada linha tem dois
// formulários sem JS, que postam em `POST /conta/analises/avaliar` (fora deste segmento, cuidado 37) com o id da análise
// e o cursor desta página. Do servidor só vão à tela, como texto, o cargo e a empresa que a pessoa aceitou guardar (ADR-037),
// e a URL da vaga, conferida pela DAL; o resto sai dos catálogos. A cor do veredito sai do `data-faixa`
// (o enum do contrato) e a barra da nota é um `<meter>` nativo: nenhum estilo em linha (sessão 53, MVP Polish).
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { COOKIE_NAMES, readCookie } from "../../../server/cookies";
import { SESSION_STATE_HEADER } from "../../../server/edge";
import { HISTORY_POLICY, type HistoryRow } from "../../../server/history";
import { FEEDBACK_REASON_LABELS } from "../../../server/history-labels";
import { HISTORY_NOTICES, HISTORY_PAGE_TEXTS, type HistoryNotice } from "../../../server/notices";
import { homeFor } from "../../../server/page-state";
import { getPortalHistory } from "../../../server/runtime";
import { AccountNav } from "../nav";

const ACTION = `${HISTORY_POLICY.path}/avaliar`;
const { analysis, agreement, reason, cursor: cursorField } = HISTORY_POLICY.fields;

function Notice({ notice }: { readonly notice: HistoryNotice | null }) {
  return notice === null ? null : (
    <p role="status" data-aviso={notice}>
      {HISTORY_NOTICES[notice]}
    </p>
  );
}

/** O cargo e a empresa como texto; o link só com a URL conferida pela DAL (ADR-037 §4, condição 7), na mesma aba. */
function Job({ row }: { readonly row: HistoryRow }) {
  if (row.cargo === null && row.empresa === null && row.link === null) return <span className="text-xs text-muted">{HISTORY_PAGE_TEXTS.vagaSemDados}</span>;
  const label = row.cargo ?? HISTORY_PAGE_TEXTS.abrirVaga;
  return (
    <>
      {row.link !== null ? (
        <a href={row.link} rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className="link font-medium break-words" data-vaga="link">
          {label}
        </a>
      ) : row.cargo !== null ? (
        <span className="font-medium break-words" data-vaga="cargo">
          {row.cargo}
        </span>
      ) : null}
      {row.empresa === null ? null : (
        <span className="block break-words text-muted" data-vaga="empresa">
          {row.empresa}
        </span>
      )}
    </>
  );
}

/** O resumo da nota por dimensão (ADR-037 D1), num `<details>` nativo: só rótulos do catálogo. */
function ScoreDetail({ row }: { readonly row: HistoryRow }) {
  return row.detalhe.length === 0 ? null : (
    <details data-detalhe="" className="mt-2 text-xs">
      <summary className="link cursor-pointer">{HISTORY_PAGE_TEXTS.detalhe}</summary>
      <ul className="mt-2 flex flex-col gap-1">
        {row.detalhe.map((line) => (
          <li key={line.dimensao} data-resultado={line.tom}>
            <span className="font-medium">{line.dimensao}</span>
            {`: ${line.resultado} (${line.peso})`}
          </li>
        ))}
      </ul>
    </details>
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
        <button type="submit" className="inline-flex items-center justify-center rounded-lg border border-ok/40 bg-ok-soft px-3 py-1.5 text-sm font-semibold text-ok hover:bg-green-100">
          {HISTORY_PAGE_TEXTS.concordo}
        </button>
      </form>
      <form method="post" action={ACTION} data-avaliar="discordo" className="flex flex-col gap-1">
        <input type="hidden" name={analysis} value={row.id} />
        <input type="hidden" name={agreement} value="discordo" />
        {position}
        <label className="flex flex-col gap-1 text-xs text-muted">
          <span>{HISTORY_PAGE_TEXTS.motivo}</span>
          <select name={reason} defaultValue={HISTORY_POLICY.noReason} className="input py-1.5 text-xs">
            <option value={HISTORY_POLICY.noReason}>{HISTORY_PAGE_TEXTS.semMotivo}</option>
            {Object.entries(FEEDBACK_REASON_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn-danger-outline px-3 py-1.5">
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
    <main className="page max-w-6xl" data-historico={view.kind}>
      <AccountNav active="analises" />
      <h1 className="page-title">{HISTORY_PAGE_TEXTS.titulo}</h1>
      {view.kind === "link_invalido" ? (
        <p data-historico-estado="link_invalido" className="card">
          {HISTORY_PAGE_TEXTS.linkInvalido}
        </p>
      ) : (
        <>
          <Notice notice={view.notice} />
          <p className="lead">{HISTORY_PAGE_TEXTS.explicacao}</p>
        </>
      )}
      {view.kind === "indisponivel" ? (
        <p data-historico-estado="indisponivel" className="card">
          {HISTORY_PAGE_TEXTS.indisponivel}
        </p>
      ) : null}
      {view.kind === "desligada" ? (
        <section className="card flex flex-col items-start gap-3" data-historico-estado="desligada">
          <p className="font-medium">{HISTORY_PAGE_TEXTS.desligada}</p>
          <p className="hint">{HISTORY_PAGE_TEXTS.convite}</p>
          <a href="/conta/dados" className="btn-primary">
            {HISTORY_PAGE_TEXTS.irParaDados}
          </a>
        </section>
      ) : null}
      {view.kind === "lista" && view.rows.length === 0 ? (
        <p data-historico-estado="vazia" className="card text-center text-muted">
          {HISTORY_PAGE_TEXTS.vazia}
        </p>
      ) : null}
      {view.kind === "lista" && view.rows.length > 0 ? (
        <div className="card overflow-x-auto p-0 sm:p-0">
          <table className="w-full min-w-[64rem] border-collapse text-left text-sm">
            <thead className="bg-canvas text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="px-4 py-3">{HISTORY_PAGE_TEXTS.colunaData}</th>
                <th scope="col" className="px-4 py-3">{HISTORY_PAGE_TEXTS.colunaVaga}</th>
                <th scope="col" className="px-4 py-3">{HISTORY_PAGE_TEXTS.colunaNota}</th>
                <th scope="col" className="px-4 py-3">{HISTORY_PAGE_TEXTS.colunaVeredito}</th>
                <th scope="col" className="px-4 py-3">{HISTORY_PAGE_TEXTS.colunaCaminho}</th>
                <th scope="col" className="px-4 py-3">{HISTORY_PAGE_TEXTS.colunaAvaliacao}</th>
                <th scope="col" className="px-4 py-3">{HISTORY_PAGE_TEXTS.colunaCodigo}</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <tr key={row.id} data-analise={row.id} className="border-t border-line align-top">
                  <td className="whitespace-nowrap px-4 py-4 text-muted">{row.quando}</td>
                  <td className="max-w-64 min-w-40 px-4 py-4">
                    <Job row={row} />
                  </td>
                  <td className="px-4 py-4">
                    <span className="text-2xl font-bold text-ink">{row.nota}</span>
                    <span className="text-xs text-muted">/100</span>
                    <meter className="score-meter block" min={0} max={100} low={40} high={70} optimum={100} value={row.nota} aria-hidden="true" />
                  </td>
                  <td className="px-4 py-4">
                    <span className="verdict" data-faixa={row.faixa}>
                      {row.veredito}
                    </span>
                    <ScoreDetail row={row} />
                  </td>
                  <td className="max-w-56 px-4 py-4 text-muted">{row.caminho}</td>
                  <td className="px-4 py-4">
                    <p data-avaliacao={row.avaliacao?.acordo ?? "nenhuma"} className="mb-2 text-xs font-medium">
                      {row.avaliacao?.texto ?? HISTORY_PAGE_TEXTS.semAvaliacao}
                    </p>
                    {/* Com a avaliação registrada, só o status e o "Alterar avaliação" nativo, sem JS (HITL-066; F1-UX-02). */}
                    {row.avaliacao === null ? (
                      <RateForms row={row} cursor={view.cursor} />
                    ) : (
                      <details data-alterar="" className="text-xs">
                        <summary className="link cursor-pointer">{HISTORY_PAGE_TEXTS.alterarAvaliacao}</summary>
                        <div className="mt-2">
                          <RateForms row={row} cursor={view.cursor} />
                        </div>
                      </details>
                    )}
                  </td>
                  <td className="px-4 py-4 font-mono text-xs break-all text-muted">{row.id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <nav aria-label="Páginas do histórico" className="flex flex-wrap items-center gap-3">
        {view.kind === "lista" && view.nextCursor !== null ? (
          <a href={`${HISTORY_POLICY.path}?cursor=${view.nextCursor}`} className="btn-primary" data-paginacao="proxima">
            {HISTORY_PAGE_TEXTS.proxima}
          </a>
        ) : null}
        {view.kind === "link_invalido" || (view.kind === "lista" && view.cursor !== null) ? (
          <a href={HISTORY_POLICY.path} className="btn-secondary" data-paginacao="comeco">
            {HISTORY_PAGE_TEXTS.comeco}
          </a>
        ) : null}
        <a href="/conta" className="link">
          {HISTORY_PAGE_TEXTS.voltarConta}
        </a>
      </nav>
    </main>
  );
}
