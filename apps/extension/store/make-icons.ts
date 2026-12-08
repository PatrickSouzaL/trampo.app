// O executável dos ícones (PRE-LOJA-01): node store/make-icons.ts <pasta>. Grava <pasta>/<tamanho>.png para cada
// tamanho da loja. Os arquivos versionados ficam em public/icon (o WXT os acha e preenche o `icons` do manifesto); a
// regra e o teste estão no icons.ts e no test/store-icons.test.ts.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { ICON_SIZES, encodePng, iconPixels } from "./icons.ts";

const [dir] = process.argv.slice(2);
if (dir === undefined) {
  process.stdout.write("uso: node store/make-icons.ts <pasta>\n");
  process.exitCode = 2;
} else {
  mkdirSync(dir, { recursive: true });
  for (const size of ICON_SIZES) writeFileSync(join(dir, `${size}.png`), encodePng(size, iconPixels(size)));
  process.stdout.write(`ícones: ${ICON_SIZES.join(", ")}\n`);
}
