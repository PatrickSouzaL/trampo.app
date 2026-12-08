// F1-LLM-WAI-01 (ADR-020 §11, spike-metrics §2.12): o diagnóstico offline de um cassete do gate, sem rede e sem cota.
//   S1_MODE=cassette-diag [S1_CASSETTE=<arquivo de evals/gate/cassettes>] pnpm --filter @trampo/evals spike:s1 --silent=false
// Cruza, por campo, a forma no schema enviado ao provedor com a omissão na saída aceita (o campo vazio ou nulo, com valor
// no gabarito) e com o tamanho do texto (a metade mais curta contra a mais longa). Na versão 2 do cassete, cruza também
// a omissão com os contadores da guarda (H1: o g3 tirou um valor fora do enum) e resume os tokens de saída (o teto de
// 600 da Workers AI). Só nomes de campo e números saem; nenhum texto de vaga nem valor extraído. O controle positivo
// roda antes: o gabarito não omite nada, e um campo apagado à mão aparece omitido em todos os casos com valor.
// A linha de base do gate não muda (nada aqui entra no CI: o arquivo fica fora do include do pacote).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JobFactsSchema, type JobFacts } from "@trampo/contracts";
import { describe, expect, it } from "vitest";
import { EXTRACTION_RESPONSE_SCHEMA } from "../../../apps/api/src/application/llm/extraction-prompt.js";
import {
  EXTRACTION_PROMPT_VERSION,
  JOB_TEXT_NORMALIZER_VERSION,
  LLM_OUTPUT_GUARD_VERSION,
  RELEVANT_SECTION_SELECTOR_VERSION,
  createEvalFunnel,
} from "../../../apps/api/src/evals/index.js";
import { CassetteSchema, RECORDED_SOURCES, cassetteFileName, gabaritoCassette, sha256Hex, type Cassette, type CassetteVersions } from "../../src/gate/cassette.js";
import { gateCasesFrom, requestOf, type GateCaseInput } from "../../src/gate/run-gate.js";
import { loadCases } from "../../src/load-cases.js";

const mode = process.env["S1_MODE"] ?? "plan";
const ROOT = join(import.meta.dirname, "..", "..");
const FIELDS = (Object.keys(JobFactsSchema.shape) as (keyof JobFacts)[]).filter((f) => f !== "extractionConfidence");

type Entry = Cassette["entries"][number];

export interface FieldRow {
  readonly field: string;
  readonly shape: string;
  /** Casos com valor no gabarito e saída aceita. */
  readonly withValue: number;
  readonly omitted: number;
  readonly omittedShortHalf: number;
  readonly omittedLongHalf: number;
  /** Só na versão 2: omitidos numa saída em que o g3 tirou algum valor fora do enum. */
  readonly omittedWithOffEnum: number | null;
}

const isEmpty = (v: unknown): boolean => v === null || v === undefined || (Array.isArray(v) && v.length === 0);

/** A forma do campo no schema enviado (o mesmo para os dois provedores), sem nenhum valor do enum. */
export function shapeOf(node: unknown): string {
  const n = node as { anyOf?: unknown[]; type?: string; items?: { enum?: unknown[] }; minItems?: number; maxItems?: number; enum?: unknown[]; maxLength?: number; properties?: object };
  if (Array.isArray(n.anyOf)) return `anyOf(${n.anyOf.map(shapeOf).join("|")})`;
  if (n.type === "array") {
    const inner = Array.isArray(n.items?.enum) ? `enum ${n.items.enum.length}` : shapeOf(n.items);
    return `array[${n.minItems ?? 0}..${n.maxItems ?? "-"}](${inner})`;
  }
  if (n.type === "object") return `object{${Object.keys(n.properties ?? {}).length}}`;
  if (n.type === "string") return `string${Array.isArray(n.enum) ? "(enum)" : ""}${n.maxLength === undefined ? "" : `(max ${n.maxLength})`}`;
  return String(n.type);
}

/** O cruzamento do §2.12 para as entradas de um cassete. `lengths` é o tamanho do texto de cada caso, em code points. */
export function diagnose(entries: readonly Entry[], cases: readonly GateCaseInput[], lengths: ReadonlyMap<string, number>): FieldRow[] {
  const expected = new Map(cases.map((c) => [c.id, c.expected as Record<string, unknown>]));
  const accepted = entries.filter((e): e is Entry & { facts: JobFacts } => e.facts !== null);
  const byLength = [...accepted].sort((a, b) => (lengths.get(a.caseId) ?? 0) - (lengths.get(b.caseId) ?? 0));
  const short = new Set(byLength.slice(0, Math.floor(byLength.length / 2)).map((e) => e.caseId));
  const v2 = accepted.some((e) => "diagnostics" in e);
  const properties = (EXTRACTION_RESPONSE_SCHEMA["properties"] ?? {}) as Record<string, unknown>;
  return FIELDS.map((field) => {
    let withValue = 0;
    let omitted = 0;
    let omittedShortHalf = 0;
    let omittedWithOffEnum = 0;
    for (const entry of accepted) {
      if (isEmpty(expected.get(entry.caseId)?.[field])) continue;
      withValue += 1;
      if (!isEmpty(entry.facts[field])) continue;
      omitted += 1;
      if (short.has(entry.caseId)) omittedShortHalf += 1;
      if ("diagnostics" in entry && (entry.diagnostics?.offEnumItemsRemoved ?? 0) > 0) omittedWithOffEnum += 1;
    }
    return { field, shape: shapeOf(properties[field]), withValue, omitted, omittedShortHalf, omittedLongHalf: omitted - omittedShortHalf, omittedWithOffEnum: v2 ? omittedWithOffEnum : null };
  });
}

/** Só na versão 2: a soma de cada contador e os tokens de saída (mediana e máximo). */
export function diagnosticsSummary(entries: readonly Entry[]): string | null {
  const diags = entries.flatMap((e) => ("diagnostics" in e && e.diagnostics !== null ? [e.diagnostics] : []));
  if (diags.length === 0) return null;
  const sum = (k: "offEnumItemsRemoved" | "absentValuesNormalized" | "stackOverlapsResolved") => diags.reduce((s, d) => s + d[k], 0);
  const tokens = diags.map((d) => d.outputTokens).sort((a, b) => a - b);
  return [
    `saídas com diagnóstico: ${diags.length}`,
    `fora do enum: ${sum("offEnumItemsRemoved")} (em ${diags.filter((d) => d.offEnumItemsRemoved > 0).length} saídas)`,
    `ausência normalizada: ${sum("absentValuesNormalized")}`,
    `sobreposição de stack: ${sum("stackOverlapsResolved")}`,
    `tokens de saída: mediana ${tokens[Math.floor(tokens.length / 2)] ?? 0}, máximo ${tokens.at(-1) ?? 0}`,
  ].join("; ");
}

describe.runIf(mode === "cassette-diag")("F1-LLM-WAI-01: diagnóstico offline de um cassete (sem rede, sem cota)", () => {
  it("o cruzamento do §2.12, com o controle positivo antes", () => {
    const cases = gateCasesFrom(loadCases(join(ROOT, "golden", "cases")).cases);
    const funnel = createEvalFunnel([]);
    const lengths = new Map(cases.map((c) => [c.id, [...c.text].length]));
    const payloads = new Map(cases.map((c) => [c.id, sha256Hex(funnel.payloadOf(requestOf(c, "aprofundada")))]));
    const versions: CassetteVersions = {
      normalizer: JOB_TEXT_NORMALIZER_VERSION,
      selector: RELEVANT_SECTION_SELECTOR_VERSION,
      prompt: EXTRACTION_PROMPT_VERSION,
      guard: LLM_OUTPUT_GUARD_VERSION,
    };

    // Controle positivo: o gabarito não omite nada; o título apagado em toda saída aparece omitido em todos os casos com valor.
    const gabarito = gabaritoCassette(cases, payloads, versions);
    expect(diagnose(gabarito.entries, cases, lengths).every((row) => row.omitted === 0)).toBe(true);
    const blanked = gabarito.entries.map((e) => (e.facts === null ? e : { ...e, facts: { ...e.facts, title: null } }));
    const titleRow = diagnose(blanked, cases, lengths).find((row) => row.field === "title");
    expect(titleRow?.withValue).toBeGreaterThan(0);
    expect(titleRow?.omitted).toBe(titleRow?.withValue);
    console.log("controle positivo: ok (o gabarito sem omissão; o título apagado acusado em todos os casos com valor)");

    const file = process.env["S1_CASSETTE"] ?? cassetteFileName(RECORDED_SOURCES[1] as (typeof RECORDED_SOURCES)[number]);
    const cassette = CassetteSchema.parse(JSON.parse(readFileSync(join(ROOT, "gate", "cassettes", file), "utf8")));
    const accepted = cassette.entries.filter((e) => e.facts !== null).length;
    console.log(`cassete ${file}: versão ${cassette.cassetteSchemaVersion}, ${accepted}/${cassette.entries.length} saídas aceitas`);
    console.log(`ordem das propriedades no schema: ${Object.keys((EXTRACTION_RESPONSE_SCHEMA["properties"] ?? {}) as object).join(", ")}`);
    console.log("campo | forma no schema | omitido/com valor | metade curta | metade longa | omitido com fora do enum");
    for (const row of diagnose(cassette.entries, cases, lengths)) {
      console.log(`${row.field} | ${row.shape} | ${row.omitted}/${row.withValue} | ${row.omittedShortHalf} | ${row.omittedLongHalf} | ${row.omittedWithOffEnum ?? "-"}`);
    }
    console.log(diagnosticsSummary(cassette.entries) ?? "versão 1: sem os contadores da guarda nem os tokens (a próxima gravação traz)");
  });
});
