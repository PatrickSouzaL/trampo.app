// A versão mínima do Edge da imagem antes do E2E da CSP (ADR-019, emenda da sessão 50; condição E-2): a imagem do
// runner troca de versão toda semana, então o job confere a forma e o mínimo e falha fechado antes de rodar o teste.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { MIN_EDGE_MAJOR, runBrowserCheck } from "../src/browser-version.js";

function check(argv: readonly string[]): { code: number; lines: string[] } {
  const lines: string[] = [];
  const code = runBrowserCheck(argv, (line) => lines.push(line));
  return { code, lines };
}

describe("runBrowserCheck", () => {
  it("o mínimo é o Edge 155, a menor versão em que o E2E já passou na estação", () => {
    expect(MIN_EDGE_MAJOR).toBe(155);
  });

  it("aceita o mínimo e acima, e imprime só a linha da versão", () => {
    expect(check(["Microsoft Edge 155.0.3077.4"])).toEqual({ code: 0, lines: ["navegador: Microsoft Edge 155.0.3077.4 (mínimo 155)"] });
    expect(check(["Microsoft Edge 158.0.3351.65 \n"])).toEqual({ code: 0, lines: ["navegador: Microsoft Edge 158.0.3351.65 (mínimo 155)"] });
    expect(check(["Microsoft Edge 1000.0.0.1"]).code).toBe(0);
  });

  it("recusa abaixo do mínimo", () => {
    expect(check(["Microsoft Edge 154.9.9999.99"])).toEqual({ code: 1, lines: ["navegador abaixo do mínimo: 154 < 155"] });
    expect(check(["Microsoft Edge 99.0.1.2"]).code).toBe(1);
  });

  it("recusa fora da forma, sem ecoar o texto", () => {
    for (const output of [
      "",
      "Microsoft Edge",
      "Google Chrome 158.0.1.2",
      "Microsoft Edge 158.0.1",
      "Microsoft Edge 158.0.1.2 beta",
      "Microsoft Edge 158.0.1.2\nMicrosoft Edge 1.0.0.0",
      "x Microsoft Edge 158.0.1.2",
      "Microsoft Edge 0158.0.1.2",
    ]) {
      expect(check([output]), JSON.stringify(output)).toEqual({ code: 1, lines: ["versão do navegador fora da forma"] });
    }
  });

  it("recusa sem argumento ou com mais de um", () => {
    expect(check([])).toEqual({ code: 2, lines: ["uso: check-browser.ts \"$(/usr/bin/microsoft-edge --version)\""] });
    expect(check(["Microsoft Edge 158.0.1.2", "x"]).code).toBe(2);
  });
});

describe("check-browser.ts (o executável do job e2e-csp)", () => {
  it("liga a regra ao processo: o código de saída e a linha", () => {
    const script = fileURLToPath(new URL("../src/check-browser.ts", import.meta.url));
    const ok = spawnSync(process.execPath, [script, "Microsoft Edge 158.0.3351.65"], { encoding: "utf8" });
    expect(ok.status).toBe(0);
    expect(ok.stdout).toBe("navegador: Microsoft Edge 158.0.3351.65 (mínimo 155)\n");
    const low = spawnSync(process.execPath, [script, "Microsoft Edge 120.0.1.2"], { encoding: "utf8" });
    expect(low.status).toBe(1);
  });
});
