// O painel da conta (ADR-040 D2): Server Component, sem JS. Só números e rótulos do catálogo; nada da vaga.
import { VERDICT_LABELS } from "../../server/history-labels";
import { historyPath, type HistoryOverviewView, type OverviewDimension } from "../../server/history";
import { OVERVIEW_TEXTS } from "../../server/notices";

function Dimensions({ id, title, rows }: { readonly id: string; readonly title: string; readonly rows: readonly OverviewDimension[] }) {
  return (
    <div data-resumo-lista={id}>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {rows.length === 0 ? (
        <p className="hint mt-2">{OVERVIEW_TEXTS.nenhum}</p>
      ) : (
        <ol className="mt-2 flex flex-col gap-1 text-sm">
          {rows.map((row) => (
            <li key={row.dimensao} className="flex justify-between gap-4 border-b border-line py-1">
              <span>{row.dimensao}</span>
              <span className="text-muted">{row.vezes === 1 ? "1 vaga" : `${row.vezes} vagas`}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Figure({ id, label, value, verdict }: { readonly id: string; readonly label: string; readonly value: string; readonly verdict?: keyof typeof VERDICT_LABELS }) {
  return (
    <div className="flex flex-col-reverse justify-end">
      <dt className="text-sm text-muted">
        {verdict === undefined ? (
          label
        ) : (
          <a className="link" href={historyPath({ filter: { verdict, search: null } })}>
            {label}
          </a>
        )}
      </dt>
      <dd className="text-3xl font-bold text-ink" data-resumo={id}>
        {value}
      </dd>
    </div>
  );
}

export function Overview({ view }: { readonly view: Exclude<HistoryOverviewView, { readonly kind: "sem_sessao" }> }) {
  return (
    <section className="card flex flex-col gap-5" aria-labelledby="resumo-titulo" data-painel={view.kind}>
      <div className="flex flex-col gap-1">
        <h2 id="resumo-titulo" className="section-title">
          {OVERVIEW_TEXTS.titulo}
        </h2>
        <p className="hint">{view.kind === "resumo" ? (view.cortado ? OVERVIEW_TEXTS.periodoCortado : OVERVIEW_TEXTS.periodo) : OVERVIEW_TEXTS[view.kind]}</p>
      </div>
      {view.kind === "resumo" ? (
        <>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Figure id="total" label={OVERVIEW_TEXTS.total} value={String(view.total)} />
            <Figure id="altamente" label={OVERVIEW_TEXTS.altamente} value={String(view.altamente)} verdict="altamente_recomendado" />
            <Figure id="recomendadas" label={OVERVIEW_TEXTS.recomendadas} value={String(view.recomendadas)} verdict="recomendado" />
            <Figure id="media" label={OVERVIEW_TEXTS.media} value={String(view.media)} />
          </dl>
          <div className="grid gap-5 sm:grid-cols-2">
            <Dimensions id="faltaram" title={OVERVIEW_TEXTS.faltaram} rows={view.faltaram} />
            <Dimensions id="nao-informados" title={OVERVIEW_TEXTS.naoInformados} rows={view.naoInformados} />
          </div>
        </>
      ) : null}
    </section>
  );
}
