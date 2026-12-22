// ADR-037 (fatia 3): os quatro campos da identificação nos testes, nas duas grafias (a do contrato e a das colunas).
import type { ScoreDetail } from "@trampo/contracts/job-identity";

export const DETAIL: ScoreDetail = [
  { dimension: "stack", outcome: "atende", importance: "ponderado" },
  { dimension: "salario", outcome: "nao_informado", importance: "obrigatorio" },
];
export const IDENTITY = {
  scoreDetail: DETAIL,
  jobCompany: "Acme Ltda",
  jobTitle: "Engenheira de Dados",
  jobUrl: "https://www.linkedin.com/jobs/view/4012345678/",
};
export const NO_IDENTITY = { scoreDetail: null, jobCompany: null, jobTitle: null, jobUrl: null };
export const IDENTITY_COLUMNS = { score_detail: DETAIL, job_company: IDENTITY.jobCompany, job_title: IDENTITY.jobTitle, job_url: IDENTITY.jobUrl };
export const NO_IDENTITY_COLUMNS = { score_detail: null, job_company: null, job_title: null, job_url: null };
