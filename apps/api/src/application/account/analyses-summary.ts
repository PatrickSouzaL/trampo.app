// O painel do histórico (ADR-040 D2): soma a nota, o veredito e o resumo por critério das análises mais novas. Puro, e só
// com enums e números: nada aqui sabe o cargo, a empresa ou o link. O critério que a pessoa mandou ignorar não conta.
import { ACCOUNT_SCHEMA_VERSION, type AccountAnalysesSummary, type AccountSummaryDimension } from "@trampo/contracts/account";
import { VerdictSchema } from "@trampo/contracts/analysis-report";

import type { AnalysisScoreRow } from "../ports/account-store.js";

export function summarizeAnalyses(analysisHistory: boolean, rows: readonly AnalysisScoreRow[], truncated: boolean): AccountAnalysesSummary {
  const verdicts = Object.fromEntries(VerdictSchema.options.map((verdict) => [verdict, 0])) as AccountAnalysesSummary["verdicts"];
  const dimensions = new Map<AccountSummaryDimension["dimension"], { missed: number; notInformed: number }>();
  let scores = 0;
  for (const row of rows) {
    scores += row.score;
    verdicts[row.verdict] += 1;
    for (const { dimension, outcome, importance } of row.scoreDetail ?? []) {
      if (importance === "ignorar" || (outcome !== "nao_atende" && outcome !== "nao_informado")) continue;
      const count = dimensions.get(dimension) ?? { missed: 0, notInformed: 0 };
      if (outcome === "nao_atende") count.missed += 1;
      else count.notInformed += 1;
      dimensions.set(dimension, count);
    }
  }
  return {
    schemaVersion: ACCOUNT_SCHEMA_VERSION,
    analysisHistory,
    total: rows.length,
    truncated,
    averageScore: rows.length === 0 ? null : Math.round(scores / rows.length),
    verdicts,
    dimensions: [...dimensions].map(([dimension, count]) => ({ dimension, ...count })),
  };
}
