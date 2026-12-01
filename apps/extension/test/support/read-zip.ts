// Leitor mínimo de zip para os testes do pacote da loja (PRE-LOJA-01): o diretório central, cada entrada pelo
// cabeçalho local e o deflate desfeito. Confere o CRC de cada arquivo.
import { crc32, inflateRawSync } from "node:zlib";

export interface ZipEntry {
  readonly bytes: Buffer;
  readonly dosDate: number;
  readonly dosTime: number;
  readonly flags: number;
}

export function readZip(zip: Buffer): Map<string, ZipEntry> {
  const endAt = zip.length - 22;
  if (zip.readUInt32LE(endAt) !== 0x06054b50) throw new Error("zip sem o fim do diretório central");
  const count = zip.readUInt16LE(endAt + 10);
  let at = zip.readUInt32LE(endAt + 16);
  const out = new Map<string, ZipEntry>();
  for (let index = 0; index < count; index += 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("entrada do diretório central fora da forma");
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    const local = zip.readUInt32LE(at + 42);
    const size = zip.readUInt32LE(at + 20);
    const dataAt = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const bytes = inflateRawSync(zip.subarray(dataAt, dataAt + size));
    if (crc32(bytes) !== zip.readUInt32LE(at + 16)) throw new Error(`CRC diverge: ${name}`);
    out.set(name, { bytes, dosDate: zip.readUInt16LE(at + 14), dosTime: zip.readUInt16LE(at + 12), flags: zip.readUInt16LE(at + 8) });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return out;
}
