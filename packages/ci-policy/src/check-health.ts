// O executável do job `deploy` (ADR-033 D5): node packages/ci-policy/src/check-health.ts <URL do serviço>.
// Só liga a regra ao processo; a regra e o teste estão no deploy-health.ts (o teste também roda este arquivo).
import { setTimeout as pause } from "node:timers/promises";

import { runHealthCheck } from "./deploy-health.ts";

process.exitCode = await runHealthCheck(process.argv.slice(2), {
  fetch: (input, init) => fetch(input, init),
  sleep: async (ms) => {
    await pause(ms);
  },
  write: (line) => process.stdout.write(`${line}\n`),
});
