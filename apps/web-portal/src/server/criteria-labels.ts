// Rótulos fixos do formulário de critérios (ADR-028 D5 e D7): um título por campo do contrato e um texto por opção dos
// enums fechados. O tipo exige um rótulo para cada opção: um enum novo no contrato derruba o typecheck e o teste.
import type { CriteriaField, FORM_OPTIONS } from "./criteria-form";

type Labels<K extends keyof typeof FORM_OPTIONS> = Readonly<Record<(typeof FORM_OPTIONS)[K][number], string>>;

export const FIELD_LABELS: Readonly<Record<CriteriaField, string>> = Object.freeze({
  workModel: "Modelo de trabalho",
  seniority: "Senioridade",
  contractType: "Tipo de contrato",
  salary: "Pretensão salarial",
  location: "Localização (vagas híbridas ou presenciais)",
  stack: "Tecnologias",
  languages: "Idiomas",
  benefits: "Benefícios",
  redFlagTolerance: "Sinais de alerta da vaga",
  notes: "Observações (não entram na nota)",
  criterios: "Critérios",
});

export const OPTION_LABELS: {
  readonly [K in Exclude<keyof typeof FORM_OPTIONS, "ufs" | "niceToHaveWeight" | "importance">]: Labels<K>;
} & { readonly importance: Readonly<Record<string, string>> } = Object.freeze({
  workModel: { remoto: "Remoto", hibrido: "Híbrido", presencial: "Presencial" },
  seniority: { estagio: "Estágio", junior: "Júnior", pleno: "Pleno", senior: "Sênior", especialista: "Especialista", lideranca: "Liderança" },
  contractType: { clt: "CLT", pj: "PJ", cooperado: "Cooperado", estagio: "Estágio", temporario: "Temporário" },
  currency: { BRL: "Real (BRL)", USD: "Dólar (USD)", EUR: "Euro (EUR)", ARS: "Peso argentino (ARS)" },
  period: { hora: "por hora", mes: "por mês", ano: "por ano" },
  benefits: {
    plano_saude: "Plano de saúde",
    plano_odontologico: "Plano odontológico",
    vale_refeicao: "Vale-refeição",
    vale_alimentacao: "Vale-alimentação",
    auxilio_home_office: "Auxílio home office",
    auxilio_educacao: "Auxílio educação",
    bem_estar_academia: "Bem-estar ou academia",
    plr_bonus: "PLR ou bônus",
    participacao_societaria: "Participação societária",
    previdencia_privada: "Previdência privada",
    seguro_vida: "Seguro de vida",
    auxilio_creche: "Auxílio creche",
    horario_flexivel: "Horário flexível",
    folga_aniversario: "Folga no aniversário",
    outro: "Outro",
  },
  languages: {
    ingles: "Inglês",
    espanhol: "Espanhol",
    frances: "Francês",
    alemao: "Alemão",
    italiano: "Italiano",
    mandarim: "Mandarim",
    japones: "Japonês",
    portugues: "Português",
    outro: "Outro idioma",
  },
  levels: { basico: "Básico", intermediario: "Intermediário", avancado: "Avançado", fluente: "Fluente", nativo: "Nativo" },
  signals: {
    salario_omitido: "Salário omitido",
    escopo_excessivo: "Escopo excessivo",
    sobreaviso_nao_remunerado: "Sobreaviso não remunerado",
    teste_tecnico_longo: "Teste técnico longo",
    multiplas_funcoes: "Várias funções num cargo só",
    linguagem_vaga: "Linguagem vaga",
    pressao_excessiva: "Pressão excessiva",
  },
  tolerances: { ignorar: "Ignorar", alertar: "Só alertar", penalizar: "Tirar pontos", eliminatorio: "Eliminar a vaga" },
  scopes: { somente_obrigatoria: "Só quando a tecnologia é exigida", qualquer_mencao: "Em qualquer menção" },
  // O efeito de cada nível na nota, com os mesmos valores internos (HITL-066; F1-UX-02): o contrato e a API não mudam.
  importance: {
    eliminatorio: "Eliminatório: sem isso, a vaga é descartada",
    obrigatorio: "Obrigatório: sem isso, a nota cai muito",
    ponderado_1: "Conta pouco (peso 1)",
    ponderado_2: "Conta um pouco (peso 2)",
    ponderado_3: "Conta médio (peso 3)",
    ponderado_4: "Conta bastante (peso 4)",
    ponderado_5: "Conta muito (peso 5)",
    ignorar: "Não conta na nota",
  },
});

/**
 * A ajuda curta da importância (HITL-066; F1-UX-02): os quatro níveis do `CriterionImportanceSchema`, do mais fraco ao
 * mais forte, com o efeito descrito no contrato. Sem números de penalidade: eles são regra de domínio da API.
 */
export const IMPORTANCE_HELP: ReadonlyArray<readonly [nivel: string, efeito: string]> = Object.freeze([
  ["Não conta na nota", "o item fica fora do cálculo, mesmo marcado."],
  ["Conta de pouco a muito (peso 1 a 5)", "o item soma na nota, com o peso que você escolher."],
  ["Obrigatório", "se a vaga não atender, a nota cai muito; se a vaga não disser, cai um pouco e aparece um alerta."],
  ["Eliminatório", "se a vaga não atender, ela é descartada, qualquer que seja o resto."],
] as const);
