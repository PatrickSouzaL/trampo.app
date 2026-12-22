// Os modelos prontos e a contagem dos critérios que valem na nota (sessão 59; ADR-028 §4.7). Tudo no servidor e sobre os
// valores do formulário: um modelo é só um rascunho na tela, e nada se grava sem o "Salvar critérios".
import { FORM_OPTIONS, type CriteriaField, type FormValues } from "./criteria-form";

/** Os campos do contrato que são um critério da nota (as observações nunca são). */
export type ScoredField = Exclude<CriteriaField, "notes" | "criterios">;

const at = (values: FormValues, name: string): string => values[name]?.[0] ?? "";
const importance = (values: FormValues, name: string): boolean => !["", "ignorar"].includes(at(values, `${name}.importance`));
const enabled = (values: FormValues, name: string): boolean => at(values, `${name}.enabled`) === "on" && importance(values, name);
const filled = (values: FormValues, name: string): boolean => at(values, name).trim() !== "";

/**
 * Os critérios que mexem na nota, pela mesma regra do motor (ADR-002 §4.2): a importância fora de "ignorar", a seção
 * opcional ligada, alguma tecnologia listada (as desejáveis só com peso) e algum sinal que tira pontos ou elimina. O sinal
 * "só alertar" não muda a nota.
 */
export function activeCriteria(values: FormValues): ScoredField[] {
  const active: Readonly<Record<ScoredField, boolean>> = {
    workModel: importance(values, "workModel"),
    seniority: importance(values, "seniority"),
    contractType: importance(values, "contractType"),
    salary: enabled(values, "salary"),
    location: enabled(values, "location"),
    stack: filled(values, "stack.mustHave") || filled(values, "stack.dealBreakers") || (filled(values, "stack.niceToHave") && at(values, "stack.niceToHaveWeight") !== "0"),
    languages: enabled(values, "languages"),
    benefits: enabled(values, "benefits"),
    redFlagTolerance: FORM_OPTIONS.signals.some((signal) => ["penalizar", "eliminatorio"].includes(at(values, `redFlagTolerance.${signal}`))),
  };
  return (Object.keys(active) as ScoredField[]).filter((field) => active[field]);
}

/** Quantos critérios existem. */
export const SCORED_FIELDS_TOTAL = 9;

export const CRITERIA_MODELS = Object.freeze({
  ti: {
    label: "TI e Desenvolvimento",
    values: {
      "workModel.accepted": ["remoto", "hibrido"],
      "workModel.importance": ["ponderado_4"],
      "contractType.accepted": ["clt", "pj"],
      "contractType.importance": ["ponderado_3"],
      "stack.niceToHave": ["Git\nSQL\nDocker\nCI/CD"],
      "stack.niceToHaveWeight": ["3"],
      "redFlagTolerance.escopo_excessivo": ["penalizar"],
      "redFlagTolerance.sobreaviso_nao_remunerado": ["penalizar"],
      "redFlagTolerance.teste_tecnico_longo": ["penalizar"],
    },
  },
  suporte: {
    label: "Suporte e Infraestrutura",
    values: {
      "workModel.accepted": ["remoto", "hibrido"],
      "workModel.importance": ["ponderado_2"],
      "contractType.accepted": ["clt"],
      "contractType.importance": ["ponderado_4"],
      "stack.niceToHave": ["Windows Server\nActive Directory\nLinux\nRedes"],
      "stack.niceToHaveWeight": ["3"],
      "redFlagTolerance.sobreaviso_nao_remunerado": ["penalizar"],
      "redFlagTolerance.multiplas_funcoes": ["penalizar"],
    },
  },
  geral: {
    label: "Vaga Geral",
    values: {
      "workModel.accepted": ["remoto", "hibrido"],
      "workModel.importance": ["ponderado_3"],
      "contractType.accepted": ["clt"],
      "contractType.importance": ["ponderado_3"],
      "benefits.enabled": ["on"],
      "benefits.desired": ["plano_saude", "vale_refeicao"],
      "benefits.importance": ["ponderado_2"],
      "redFlagTolerance.salario_omitido": ["penalizar"],
      "redFlagTolerance.pressao_excessiva": ["penalizar"],
    },
  },
} satisfies Record<string, { readonly label: string; readonly values: FormValues }>);
export type CriteriaModel = keyof typeof CRITERIA_MODELS;
export const CRITERIA_MODEL_IDS = Object.keys(CRITERIA_MODELS) as readonly CriteriaModel[];

/** O `?modelo=` da página: só escolhe um item da lista fechada. */
export function parseCriteriaModel(value: unknown): CriteriaModel | null {
  return CRITERIA_MODEL_IDS.find((id) => id === value) ?? null;
}

/** O modelo por cima do que a pessoa já tinha: a pretensão, a localização e o resto que ele não traz continuam. */
export function applyCriteriaModel(values: FormValues, model: CriteriaModel): FormValues {
  return { ...values, ...CRITERIA_MODELS[model].values };
}
