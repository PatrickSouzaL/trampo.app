// O executável do job `e2e-csp` (ADR-019, emenda da sessão 50): node packages/ci-policy/src/check-browser.ts
// "$(/usr/bin/microsoft-edge --version)". Só liga a regra ao processo; a regra e o teste estão no browser-version.ts.
import { runBrowserCheck } from "./browser-version.ts";

process.exitCode = runBrowserCheck(process.argv.slice(2), (line) => process.stdout.write(`${line}\n`));
