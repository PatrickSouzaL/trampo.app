// Os ícones do manifesto (PRE-LOJA-01; ADR-004 emenda da sessão 41; sessão 43): um gerador determinístico, sem
// dependência nova. A grade é uma função pura do tamanho (um quadrado de cantos arredondados com um T branco, sem
// antisserrilhado: só três cores), e o PNG é escrito aqui (RGBA de 8 bits, filtro 0, deflate do zlib do Node, CRC32
// próprio). Só módulos `node:` e tipos apagáveis: o make-icons.ts roda este arquivo direto pelo Node, sem build.
import { deflateSync } from "node:zlib";

/** Os tamanhos que a Chrome Web Store e o Edge Add-ons pedem no manifesto. */
export const ICON_SIZES: readonly number[] = Object.freeze([16, 32, 48, 128]);

const MARGIN = 0.0625;
const RADIUS = 0.2;
const BACKGROUND = [11, 110, 79, 255] as const;
const GLYPH = [255, 255, 255, 255] as const;
const CLEAR = [0, 0, 0, 0] as const;

/** Dentro do quadrado de cantos arredondados (coordenadas relativas, de 0 a 1). */
function insideTile(u: number, v: number): boolean {
  const low = MARGIN;
  const high = 1 - MARGIN;
  if (u < low || u > high || v < low || v > high) return false;
  const cx = Math.min(Math.max(u, low + RADIUS), high - RADIUS);
  const cy = Math.min(Math.max(v, low + RADIUS), high - RADIUS);
  return (u - cx) ** 2 + (v - cy) ** 2 <= RADIUS ** 2;
}

/** Dentro do T: a barra e a haste. */
function insideGlyph(u: number, v: number): boolean {
  const bar = u >= 0.25 && u <= 0.75 && v >= 0.24 && v <= 0.38;
  const stem = u >= 0.42 && u <= 0.58 && v >= 0.24 && v <= 0.78;
  return bar || stem;
}

/** Os pixels RGBA de um ícone, linha por linha, pelo centro de cada pixel. */
export function iconPixels(size: number): Uint8Array {
  if (!ICON_SIZES.includes(size)) throw new Error("tamanho de ícone fora da lista");
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const color = !insideTile(u, v) ? CLEAR : insideGlyph(u, v) ? GLYPH : BACKGROUND;
      pixels.set(color, (y * size + x) * 4);
    }
  }
  return pixels;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

/** O CRC32 do PNG (ISO 3309, polinômio refletido 0xEDB88320). */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** O PNG de um ícone quadrado: RGBA de 8 bits, sem entrelaçamento, cada linha com o filtro 0. */
export function encodePng(size: number, pixels: Uint8Array): Buffer {
  if (pixels.length !== size * size * 4) throw new Error("pixels do tamanho errado");
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) rows.set(pixels.subarray(y * size * 4, (y + 1) * size * 4), y * (size * 4 + 1) + 1);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
