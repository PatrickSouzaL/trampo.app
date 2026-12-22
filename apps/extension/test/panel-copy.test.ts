// O "Copiar resumo" e o contraste do painel e do popup (ADR-025 §6.11): o texto copiado é puro, e cada par de cor de texto
// e fundo do tema passa no AA (WCAG 1.4.3, 4,5 para 1).
import { readFileSync } from "node:fs";

import { AnalysisReportSchema } from "@trampo/contracts/analysis-report";
import { describe, expect, test } from "vitest";

import { DEAL_BREAKER_TEXT, describeReport, describeVerdict } from "../src/panel/texts";
import { REPORT } from "./fixtures/stream";

const report = {
  ...REPORT,
  score: 82,
  verdict: "recomendado" as const,
  dealBreakerHit: false,
  summary: "Boa vaga.",
  strengths: [{ dimension: "stack" as const, text: "Usa TypeScript." }, { dimension: "contrato" as const, text: "É CLT." }],
  redFlags: [{ dimension: "salario" as const, text: "Não informa o salário." }],
};

describe("o resumo copiado", () => {
  test("a nota, o veredito, o resumo, os pontos fortes e os de atenção, nesta ordem", () => {
    expect(describeVerdict(report)).toBe("Nota 82 de 100: Recomendada");
    expect(describeReport(report)).toBe(
      ["Nota 82 de 100: Recomendada", "", "Boa vaga.", "", "Pontos fortes", "- Tecnologias: Usa TypeScript.", "- Contrato: É CLT.", "", "Pontos de atenção", "- Salário: Não informa o salário."].join("\n"),
    );
  });

  test("sem itens, sem título vazio; o critério eliminatório aparece junto da nota; o código da análise nunca", () => {
    const text = describeReport({ ...report, dealBreakerHit: true, strengths: [], redFlags: [] });
    expect(text).toBe(`Nota 82 de 100: Recomendada\n${DEAL_BREAKER_TEXT}\n\nBoa vaga.`);
    expect(describeReport(REPORT)).not.toContain(REPORT.analysisId);
  });

  test("o contrato recusa HTML e endereço no que é copiado", () => {
    expect(AnalysisReportSchema.safeParse(REPORT).success).toBe(true);
    for (const bad of ["<b>x</b>", "veja https://exemplo.test/x"]) {
      expect(AnalysisReportSchema.safeParse({ ...REPORT, summary: bad }).success, bad).toBe(false);
      expect(AnalysisReportSchema.safeParse({ ...REPORT, strengths: [{ dimension: "stack", text: bad }] }).success, bad).toBe(false);
    }
  });
});

describe("contraste (WCAG 1.4.3)", () => {
  const css = readFileSync(new URL("../src/entrypoints/sidepanel/style.css", import.meta.url), "utf8");
  const token = (name: string): string => /^#[0-9a-f]{6}$/.exec(new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(css)?.[1] ?? "")?.[0] ?? `sem ${name}`;
  const luminance = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string): number => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
    return (high + 0.05) / (low + 0.05);
  };

  test("controle: preto no branco dá 21, e um cinza claro reprova", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#999999", "#ffffff")).toBeLessThan(4.5);
  });

  test.each([
    ["texto", "fundo"],
    ["texto", "marca-suave"],
    ["suave", "fundo"],
    ["suave", "cartao"],
    ["suave", "neutro-suave"],
    ["suave", "marca-suave"],
    ["marca", "cartao"],
    ["cartao", "marca"],
    ["cartao", "marca-forte"],
    ["ok", "ok-suave"],
    ["atencao", "atencao-suave"],
    ["alerta", "alerta-suave"],
    ["alerta", "cartao"],
    ["neutro", "neutro-suave"],
  ])("%s sobre %s", (text, background) => {
    expect(contrast(token(text), token(background))).toBeGreaterThanOrEqual(4.5);
  });

  test("nenhum texto perde contraste por transparência", () => {
    expect(css).not.toMatch(/\bopacity\s*:/);
  });
});
