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

/**
 * O "discordo" de um usuário numa vaga (F1-OBS-02; ADR-015, emenda da sessão 43; I-3 e I-4): sem a ligação análise →
 * vaga (vencida ou nunca gravada), nada; com ela, o sha256 do texto e o tamanho do conjunto depois do SADD.
 */
export type CacheFlag =
  | { readonly flag: "sem_ligacao" }
  | { readonly flag: "marcada"; readonly textHash: string; readonly voters: number }
  | { readonly flag: "indisponivel" };

/** O DEL da entrada do cache e do conjunto (I-6): `removida` só quando a entrada existia. */
export type CacheInvalidation = "removida" | "ausente" | "indisponivel";

export interface FeedbackSignalStore {
  writeMeta(analysisId: string, value: string, ttlSeconds: number, signal: AbortSignal): Promise<FeedbackMetaWrite>;
  vote(analysisId: string, ttlSeconds: number, signal: AbortSignal): Promise<FeedbackVote>;
  /** O `SET NX` da ligação análise → vaga (I-2): o sha256 do texto normalizado, nunca a chave inteira do cache. */
  linkCache(analysisId: string, textHash: string, ttlSeconds: number, signal: AbortSignal): Promise<FeedbackMetaWrite>;
  /** Lê a ligação e, com ela, junta o pseudônimo (o HMAC do `sub`, nunca o cru) ao conjunto da vaga e apaga a ligação. */
  flagCachedFacts(analysisId: string, voter: string, ttlSeconds: number, signal: AbortSignal): Promise<CacheFlag>;
  /** O DEL da entrada do cache (a chave que a API montou para aquele sha256) e do conjunto da vaga. */
  invalidateCachedFacts(cacheKey: string, textHash: string, signal: AbortSignal): Promise<CacheInvalidation>;
}
