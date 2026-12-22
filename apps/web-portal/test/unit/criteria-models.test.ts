// Os modelos prontos e a contagem dos critérios ativos (ADR-028 §4.7).
import { describe, expect, it } from "vitest";

import { CRITERIA_FIELDS, FIELD_ORDER, checkFormPairs, criteriaToForm, defaultFormValues, formPairs, formToCriteria, type FormValues } from "../../src/server/criteria-form";
import { CRITERIA_MODELS, CRITERIA_MODEL_IDS, SCORED_FIELDS_TOTAL, activeCriteria, applyCriteriaModel, parseCriteriaModel } from "../../src/server/criteria-models";
import { fullCriteria } from "../support/criteria-fixtures";

const without = (values: FormValues): FormValues => ({ ...defaultFormValues(), ...values });

describe("activeCriteria", () => {
  it("os padrões não contam nada: os sinais só alertam", () => {
    expect(activeCriteria(defaultFormValues())).toEqual([]);
    expect(activeCriteria({})).toEqual([]);
  });

  it("os critérios completos: tudo menos os benefícios, que estão em ignorar", () => {
    expect(activeCriteria(criteriaToForm(fullCriteria()))).toEqual(["workModel", "seniority", "contractType", "salary", "location", "stack", "languages", "redFlagTolerance"]);
    expect(SCORED_FIELDS_TOTAL).toBe(CRITERIA_FIELDS.filter((field) => field !== "notes" && field !== "criterios").length);
  });

  it.each<[string, FormValues, string[]]>([
    ["a seção desligada com importância", { "salary.importance": ["eliminatorio"] }, []],
    ["a seção ligada em ignorar", { "salary.enabled": ["on"], "salary.importance": ["ignorar"] }, []],
    ["a seção ligada e com peso", { "benefits.enabled": ["on"], "benefits.importance": ["ponderado_1"] }, ["benefits"]],
    ["tecnologia obrigatória", { "stack.mustHave": ["Go"] }, ["stack"]],
    ["tecnologia eliminatória", { "stack.dealBreakers": ["COBOL"] }, ["stack"]],
    ["tecnologia desejável com peso", { "stack.niceToHave": ["Go"], "stack.niceToHaveWeight": ["1"] }, ["stack"]],
    ["tecnologia desejável sem peso", { "stack.niceToHave": ["Go"], "stack.niceToHaveWeight": ["0"] }, []],
    ["só espaços na lista", { "stack.mustHave": [" \n "] }, []],
    ["sinal que tira pontos", { "redFlagTolerance.linguagem_vaga": ["penalizar"] }, ["redFlagTolerance"]],
    ["sinal que elimina", { "redFlagTolerance.linguagem_vaga": ["eliminatorio"] }, ["redFlagTolerance"]],
  ])("%s", (_name, values, expected) => {
    expect(activeCriteria(without(values))).toEqual(expected);
  });
});

describe("os modelos", () => {
  it("só um id da lista escolhe um modelo", () => {
    expect(CRITERIA_MODEL_IDS.map(parseCriteriaModel)).toEqual(["ti", "suporte", "geral"]);
    for (const bad of [undefined, null, "", "TI", "toString", "__proto__", ["ti"], 0]) expect(parseCriteriaModel(bad)).toBeNull();
  });

  it.each(CRITERIA_MODEL_IDS)("%s: só campos do formulário, passa pelo contrato inteiro e tem ao menos três critérios ativos", (id) => {
    for (const name of Object.keys(CRITERIA_MODELS[id].values)) expect(FIELD_ORDER).toContain(name);
    const values = applyCriteriaModel(defaultFormValues(), id);
    const checked = checkFormPairs(formPairs(values));
    expect(checked).not.toBeNull();
    const parsed = formToCriteria(checked as FormValues);
    expect(parsed.ok).toBe(true);
    // O que o formulário mostra é o que se grava: a ida e a volta dão os mesmos valores.
    expect(parsed.ok && criteriaToForm(parsed.criteria)).toEqual(values);
    expect(activeCriteria(values).length).toBeGreaterThanOrEqual(3);
  });

  it("a pretensão, a localização, os idiomas e as observações de quem já salvou continuam", () => {
    const saved = criteriaToForm(fullCriteria());
    for (const id of CRITERIA_MODEL_IDS) {
      const values = applyCriteriaModel(saved, id);
      for (const name of FIELD_ORDER.filter((field) => /^(salary|location|languages|seniority|notes)/.test(field))) expect(values[name], `${id} ${name}`).toEqual(saved[name]);
      expect(values["stack.mustHave"]).toEqual(saved["stack.mustHave"]);
    }
  });
});
