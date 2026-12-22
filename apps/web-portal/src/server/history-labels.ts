// Os rótulos e a data do histórico no portal (ADR-031 §7.10 D10.3). Um texto por valor de cada enum do contrato
// (`Record<enum, string>`): um valor novo no `@trampo/contracts` quebra o typecheck até ganhar texto. O veredito e o
// motivo usam as palavras do painel da extensão, para a pessoa reconhecer a mesma análise nos dois lugares.
// Os tipos saem do item do histórico (`@trampo/contracts/account`): o portal não importa o `analysis-report` (a regra
// `portal-contracts-subpaths` do depcruise).
import type { AccountAnalysisItem } from "@trampo/contracts/account";
import type { AnalysisFeedbackRequest } from "@trampo/contracts/api";

type Verdict = AccountAnalysisItem["verdict"];
type DecisionPath = AccountAnalysisItem["decisionPath"];
type ScoreDetailEntry = NonNullable<AccountAnalysisItem["scoreDetail"]>[number];
export type FeedbackReason = NonNullable<AnalysisFeedbackRequest["reason"]>;

export const VERDICT_LABELS: Readonly<Record<Verdict, string>> = Object.freeze({
  altamente_recomendado: "Altamente recomendada",
  recomendado: "Recomendada",
  neutro: "Neutra",
  baixo_alinhamento: "Baixo alinhamento",
  foge: "Foge dos seus critérios",
});

export const DECISION_PATH_LABELS: Readonly<Record<DecisionPath, string>> = Object.freeze({
  triagem_deterministica: "Pelos seus critérios eliminatórios, sem IA",
  cache_jobfacts: "Com fatos de uma leitura recente da mesma vaga",
  extracao_llm: "Com fatos lidos pela IA",
  fallback_deterministico: "Só com a leitura automática (a IA não estava disponível)",
});

export const FEEDBACK_REASON_LABELS: Readonly<Record<FeedbackReason, string>> = Object.freeze({
  nota_alta_demais: "A nota está alta demais",
  nota_baixa_demais: "A nota está baixa demais",
  fato_extraido_errado: "Algum fato da vaga foi lido errado",
  veredito_errado: "O veredito não combina com a vaga",
  outro: "Outro motivo",
});

/** O detalhe da nota (ADR-037 D1): as palavras do painel da extensão para cada dimensão e cada resultado. */
export const DIMENSION_LABELS: Readonly<Record<ScoreDetailEntry["dimension"], string>> = Object.freeze({
  stack: "Tecnologias",
  modelo_trabalho: "Modelo de trabalho",
  senioridade: "Senioridade",
  contrato: "Contrato",
  salario: "Salário",
  localizacao: "Localização",
  idiomas: "Idiomas",
  beneficios: "Benefícios",
  red_flags: "Sinais de alerta",
});

export const OUTCOME_LABELS: Readonly<Record<ScoreDetailEntry["outcome"], string>> = Object.freeze({
  atende: "Atende",
  atende_parcialmente: "Atende em parte",
  nao_atende: "Não atende",
  nao_informado: "Não informado",
  conflito: "Informação contraditória",
  ignorado: "Ignorado",
});

/** O peso que o critério tinha na hora da análise. */
export const IMPORTANCE_LABELS: Readonly<Record<ScoreDetailEntry["importance"], string>> = Object.freeze({
  eliminatorio: "eliminatório",
  obrigatorio: "obrigatório",
  ponderado: "conta na nota",
  ignorar: "não conta",
});

/** O fuso de Brasília, fixo (sem horário de verão desde 2019): o mesmo do dia da cota (ADR-014). */
const BRASILIA_OFFSET_MS = -3 * 60 * 60 * 1000;

const two = (value: number): string => String(value).padStart(2, "0");

/** `dd/mm/aaaa às hh:mm` no horário de Brasília, sem depender do ICU do processo. A data já veio do contrato. */
export function formatBrasilia(iso: string): string {
  const local = new Date(Date.parse(iso) + BRASILIA_OFFSET_MS);
  return `${two(local.getUTCDate())}/${two(local.getUTCMonth() + 1)}/${local.getUTCFullYear()} às ${two(local.getUTCHours())}:${two(local.getUTCMinutes())}`;
}
