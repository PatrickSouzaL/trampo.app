// A comparação de duas análises (ADR-040 D6), pura: a escolha que veio no endereço e as linhas lado a lado. Só enums do
// contrato entram; os textos saem dos catálogos.
import type { AccountAnalysisItem } from "@trampo/contracts/account";
import { z } from "zod";

import { DIMENSION_LABELS, IMPORTANCE_LABELS, OUTCOME_LABELS } from "./history-labels";

/** O nome do campo de cada caixa de seleção e o caminho da página. */
export const COMPARE_POLICY = Object.freeze({ field: "analise", path: "/conta/analises/comparar", formId: "comparar" });

type DetailEntry = NonNullable<AccountAnalysisItem["scoreDetail"]>[number];

/** Um lado de um critério, em texto; `tom` é o enum do resultado, só para a cor. */
export interface CompareSide {
  readonly resultado: string;
  readonly peso: string;
  readonly tom: DetailEntry["outcome"];
}
export interface CompareLine {
  readonly dimensao: string;
  /** `null`: a análise não guardou este critério. */
  readonly lados: readonly [CompareSide | null, CompareSide | null];
  readonly difere: boolean;
}

export type CompareChoice =
  | { readonly kind: "par"; readonly ids: readonly [string, string] }
  /** Zero, uma ou mais de duas vagas: a página orienta. */
  | { readonly kind: "escolha"; readonly quantas: number }
  /** Dois códigos, mas algum não é um UUID: o mesmo desfecho do código que não existe. */
  | { readonly kind: "fora_da_forma" };

const PairSchema = z.tuple([z.uuid(), z.uuid()]);

/** As vagas do endereço, sem repetição. Os outros parâmetros não são lidos. */
export function readChoice(raw: string | readonly string[] | undefined): CompareChoice {
  const list = raw === undefined ? [] : typeof raw === "string" ? [raw] : raw;
  const ids = [...new Set(list.map((id) => id.toLowerCase()).filter((id) => id !== ""))];
  if (ids.length !== 2) return { kind: "escolha", quantas: ids.length };
  const pair = PairSchema.safeParse(ids);
  return pair.success ? { kind: "par", ids: pair.data } : { kind: "fora_da_forma" };
}

const sideOf = (item: AccountAnalysisItem, dimension: DetailEntry["dimension"]): CompareSide | null => {
  const entry = item.scoreDetail?.find((row) => row.dimension === dimension);
  return entry === undefined ? null : { resultado: OUTCOME_LABELS[entry.outcome], peso: IMPORTANCE_LABELS[entry.importance], tom: entry.outcome };
};

/** Um critério por linha, na ordem do catálogo; o que nenhuma das duas guardou não aparece. */
export function compareLines(a: AccountAnalysisItem, b: AccountAnalysisItem): CompareLine[] {
  return (Object.keys(DIMENSION_LABELS) as DetailEntry["dimension"][]).flatMap((dimension) => {
    const [first, second] = [sideOf(a, dimension), sideOf(b, dimension)];
    if (first === null && second === null) return [];
    // Sem um dos lados não há o que comparar: a linha diz "não guardado", sem o destaque.
    const difere = first !== null && second !== null && (first.tom !== second.tom || first.peso !== second.peso);
    return [{ dimensao: DIMENSION_LABELS[dimension], lados: [first, second] as const, difere }];
  });
}
