// O executável do pacote da loja (PRE-LOJA-01): node store/build-loja.ts <pasta do build de produção> <zip de saída>.
// Só liga a regra ao processo; a regra e o teste estão no store-package.ts (o teste também roda este arquivo).
import { runStorePackage } from "./store-package.ts";

process.exitCode = runStorePackage(process.argv.slice(2), (line) => process.stdout.write(`${line}\n`));
