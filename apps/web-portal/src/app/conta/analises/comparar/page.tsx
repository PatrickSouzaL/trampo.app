// Página "Comparar duas vagas" (ADR-040 D6): Server Component, sem JS próprio. As caixas do histórico chegam por um
// formulário `GET` nativo, e a DAL confere os dois códigos e faz uma chamada à API. Zero, uma ou mais de duas vagas viram
// orientação na própria tela; o código que não é da pessoa, o apagado e o inventado dão a mesma mensagem.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { COOKIE_NAMES, readCookie } from "../../../../server/cookies";
import { SESSION_STATE_HEADER } from "../../../../server/edge";
import { HISTORY_POLICY, type HistoryCompareView, type HistoryRow } from "../../../../server/history";
import type { CompareSide } from "../../../../server/history-compare";
import { COMPARE_TEXTS, HISTORY_PAGE_TEXTS, compareSummary } from "../../../../server/notices";
import { homeFor } from "../../../../server/page-state";
import { getPortalHistory } from "../../../../server/runtime";
import { AccountNav } from "../../nav";
import { Job } from "../job";

function Difference() {
  return <span className="tag bg-warn-soft text-warn">{COMPARE_TEXTS.difere}</span>;
}

function Line({ label, sides, differs, id }: { readonly label: string; readonly sides: readonly [ReactNode, ReactNode]; readonly differs: boolean; readonly id: string }) {
  return (
    <tr data-linha={id} data-difere={differs ? "sim" : "nao"}>
      <th scope="row">
        {label} {differs ? <Difference /> : null}
      </th>
      <td data-lado={COMPARE_TEXTS.primeira}>{sides[0]}</td>
      <td data-lado={COMPARE_TEXTS.segunda}>{sides[1]}</td>
    </tr>
  );
}

const side = (value: CompareSide | null): ReactNode =>
  value === null ? (
    <span className="text-muted">{COMPARE_TEXTS.naoGuardado}</span>
  ) : (
    <span data-resultado={value.tom}>
      <span className="font-medium">{value.resultado}</span> <span className="text-muted">({value.peso})</span>
    </span>
  );

const both = (rows: readonly [HistoryRow, HistoryRow], cell: (row: HistoryRow) => ReactNode): readonly [ReactNode, ReactNode] => [cell(rows[0]), cell(rows[1])];

function Comparison({ view }: { readonly view: HistoryCompareView & { readonly kind: "comparacao" } }) {
  const { vagas, criterios, diferenca } = view;
  return (
    <>
      <p className="card font-medium" data-diferenca={diferenca}>
        {compareSummary(diferenca)}
      </p>
      <div className="card p-0 sm:p-0">
        <table className="compare-table w-full border-collapse text-left text-sm">
          <caption className="sr-only">{COMPARE_TEXTS.legenda}</caption>
          <thead className="bg-canvas text-xs text-muted">
            <tr>
              <th scope="col">{COMPARE_TEXTS.criterio}</th>
              <th scope="col">{COMPARE_TEXTS.primeira}</th>
              <th scope="col">{COMPARE_TEXTS.segunda}</th>
            </tr>
          </thead>
          <tbody>
            <Line id="vaga" label={COMPARE_TEXTS.vaga} differs={false} sides={both(vagas, (row) => <Job row={row} />)} />
            <Line id="data" label={COMPARE_TEXTS.data} differs={false} sides={both(vagas, (row) => row.quando)} />
            <Line id="nota" label={COMPARE_TEXTS.nota} differs={diferenca !== 0} sides={both(vagas, (row) => <><span className="text-2xl font-bold text-ink">{row.nota}</span><span className="text-xs text-muted">/100</span></>)} />
            <Line id="veredito" label={COMPARE_TEXTS.veredito} differs={vagas[0].faixa !== vagas[1].faixa} sides={both(vagas, (row) => <span className="verdict" data-faixa={row.faixa}>{row.veredito}</span>)} />
            {criterios.map((line) => (
              <Line key={line.dimensao} id="criterio" label={line.dimensao} differs={line.difere} sides={[side(line.lados[0]), side(line.lados[1])]} />
            ))}
          </tbody>
        </table>
      </div>
      {criterios.length === 0 ? <p className="hint">{COMPARE_TEXTS.semDetalhe}</p> : null}
    </>
  );
}

/** O que dizer quando não há comparação. */
function guidance(view: HistoryCompareView): string {
  if (view.kind === "nao_encontrada") return COMPARE_TEXTS.naoEncontrada;
  if (view.kind === "desligada") return `${HISTORY_PAGE_TEXTS.desligada} ${HISTORY_PAGE_TEXTS.convite}`;
  if (view.kind !== "escolha") return COMPARE_TEXTS.indisponivel;
  return view.quantas === 0 ? COMPARE_TEXTS.nenhuma : view.quantas === 1 ? COMPARE_TEXTS.uma : COMPARE_TEXTS.demais;
}

export default async function Comparar({ searchParams }: PageProps<"/conta/analises/comparar">) {
  const requestHeaders = await headers();
  const view = await getPortalHistory().compare({
    sessionCookie: readCookie(requestHeaders.get("cookie"), COOKIE_NAMES.sessao),
    query: await searchParams,
  });
  if (view.kind === "sem_sessao") redirect(homeFor(requestHeaders.get(SESSION_STATE_HEADER)));

  return (
    <main className="page max-w-4xl" data-comparacao={view.kind}>
      <AccountNav active="analises" />
      <h1 className="page-title">{COMPARE_TEXTS.titulo}</h1>
      {view.kind === "comparacao" ? (
        <>
          <p className="lead">{COMPARE_TEXTS.explicacao}</p>
          <Comparison view={view} />
        </>
      ) : (
        <p role="status" className="card">
          {guidance(view)}
        </p>
      )}
      <a href={HISTORY_POLICY.path} className="btn-primary self-start">
        {COMPARE_TEXTS.voltar}
      </a>
    </main>
  );
}
