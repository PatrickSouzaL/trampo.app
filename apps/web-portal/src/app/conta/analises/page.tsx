// Página "Seu histórico de análises" (ADR-031 §7.10, F1-PORTAL-06): Server Component, sem JS próprio. A DAL verifica a
// sessão (sem renovar: o proxy já renovou), fecha a query (`cursor`, `aviso` e os filtros) e faz uma chamada à API por visita.
// A "Próxima página" é um link com o cursor opaco da resposta; "Voltar ao começo", um link sem cursor. Cada linha tem dois
// formulários sem JS, que postam em `POST /conta/analises/avaliar` (fora deste segmento, cuidado 37) com o id da análise
// e o cursor desta página. Do servidor só vão à tela, como texto, o cargo e a empresa que a pessoa aceitou guardar (ADR-037),
// e a URL da vaga, conferida pela DAL; o resto sai dos catálogos. A cor do veredito sai do `data-faixa`
// (o enum do contrato) e a barra da nota é um `<meter>` nativo: nenhum estilo em linha (sessão 53, MVP Polish).
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { COOKIE_NAMES, readCookie } from "../../../server/cookies";
import { SESSION_STATE_HEADER } from "../../../server/edge";
import { HISTORY_POLICY, historyPath, type HistoryFilter, type HistoryRow } from "../../../server/history";
import { FEEDBACK_REASON_LABELS, VERDICT_LABELS } from "../../../server/history-labels";
import { ACCOUNT_ANALYSES_SEARCH_MAX_CHARS, ACCOUNT_ANALYSES_SEARCH_MIN_CHARS } from "@trampo/contracts/limits";
import { COMPARE_POLICY } from "../../../server/history-compare";
import { COMPARE_TEXTS, HISTORY_NOTICES, HISTORY_PAGE_TEXTS, type HistoryNotice } from "../../../server/notices";
import { homeFor } from "../../../server/page-state";
import { getPortalHistory } from "../../../server/runtime";
import { AccountNav } from "../nav";
import { Job } from "./job";

const ACTION = `${HISTORY_POLICY.path}/avaliar`;
const { analysis, agreement, reason, cursor: cursorField, verdict: verdictField, search: searchField } = HISTORY_POLICY.fields;

function Notice({ notice }: { readonly notice: HistoryNotice | null }) {
  return notice === null ? null : (
    <p role="status" data-aviso={notice}>
      {HISTORY_NOTICES[notice]}
    </p>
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

/** Os filtros (ADR-040 D1): um formulário `GET` nativo. Filtrar volta sempre à 1ª página. */
function Filters({ filter, invalid }: { readonly filter: HistoryFilter; readonly invalid: boolean }) {
  return (
    <form method="get" action={HISTORY_POLICY.path} role="search" aria-label={HISTORY_PAGE_TEXTS.filtros} data-filtros="" className="card flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex flex-col gap-1 text-sm font-medium sm:w-56">
          {HISTORY_PAGE_TEXTS.filtroVeredito}
          <select name={verdictField} defaultValue={filter.verdict ?? ""} className="input">
            <option value="">{HISTORY_PAGE_TEXTS.todosVereditos}</option>
            {Object.entries(VERDICT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
          {HISTORY_PAGE_TEXTS.filtroBusca}
          <input
            type="search"
            name={searchField}
            defaultValue={filter.search ?? ""}
            minLength={ACCOUNT_ANALYSES_SEARCH_MIN_CHARS}
            maxLength={ACCOUNT_ANALYSES_SEARCH_MAX_CHARS}
            autoComplete="off"
            aria-describedby="dica-busca"
            aria-invalid={invalid ? true : undefined}
            className="input"
          />
        </label>
        <button type="submit" className="btn-primary">
          {HISTORY_PAGE_TEXTS.filtrar}
        </button>
        {invalid || filter.verdict !== null || filter.search !== null ? (
          <a href={HISTORY_POLICY.path} className="btn-secondary" data-filtros-limpar="">
            {HISTORY_PAGE_TEXTS.limparFiltros}
          </a>
        ) : null}
      </div>
      {invalid ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {HISTORY_PAGE_TEXTS.buscaInvalida}
        </p>
      ) : null}
      <p id="dica-busca" className="hint">
        {HISTORY_PAGE_TEXTS.dicaBusca}
      </p>
    </form>
  );
}

function RateForms({ row, cursor, filter }: { readonly row: HistoryRow; readonly cursor: string | null; readonly filter: HistoryFilter }) {
  const position = (
    <>
      {cursor === null ? null : <input type="hidden" name={cursorField} value={cursor} />}
      {filter.verdict === null ? null : <input type="hidden" name={verdictField} value={filter.verdict} />}
      {filter.search === null ? null : <input type="hidden" name={searchField} value={filter.search} />}
    </>
  );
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

  const filtered = view.kind === "lista" && (view.filter.verdict !== null || view.filter.search !== null);
  const comparable = view.kind === "lista" && view.rows.length > 1;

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
      {view.kind === "busca_invalida" || (view.kind === "lista" && (view.rows.length > 0 || filtered)) ? <Filters filter={view.filter} invalid={view.kind === "busca_invalida"} /> : null}
      {view.kind === "lista" && view.rows.length === 0 ? (
        <p data-historico-estado={filtered ? "vazia_com_filtro" : "vazia"} className="card text-center text-muted">
          {filtered ? HISTORY_PAGE_TEXTS.vaziaComFiltro : HISTORY_PAGE_TEXTS.vazia}
        </p>
      ) : null}
      {view.kind === "lista" && view.rows.length > 0 ? (
        <div className="card overflow-x-auto p-0 sm:p-0">
          <table className="history-table w-full border-collapse text-left text-sm lg:min-w-[64rem]">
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
                  <td data-coluna={HISTORY_PAGE_TEXTS.colunaData} className="px-4 py-4 text-muted lg:whitespace-nowrap">{row.quando}</td>
                  <td data-coluna={HISTORY_PAGE_TEXTS.colunaVaga} className="px-4 py-4 lg:max-w-64 lg:min-w-40">
                    <Job row={row} />
                    {comparable ? (
                      <label className="mt-2 flex items-center gap-2 text-xs font-medium text-muted">
                        <input type="checkbox" name={COMPARE_POLICY.field} value={row.id} form={COMPARE_POLICY.formId} aria-label={`${COMPARE_TEXTS.marcar}: ${row.cargo ?? row.quando}`} />
                        {COMPARE_TEXTS.marcar}
                      </label>
                    ) : null}
                  </td>
                  <td data-coluna={HISTORY_PAGE_TEXTS.colunaNota} className="px-4 py-4">
                    <span className="text-2xl font-bold text-ink">{row.nota}</span>
                    <span className="text-xs text-muted">/100</span>
                    <meter className="score-meter block" min={0} max={100} low={40} high={70} optimum={100} value={row.nota} aria-hidden="true" />
                  </td>
                  <td data-coluna={HISTORY_PAGE_TEXTS.colunaVeredito} className="px-4 py-4">
                    <span className="verdict" data-faixa={row.faixa}>
                      {row.veredito}
                    </span>
                    <ScoreDetail row={row} />
                  </td>
                  <td data-coluna={HISTORY_PAGE_TEXTS.colunaCaminho} className="px-4 py-4 text-muted lg:max-w-56">{row.caminho}</td>
                  <td data-coluna={HISTORY_PAGE_TEXTS.colunaAvaliacao} className="px-4 py-4">
                    <p data-avaliacao={row.avaliacao?.acordo ?? "nenhuma"} className="mb-2 text-xs font-medium">
                      {row.avaliacao?.texto ?? HISTORY_PAGE_TEXTS.semAvaliacao}
                    </p>
                    {/* Com a avaliação registrada, só o status e o "Alterar avaliação" nativo, sem JS (HITL-066; F1-UX-02). */}
                    {row.avaliacao === null ? (
                      <RateForms row={row} cursor={view.cursor} filter={view.filter} />
                    ) : (
                      <details data-alterar="" className="text-xs">
                        <summary className="link cursor-pointer">{HISTORY_PAGE_TEXTS.alterarAvaliacao}</summary>
                        <div className="mt-2">
                          <RateForms row={row} cursor={view.cursor} filter={view.filter} />
                        </div>
                      </details>
                    )}
                  </td>
                  <td data-coluna={HISTORY_PAGE_TEXTS.colunaCodigo} className="px-4 py-4 font-mono text-xs break-all text-muted">{row.id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {/* As caixas ficam na tabela e apontam para cá pelo `form`: um formulário não pode morar dentro de outro. */}
      {comparable ? (
        <form id={COMPARE_POLICY.formId} method="get" action={COMPARE_POLICY.path} data-comparar="" className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn-secondary">
            {COMPARE_TEXTS.botao}
          </button>
          <p className="hint">{COMPARE_TEXTS.dica}</p>
        </form>
      ) : null}
      {view.kind === "lista" && view.rows.length > 0 ? (
        <form method="post" action={`${HISTORY_POLICY.path}/planilha`} data-planilha="" className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn-secondary">
            {HISTORY_PAGE_TEXTS.planilha}
          </button>
          <p className="hint">{HISTORY_PAGE_TEXTS.dicaPlanilha}</p>
        </form>
      ) : null}
      <nav aria-label="Páginas do histórico" className="flex flex-wrap items-center gap-3">
        {view.kind === "lista" && view.nextCursor !== null ? (
          <a href={historyPath({ cursor: view.nextCursor, filter: view.filter })} className="btn-primary" data-paginacao="proxima">
            {HISTORY_PAGE_TEXTS.proxima}
          </a>
        ) : null}
        {view.kind === "link_invalido" || (view.kind === "lista" && view.cursor !== null) ? (
          <a href={view.kind === "lista" ? historyPath({ filter: view.filter }) : HISTORY_POLICY.path} className="btn-secondary" data-paginacao="comeco">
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
