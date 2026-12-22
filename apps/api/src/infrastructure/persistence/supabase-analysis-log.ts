// AnalysisLog sobre o PostgREST do Supabase (ADR-031 D1). Um insert simples em `analyses` com o token do dono: as 9
// colunas da lista fechada, o id da análise (do servidor) e o dono do sujeito verificado. O banco força o relógio e o
// teto por usuário (D2), e a RLS é a segunda barreira. Entra no composeApp sempre embrulhado no AnalysisRecorder.
// A opção do histórico (ADR-031 §7.2 D6.4): um `select` só da coluna `analysis_history` da `user_settings`, com o
// filtro pelo dono e o mesmo token. Sem linha ou `false` é `desligado`; qualquer desvio (status, forma, prazo) é
// `indisponivel`, e o gravador não grava.
import { z } from "zod";

import type { AnalysisLog } from "../../application/ports/analysis-log.js";
import type { PostgrestUserClient } from "../supabase/postgrest-user-client.js";

/** As colunas da linha mínima (ADR-031 D1) e as quatro do ADR-037, e só elas. */
export const ANALYSES_INSERT_COLUMNS = Object.freeze([
  "id",
  "user_id",
  "decision_path",
  "verdict",
  "score",
  "score_detail",
  "job_company",
  "job_title",
  "job_url",
] as const);

/** A linha da opção como o PostgREST a devolve: no máximo uma (a chave primária é o dono), só a coluna pedida. */
const SettingsRowsSchema = z.array(z.strictObject({ analysis_history: z.boolean() })).max(1);

export interface SupabaseAnalysisLogDeps {
  readonly client: PostgrestUserClient;
}

export function createSupabaseAnalysisLog(deps: SupabaseAnalysisLogDeps): AnalysisLog {
  const { client } = deps;
  return {
    async consent(subject, signal) {
      const read = await client.select("user_settings", { select: "analysis_history", user_id: `eq.${subject.userId}` }, subject.accessToken, signal);
      if (!read.ok) return "indisponivel";
      const rows = SettingsRowsSchema.safeParse(read.value);
      if (!rows.success) return "indisponivel";
      return rows.data[0]?.analysis_history === true ? "ligado" : "desligado";
    },
    append(subject, entry, signal) {
      const row = {
        id: entry.analysisId,
        user_id: subject.userId,
        decision_path: entry.decisionPath,
        verdict: entry.verdict,
        score: entry.score,
        score_detail: entry.scoreDetail,
        job_company: entry.jobCompany,
        job_title: entry.jobTitle,
        job_url: entry.jobUrl,
      };
      return client.insert("analyses", { columns: ANALYSES_INSERT_COLUMNS, row }, subject.accessToken, signal);
    },
  };
}
