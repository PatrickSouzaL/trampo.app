// A planilha do histórico (ADR-040 D3): o formato que o Excel em português abre, a injeção de fórmula (CWE-1236) e as colunas.
import { describe, expect, it } from "vitest";

import { buildHistoryCsv, csvCell } from "../../src/server/history-csv";

const ID = "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b";
type Analysis = Parameters<typeof buildHistoryCsv>[0]["analyses"][number];
const analysis = (over: Partial<Analysis> = {}): Analysis => ({
  id: ID,
  createdAt: "2026-11-20T10:00:00.000Z",
  decisionPath: "extracao_llm",
  verdict: "recomendado",
  score: 72,
  scoreDetail: null,
  jobCompany: null,
  jobTitle: null,
  jobUrl: null,
  ...over,
});

/** Lê o CSV de volta, caractere a caractere, com as aspas dobradas. */
function parse(csv: string): string[][] {
  const rows: string[][] = [];
  let [row, cell, quoted]: [string[], string, boolean] = [[], "", false];
  for (let i = 1; i < csv.length; i += 1) {
    const char = csv.charAt(i);
    if (quoted && char === '"' && csv.charAt(i + 1) === '"') {
      cell += '"';
      i += 1;
    } else if (char === '"') quoted = !quoted;
    else if (quoted) cell += char;
    else if (char === ";" || char === "\n") {
      row.push(cell);
      cell = "";
      if (char === "\n") {
        rows.push(row);
        row = [];
      }
    }
  }
  return rows;
}

describe("a célula", () => {
  it.each(["=1+1", "+55", "-Dev", "@SUM(A1)", "\t=1", "\r=1", "\n=1", "\tx", "\rx", " =1+1", "\u00A0@x", '=HYPERLINK("https://x";"y")'])("%j ganha o apóstrofo e não vira fórmula", (text) => {
    expect(csvCell(text)).toBe(`"'${text.replaceAll('"', '""')}"`);
  });

  it.each(["", "Dev = Ops", "C++", "a-b", "72", "20/11/2026 às 07:00", "https://www.linkedin.com/jobs/view/1/"])("%j fica como está", (text) => {
    expect(csvCell(text)).toBe(`"${text}"`);
  });

  it("as aspas de dentro são dobradas: o texto nunca fecha a célula", () => {
    expect(csvCell('a";"=1+1')).toBe('"a"";""=1+1"');
  });
});

describe("o arquivo", () => {
  it("o BOM, o ponto e vírgula, o CRLF, o cabeçalho e uma linha por análise, com a avaliação dela", () => {
    const full = analysis({ jobTitle: 'Dev; "Pleno"', jobCompany: "=cmd()", jobUrl: "https://www.linkedin.com/jobs/view/42/" });
    const other = analysis({ id: "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e", verdict: "foge", score: 0 });
    const csv = buildHistoryCsv({ analyses: [full, other], feedback: [{ analysisId: ID, agreement: "discordo", reason: "outro", updatedAt: "2026-11-20T11:00:00.000Z" }] });
    expect(csv.startsWith('\uFEFF"Data";"Cargo";"Empresa";"Nota";"Veredito";"Link";"Avaliação"\r\n')).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(parse(csv).slice(1)).toEqual([
      ["20/11/2026 às 07:00", 'Dev; "Pleno"', "'=cmd()", "72", "Recomendada", "https://www.linkedin.com/jobs/view/42/", "Você discordou da nota: Outro motivo"],
      ["20/11/2026 às 07:00", "", "", "0", "Foge dos seus critérios", "", "Sem avaliação"],
    ]);
  });

  it("o link que não é https simples fica de fora", () => {
    expect(parse(buildHistoryCsv({ analyses: [analysis({ jobUrl: "http://x.example/" }), analysis({ jobUrl: "https://a@x.example/" })], feedback: [] })).slice(1).map((row) => row[5])).toEqual(["", ""]);
  });

  it("sem análises, só o cabeçalho", () => {
    expect(parse(buildHistoryCsv({ analyses: [], feedback: [] }))).toHaveLength(1);
  });
});
