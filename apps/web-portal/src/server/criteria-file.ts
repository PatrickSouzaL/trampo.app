// O arquivo dos critérios (ADR-028 §4.8): o que "Baixar critérios" escreve e o que "Carregar de um arquivo" lê. O arquivo
// que chega é entrada hostil: `multipart/form-data` com um campo só, a leitura para no teto antes de qualquer análise, e
// só passa o documento inteiro do `UserCriteriaSchema`. O nome do arquivo e o tipo declarado são ignorados, e nada do
// conteúdo vai a mensagem ou log.
import { HTTP_BODY_MAX_BYTES } from "@trampo/contracts/limits";
import { UserCriteriaSchema, type UserCriteria } from "@trampo/contracts/user-criteria";

import { decodeUtf8, parseJson, readCapped } from "./http";

export const CRITERIA_FILE_POLICY = Object.freeze({
  field: "arquivo",
  filename: "trampo-criterios.json",
  /** O teto do corpo inteiro, com o envelope do formulário. O maior documento do contrato tem 12 KiB. */
  maxBytes: HTTP_BODY_MAX_BYTES,
  downloadPath: "/conta/criterios/baixar",
  uploadPath: "/conta/criterios/carregar",
});

const MULTIPART = /^multipart\/form-data\s*;/i;

export function criteriaFileText(criteria: UserCriteria): string {
  return `${JSON.stringify(criteria, null, 2)}\n`;
}

/** Os critérios do arquivo, ou `null` em qualquer desvio, sem dizer qual. */
export async function readCriteriaFile(contentType: string | null, body: ReadableStream<Uint8Array> | null): Promise<UserCriteria | null> {
  if (contentType === null || !MULTIPART.test(contentType) || body === null) return null;
  try {
    const bytes = await readCapped(body, CRITERIA_FILE_POLICY.maxBytes);
    if (bytes === null) return null;
    // Só daqui em diante algo é analisado, e sempre sobre no máximo 64 KiB já lidos.
    const fields = [...(await new Response(Buffer.from(bytes), { headers: { "content-type": contentType } }).formData())];
    const [name, file] = fields[0] ?? [];
    if (fields.length !== 1 || name !== CRITERIA_FILE_POLICY.field || !(file instanceof File)) return null;
    const text = decodeUtf8(new Uint8Array(await file.arrayBuffer()));
    const parsed = UserCriteriaSchema.safeParse(text === null ? undefined : parseJson(text));
    return parsed.success ? parsed.data : null;
  } catch {
    // A conexão que caiu no meio do corpo ou o envelope malformado.
    return null;
  }
}
