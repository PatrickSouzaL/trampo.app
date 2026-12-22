// A planilha do histórico (ADR-040 D3), pura: recebe o documento da exportação, já revalidado pelo contrato, e escreve o CSV
// que a pessoa abre no Excel ou no LibreOffice. O `;` é o separador do Excel em português, o BOM diz que é UTF-8, e toda
// célula vai entre aspas. O cargo e a empresa vêm da página da vaga, um texto de terceiro: a célula que um programa de
// planilha leria como fórmula ganha um apóstrofo na frente (CWE-1236).
import type { AccountExport } from "@trampo/contracts/account";

import { feedbackText, safeJobHref } from "./history";
import { VERDICT_LABELS, formatBrasilia } from "./history-labels";
import { HISTORY_PAGE_TEXTS } from "./notices";

const BOM = "\uFEFF";
const HEADER = Object.freeze(["Data", "Cargo", "Empresa", "Nota", "Veredito", "Link", "Avaliação"]);

/** O começo de fórmula, também depois de espaços: `=`, `+`, `-`, `@`, e a tabulação e as quebras de linha sozinhas. */
const FORMULA_START = /^(?:[\t\r\n]|\s*[=+\-@])/;

/** Uma célula entre aspas, com as aspas de dentro dobradas e nenhuma fórmula. */
export function csvCell(text: string): string {
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function buildHistoryCsv(document: Pick<AccountExport, "analyses" | "feedback">): string {
  const feedback = new Map(document.feedback.map((entry) => [entry.analysisId, feedbackText(entry)]));
  const rows = document.analyses.map((item) => [
    formatBrasilia(item.createdAt),
    item.jobTitle ?? "",
    item.jobCompany ?? "",
    String(item.score),
    VERDICT_LABELS[item.verdict],
    safeJobHref(item.jobUrl) ?? "",
    feedback.get(item.id) ?? HISTORY_PAGE_TEXTS.semAvaliacao,
  ]);
  return `${BOM}${[HEADER, ...rows].map((row) => `${row.map(csvCell).join(";")}\r\n`).join("")}`;
}
