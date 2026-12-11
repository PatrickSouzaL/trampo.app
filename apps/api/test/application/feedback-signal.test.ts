// F1-OBS-04 fatia 1 (ADR-031 §7.11; condições O2 e O4 do [APPSEC]): a meta do sinal de "discordo" é só a plataforma
// do relatório e a versão do prompt que a API usou (ou `nenhum` nos caminhos sem LLM), em listas fechadas; o TTL é a
// retenção de 90 dias do contrato. O valor lido do Upstash é dado hostil: só a forma exata vira meta, o resto é nulo
// (o `sem_meta` do evento).
import { PlatformSchema, type AnalysisReport } from "@trampo/contracts";
import { ANALYSES_RETENTION_DAYS } from "@trampo/contracts/limits";
import { beforeAll, describe, expect, test } from "vitest";

import {
  EXTRACTION_PROMPT_VERSION,
  FEEDBACK_NO_META,
  FEEDBACK_PROMPT_VERSIONS,
  FEEDBACK_SIGNAL_POLICY,
  FeedbackMetaSchema,
  extractorVersionTag,
  feedbackMetaOf,
  parseFeedbackMeta,
  promptOfExtractorVersion,
} from "../../src/application/index.js";
import { criteria } from "../domain/fakes/scoring-fixtures.js";
import { JobHarness, request as jobRequest } from "./fakes/analyze-job-harness.js";

const tag = (prompt: string): string =>
  extractorVersionTag({ prompt, normalizer: "n1", selector: "sel1", guard: "g4", budgetChars: 6_000 });

let deterministic: AnalysisReport;
beforeAll(async () => {
  deterministic = (await new JobHarness({ groq: null }).analyze(jobRequest(), criteria())).report;
});

const withVersion = (extractorVersion: string | null, platform: AnalysisReport["platform"] = "linkedin"): AnalysisReport => ({
  ...deterministic,
  platform,
  meta: { ...deterministic.meta, extractorVersion },
});

describe("política e listas fechadas (O2 e O4)", () => {
  test("o TTL é a retenção do contrato (90 dias em segundos) e o prazo é o dos guardas do Redis, congelados", () => {
    // F1-OBS-02: a ligação análise → vaga por 24 h, o conjunto pelo TTL do cache (10 dias) e o limiar de 3 usuários.
    expect(FEEDBACK_SIGNAL_POLICY).toEqual({ ttlSeconds: 7_776_000, timeoutMs: 250, cacheLinkTtlSeconds: 86_400, flaggedTtlSeconds: 864_000, invalidationVoters: 3 });
    expect(FEEDBACK_SIGNAL_POLICY.ttlSeconds).toBe(ANALYSES_RETENTION_DAYS * 86_400);
    expect(Object.isFrozen(FEEDBACK_SIGNAL_POLICY)).toBe(true);
  });

  test("as versões aceitas são as do código e `nenhum`; o rótulo da ausência é `sem_meta`", () => {
    expect(FEEDBACK_PROMPT_VERSIONS).toEqual(["p4", "p3", "nenhum"]);
    expect(Object.isFrozen(FEEDBACK_PROMPT_VERSIONS)).toBe(true);
    expect(FEEDBACK_NO_META).toBe("sem_meta");
    // A versão do prompt de produção precisa estar na lista: sem isso, toda meta gravada seria `sem_meta`.
    expect(FEEDBACK_PROMPT_VERSIONS).toContain(EXTRACTION_PROMPT_VERSION);
  });

  test("o schema da meta é estrito, com o enum da plataforma do contrato e as versões aceitas", () => {
    for (const platform of PlatformSchema.options) {
      expect(FeedbackMetaSchema.parse({ platform, prompt: "p3" })).toEqual({ platform, prompt: "p3" });
      // J-10 (ADR-035 §9): o p3 segue aceito pelos 90 dias do histórico; o p4 é o de produção.
      expect(FeedbackMetaSchema.parse({ platform, prompt: "p4" })).toEqual({ platform, prompt: "p4" });
    }
    expect(FeedbackMetaSchema.safeParse({ platform: "linkedin", prompt: "p3", extra: 1 }).success).toBe(false);
    expect(FeedbackMetaSchema.safeParse({ platform: FEEDBACK_NO_META, prompt: "p3" }).success).toBe(false);
    expect(FeedbackMetaSchema.safeParse({ platform: "linkedin", prompt: FEEDBACK_NO_META }).success).toBe(false);
  });
});

describe("a versão do prompt dentro da tag do extrator", () => {
  test.each(["p3", "p0", "p12"])("ida e volta pela extractorVersionTag: %s", (prompt) => {
    expect(promptOfExtractorVersion(tag(prompt))).toBe(prompt);
  });

  test.each(["", "p3", "jf-", "jf-p3", "xjf-p3-s1-n1", "jf-P3-s1-n1-sel1-g4-b6000", "jf--s1-n1-sel1-g4-b6000"])("fora da forma (%j): nulo", (value) => {
    expect(promptOfExtractorVersion(value)).toBeNull();
  });
});

describe("feedbackMetaOf: só a plataforma do relatório e a versão que a API usou", () => {
  test("caminho com LLM (a tag do extrator): a plataforma e a versão do prompt", () => {
    expect(feedbackMetaOf(withVersion(tag("p3"), "gupy"))).toStrictEqual({ platform: "gupy", prompt: "p3" });
  });

  test("caminho sem LLM (a tag nula): `nenhum`", () => {
    expect(deterministic.meta.extractorVersion).toBeNull();
    expect(feedbackMetaOf(withVersion(null, "texto_colado"))).toStrictEqual({ platform: "texto_colado", prompt: "nenhum" });
  });

  test.each([["versão fora da lista", tag("p9")], ["tag fora da forma", "outra-coisa"]])("%s: nada a gravar", (_name, version) => {
    expect(feedbackMetaOf(withVersion(version))).toBeNull();
  });
});

describe("parseFeedbackMeta: o valor do Upstash é dado hostil (O2)", () => {
  test("a forma exata vira a meta", () => {
    expect(parseFeedbackMeta('{"platform":"solides","prompt":"nenhum"}')).toStrictEqual({ platform: "solides", prompt: "nenhum" });
  });

  test.each<[string, unknown]>([
    ["nulo (chave ausente ou leitura que falhou)", null],
    ["não é texto", 42],
    ["JSON inválido", "{platform"],
    ["JSON que não é objeto", '"linkedin"'],
    ["plataforma forjada", '{"platform":"twitter","prompt":"p3"}'],
    ["versão forjada", '{"platform":"linkedin","prompt":"p9"}'],
    ["o rótulo da ausência como valor", '{"platform":"sem_meta","prompt":"sem_meta"}'],
    ["chave a mais (um identificador)", '{"platform":"linkedin","prompt":"p3","sub":"6f0c2a4e-1b3d-4c5e-8f70-9a1b2c3d4e5f"}'],
    ["chave faltando", '{"platform":"linkedin"}'],
    ["__proto__", '{"__proto__":{"platform":"linkedin"},"platform":"linkedin","prompt":"p3"}'],
  ])("%s: nulo", (_name, raw) => {
    expect(parseFeedbackMeta(raw)).toBeNull();
  });
});
