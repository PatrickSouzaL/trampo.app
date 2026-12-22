// A vaga de uma análise, na lista e na comparação: o único lugar que põe a URL guardada num `href`.
import type { HistoryRow } from "../../../server/history";
import { HISTORY_PAGE_TEXTS } from "../../../server/notices";

/** O cargo e a empresa como texto; o link só com a URL conferida pela DAL (ADR-037 §4, condição 7), na mesma aba. */
export function Job({ row }: { readonly row: HistoryRow }) {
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
