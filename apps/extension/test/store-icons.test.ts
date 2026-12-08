// PRE-LOJA-01, os ícones do manifesto (ADR-004 emenda da sessão 41: "o build não tem `icons`"; sessão 43). Um gerador
// determinístico sem dependência nova: a grade de pixels é uma função pura do tamanho, e o PNG é escrito com o zlib do
// Node e um CRC32 do próprio script (conferido contra o do Node como oráculo). Os PNGs versionados em public/icon são
// conferidos pelos pixels decodificados (o zlib de outra versão do Node comprime diferente; os pixels não mudam).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 as nodeCrc32, inflateSync } from "node:zlib";

import { afterAll, describe, expect, test } from "vitest";

import { ICON_SIZES, crc32, encodePng, iconPixels } from "../store/icons";

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const work = mkdtempSync(join(tmpdir(), "trampo-icones-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

interface Chunk {
  readonly type: string;
  readonly data: Buffer;
  readonly crcOk: boolean;
}

/** Lê os chunks de um PNG, conferindo o CRC de cada um contra o zlib do Node (o oráculo). */
function chunks(png: Buffer): Chunk[] {
  const out: Chunk[] = [];
  let offset = SIGNATURE.length;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString("latin1");
    const data = png.subarray(offset + 8, offset + 8 + length);
    const crc = png.readUInt32BE(offset + 8 + length);
    out.push({ type, data, crcOk: nodeCrc32(png.subarray(offset + 4, offset + 8 + length)) === crc });
    offset += 12 + length;
  }
  return out;
}

/** Os pixels RGBA de um PNG de 8 bits sem entrelaçamento, só com o filtro 0 (o que o gerador escreve). */
function decode(png: Buffer): { width: number; height: number; pixels: Buffer } {
  const parts = chunks(png);
  const header = parts[0]?.data ?? Buffer.alloc(0);
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const raw = inflateSync(Buffer.concat(parts.filter((part) => part.type === "IDAT").map((part) => part.data)));
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y += 1) {
    const start = y * (width * 4 + 1);
    expect(raw[start]).toBe(0);
    rows.push(raw.subarray(start + 1, start + 1 + width * 4));
  }
  return { width, height, pixels: Buffer.concat(rows) };
}

const pixel = (pixels: Uint8Array, size: number, x: number, y: number): number[] => [...pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];

describe("o CRC32 do script é o do PNG (ISO 3309)", () => {
  test.each([[""], ["IEND"], ["123456789"], ["Trampo"]])("igual ao do zlib do Node: %j", (text) => {
    expect(crc32(Buffer.from(text, "latin1"))).toBe(nodeCrc32(Buffer.from(text, "latin1")));
  });

  test("o vetor de verificação: 123456789 dá 0xCBF43926", () => {
    expect(crc32(Buffer.from("123456789", "latin1"))).toBe(0xcbf43926);
  });
});

describe("os tamanhos e a grade", () => {
  test("os quatro tamanhos da loja, nesta ordem e congelados", () => {
    expect(ICON_SIZES).toEqual([16, 32, 48, 128]);
    expect(Object.isFrozen(ICON_SIZES)).toBe(true);
  });

  test.each([16, 32, 48, 128])("%i px: RGBA do tamanho certo, os cantos transparentes, o fundo e a letra opacos", (size) => {
    const pixels = iconPixels(size);
    expect(pixels.length).toBe(size * size * 4);
    const corners: readonly (readonly [number, number])[] = [[0, 0], [size - 1, 0], [0, size - 1], [size - 1, size - 1]];
    for (const [x, y] of corners) expect(pixel(pixels, size, x, y)[3]).toBe(0);
    // O centro da barra do T é branco; logo abaixo da barra, ao lado da haste, é o fundo.
    expect(pixel(pixels, size, Math.floor(size / 2), Math.floor(size * 0.3))).toEqual([255, 255, 255, 255]);
    const background = pixel(pixels, size, Math.floor(size * 0.28), Math.floor(size * 0.6));
    expect(background[3]).toBe(255);
    expect(background).not.toEqual([255, 255, 255, 255]);
    // Só duas cores opacas e o transparente: nada de antisserrilhado que dependa de ponto flutuante de outra máquina.
    const colors = new Set<string>();
    for (let index = 0; index < pixels.length; index += 4) colors.add(pixels.subarray(index, index + 4).join(","));
    expect(colors.size).toBe(3);
  });

  test("tamanho fora da lista lança", () => {
    expect(() => iconPixels(0)).toThrow();
    expect(() => iconPixels(1.5)).toThrow();
    expect(() => iconPixels(512)).toThrow();
  });
});

describe("o PNG", () => {
  test.each([16, 32, 48, 128])("%i px: assinatura, IHDR, IDAT e IEND com CRC certo; os pixels voltam iguais", (size) => {
    const png = encodePng(size, iconPixels(size));
    expect([...png.subarray(0, 8)]).toEqual(SIGNATURE);
    const parts = chunks(png);
    expect(parts.map((part) => part.type)).toEqual(["IHDR", "IDAT", "IEND"]);
    expect(parts.every((part) => part.crcOk)).toBe(true);
    // Largura, altura, 8 bits, RGBA (6), deflate, filtro adaptativo padrão e sem entrelaçamento.
    expect([...(parts[0]?.data ?? [])]).toEqual([0, 0, 0, size, 0, 0, 0, size, 8, 6, 0, 0, 0]);
    expect(parts[2]?.data.length).toBe(0);
    const decoded = decode(png);
    expect([decoded.width, decoded.height]).toEqual([size, size]);
    expect(decoded.pixels.equals(Buffer.from(iconPixels(size)))).toBe(true);
  });

  test("determinístico: duas codificações dão os mesmos bytes", () => {
    for (const size of ICON_SIZES) expect(encodePng(size, iconPixels(size)).equals(encodePng(size, iconPixels(size)))).toBe(true);
  });

  test("pixels do tamanho errado lançam", () => {
    expect(() => encodePng(16, new Uint8Array(10))).toThrow();
  });
});

describe("os ícones versionados e o executável", () => {
  test.each([16, 32, 48, 128])("public/icon/%i.png tem os pixels do gerador", (size) => {
    const png = readFileSync(new URL(`../public/icon/${size}.png`, import.meta.url));
    expect(chunks(png).every((part) => part.crcOk)).toBe(true);
    const decoded = decode(png);
    expect([decoded.width, decoded.height]).toEqual([size, size]);
    expect(decoded.pixels.equals(Buffer.from(iconPixels(size)))).toBe(true);
  });

  test("o executável roda direto no Node e grava os quatro arquivos, iguais aos do gerador", () => {
    const script = fileURLToPath(new URL("../store/make-icons.ts", import.meta.url));
    const output = execFileSync(process.execPath, [script, work], { encoding: "utf8" });
    expect(output).toBe("ícones: 16, 32, 48, 128\n");
    for (const size of ICON_SIZES) expect(readFileSync(join(work, `${size}.png`)).equals(encodePng(size, iconPixels(size)))).toBe(true);
  });
});
