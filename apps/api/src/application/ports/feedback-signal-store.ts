// O sinal de "discordo" por plataforma e por versão do prompt (ADR-031 §7.11; F1-OBS-04): dois registros por análise
// num lugar que só a API escreve (o Upstash), nunca na linha de `analyses`, que o dono grava direto (T55). A chave é só o
// id da análise, que o servidor gerou: nenhum id de usuário. O adapter fica em infrastructure/feedback e entra sempre
// embrulhado no gravador (a meta) e no serviço de avaliação (o voto), com prazo próprio. Nunca rejeita.

/** O `SET NX` da meta: `gravada`, a chave que já existia, ou qualquer falha. */
export type FeedbackMetaWrite = "gravada" | "ja_existia" | "indisponivel";

/**
 * O `SET NX` do voto e a leitura da meta, numa transação: o 1º voto da análise, um repetido (O3), ou qualquer falha. A
 * meta vem crua (dado hostil: quem lê confere a forma); `null` quando a chave não existe.
 */
export type FeedbackVote =
  | { readonly vote: "primeiro" | "repetido"; readonly meta: string | null }
  | { readonly vote: "indisponivel" };

export interface FeedbackSignalStore {
  writeMeta(analysisId: string, value: string, ttlSeconds: number, signal: AbortSignal): Promise<FeedbackMetaWrite>;
  vote(analysisId: string, ttlSeconds: number, signal: AbortSignal): Promise<FeedbackVote>;
}
