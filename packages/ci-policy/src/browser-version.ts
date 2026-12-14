// A versão mínima do Edge da imagem antes do E2E da CSP (ADR-019, emenda da sessão 50; condição E-2). A imagem do
// `ubuntu-24.04` troca o navegador toda semana: o job confere a forma e o mínimo e falha fechado antes do teste.

/** A menor versão em que o E2E da extensão já passou na estação. */
export const MIN_EDGE_MAJOR = 155;

/** A saída exata do `microsoft-edge --version` (os espaços e a quebra de linha das pontas saem antes). */
const EDGE_VERSION = /^Microsoft Edge ([1-9]\d{0,3})\.\d+\.\d+\.\d+$/;

/** Devolve o código de saída: 0 no mínimo ou acima, 1 abaixo ou fora da forma, 2 no uso errado. Nunca ecoa o texto. */
export function runBrowserCheck(argv: readonly string[], write: (line: string) => void): number {
  if (argv.length !== 1) {
    write('uso: check-browser.ts "$(/usr/bin/microsoft-edge --version)"');
    return 2;
  }
  const version = (argv[0] as string).trim();
  const match = EDGE_VERSION.exec(version);
  if (match === null) {
    write("versão do navegador fora da forma");
    return 1;
  }
  const major = Number(match[1]);
  if (major < MIN_EDGE_MAJOR) {
    write(`navegador abaixo do mínimo: ${major} < ${MIN_EDGE_MAJOR}`);
    return 1;
  }
  write(`navegador: ${version} (mínimo ${MIN_EDGE_MAJOR})`);
  return 0;
}
