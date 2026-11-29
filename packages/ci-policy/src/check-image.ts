// O executável do job `image` (S-5b): node packages/ci-policy/src/check-image.ts <diretório /app> <inspect.json>.
// Só liga a política ao processo; a regra e o teste estão no image-policy.ts (o teste também roda este arquivo).
import { runImageCheck } from "./image-policy.ts";

process.exitCode = runImageCheck(process.argv.slice(2), (line) => process.stdout.write(`${line}\n`));
