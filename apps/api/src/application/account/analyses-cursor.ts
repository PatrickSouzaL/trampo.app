// O cursor do histórico no portal (ADR-031 §7.9 D9.2; condições H2 e H3). Opaco para o portal: o base64url do JSON
// `[chave crua, id]`, sem preenchimento. Decodificar confere a forma exata antes de qualquer leitura: a data crua do
// Postgres (microssegundos e fuso, sem aspas, vírgula nem parênteses, porque ela vai para o filtro `or` do PostgREST) e
// o UUID; e só a codificação canônica vale (um par, um cursor). Sem assinatura: toda leitura filtra pelo dono do JWT, e
// o cursor só posiciona a janela dentro das linhas dele (o T38 fica fechado sem um anel de chave novo).
import { AccountAnalysesCursorSchema } from "@trampo/contracts/account";
import { z } from "zod";

import type { AnalysesCursor } from "../ports/account-store.js";

/** O `timestamptz` como o PostgREST o escreve: segundos, de 0 a 6 casas e o fuso numérico. */
export const RAW_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?[+-]\d{2}:\d{2}$/;

const PairSchema = z.tuple([z.string().regex(RAW_TIMESTAMP), z.uuid()]);

function toBase64Url(text: string): string {
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replace(/={1,2}$/, "");
}

/** O par vira o texto opaco. O par já veio conferido (a linha do banco passou pelo schema). */
export function encodeAnalysesCursor(cursor: AnalysesCursor): string {
  return toBase64Url(JSON.stringify([cursor.key, cursor.id]));
}

/** O texto opaco vira o par, ou `null` fora da forma exata (H2). */
export function decodeAnalysesCursor(text: string): AnalysesCursor | null {
  if (!AccountAnalysesCursorSchema.safeParse(text).success) return null;
  let json: unknown;
  try {
    json = JSON.parse(atob(text.replaceAll("-", "+").replaceAll("_", "/")));
  } catch {
    return null;
  }
  const pair = PairSchema.safeParse(json);
  if (!pair.success) return null;
  const cursor = { key: pair.data[0], id: pair.data[1] };
  // Só a forma canônica: o mesmo par com outros espaços ou outro preenchimento não é outro cursor.
  return encodeAnalysesCursor(cursor) === text ? cursor : null;
}
