// O contraste AA calculado dos tokens do `globals.css` (WCAG 1.4.3 e 1.4.11). O E2E mede o que foi desenhado; aqui ficam
// também os pares que ele não vê sem o mouse (`hover`), e a troca de um token reprova sem navegador.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(import.meta.dirname, "..", "..", "src", "app", "globals.css"), "utf8");
const TOKENS = new Map([...CSS.matchAll(/--color-([\w-]+): (#[0-9a-f]{6});/g)].map((match) => [match[1] as string, match[2] as string]));

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255).map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const token = (name: string): string => {
  const value = TOKENS.get(name);
  if (value === undefined) throw new Error(`token ausente: ${name}`);
  return value;
};

const LIGHT = ["surface", "canvas"];
const TEXT: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["ink", [...LIGHT, "brand-soft", "ok-soft", "warn-soft", "danger-soft"]],
  ["muted", [...LIGHT, "brand-soft", "ok-soft", "warn-soft", "danger-soft"]],
  ["brand", [...LIGHT, "brand-soft"]],
  ["ok", [...LIGHT, "ok-soft"]],
  ["warn", [...LIGHT, "warn-soft"]],
  ["danger", [...LIGHT, "danger-soft"]],
  // O texto branco dos botões, com e sem o mouse em cima.
  ["surface", ["brand", "brand-strong", "danger"]],
];

describe("contraste dos tokens (WCAG AA)", () => {
  it.each(TEXT.flatMap(([text, backgrounds]) => backgrounds.map((background) => [text, background] as const)))("o texto %s sobre %s: pelo menos 4,5", (text, background) => {
    expect(contrast(token(text), token(background))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["field", "brand"].flatMap((edge) => [...LIGHT, "danger-soft", "brand-soft"].map((background) => [edge, background] as const)))("a borda do campo ou do foco %s sobre %s: pelo menos 3", (edge, background) => {
    expect(contrast(token(edge), token(background))).toBeGreaterThanOrEqual(3);
  });

  it("controle positivo: a fórmula nos extremos, e a linha clara não serve de borda de campo", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrast(token("line"), token("surface"))).toBeLessThan(3);
  });
});
