// Os registros do sinal de "discordo" no Upstash (ADR-031 §7.11; F1-OBS-04): `fb:meta:{analysisId}` (a plataforma e a
// versão do prompt, gravada pelo gravador) e `fb:voto:{analysisId}` (o 1º voto, O3). Um `SET NX` com o TTL dado para
// cada um; o voto e a leitura da meta vão numa transação só (uma ida ao Upstash). A chave é só o id da análise, que o
// servidor gerou e o contrato conferiu: nada do dono. Qualquer resposta fora do contrato é `indisponivel`; nunca rejeita.
// F1-OBS-02 (ADR-015, emenda da sessão 43; I-2 a I-6): `fb:cache:{analysisId}` liga a análise ao sha256 do texto da vaga
// por 24 h (só o hash: a chave inteira do cache não cabe no teto de 64 caracteres desta instância, e a API a remonta);
// `fb:ruim:{sha256}` guarda os pseudônimos (o HMAC do `sub`) de quem disse que o fato veio errado, com o TTL do cache.
import { z } from "zod";

import type {
  CacheFlag,
  CacheInvalidation,
  FeedbackMetaWrite,
  FeedbackSignalStore,
  FeedbackVote,
} from "../../application/ports/feedback-signal-store.js";
import type { RedisTransactions } from "../redis/upstash-rest-client.js";

/** A forma do id da análise na chave (o UUID em minúsculas do servidor): um id fora dela nem sai daqui. */
const AnalysisIdSchema = z.uuid().regex(/^[0-9a-f-]{36}$/);
/** O sha256 do texto normalizado, em hex minúsculo: a única coisa que a ligação guarda. */
const TextHashSchema = z.string().regex(/^[0-9a-f]{64}$/);
/** O pseudônimo do `HmacKeyPseudonymizer` (32 hex): um `sub` cru (UUID com hífens) não passa. */
const VoterSchema = z.string().regex(/^[0-9a-f]{32}$/);
/** A chave do JobFactsCache (`jobfacts:v{schema}:{versão do extrator}:{sha256}`), sem curinga nem outro prefixo. */
const CacheKeySchema = z.string().regex(/^jobfacts:v[0-9]+:[a-z0-9][a-z0-9.-]{0,31}:[0-9a-f]{64}$/);
const CountSchema = z.number().int().nonnegative();
const UNAVAILABLE: FeedbackVote = { vote: "indisponivel" };
const FLAG_UNAVAILABLE: CacheFlag = { flag: "indisponivel" };

const metaKey = (analysisId: string): string => `fb:meta:${analysisId}`;
const voteKey = (analysisId: string): string => `fb:voto:${analysisId}`;
const linkKey = (analysisId: string): string => `fb:cache:${analysisId}`;
const flaggedKey = (textHash: string): string => `fb:ruim:${textHash}`;

/** O `SET NX` com TTL: `OK` grava, `null` já existia, o resto é indisponível. */
function setOutcome(replies: readonly unknown[] | null): FeedbackMetaWrite {
  if (replies === null || replies.length !== 1) return "indisponivel";
  if (replies[0] === "OK") return "gravada";
  return replies[0] === null ? "ja_existia" : "indisponivel";
}

export function createRedisFeedbackSignalStore(redis: RedisTransactions): FeedbackSignalStore {
  return {
    async writeMeta(analysisId, value, ttlSeconds, signal): Promise<FeedbackMetaWrite> {
      if (!AnalysisIdSchema.safeParse(analysisId).success) return "indisponivel";
      try {
        return setOutcome(await redis.exec([["SET", metaKey(analysisId), value, "NX", "EX", ttlSeconds]], signal));
      } catch {
        return "indisponivel";
      }
    },

    async linkCache(analysisId, textHash, ttlSeconds, signal): Promise<FeedbackMetaWrite> {
      if (!AnalysisIdSchema.safeParse(analysisId).success || !TextHashSchema.safeParse(textHash).success) return "indisponivel";
      try {
        return setOutcome(await redis.exec([["SET", linkKey(analysisId), textHash, "NX", "EX", ttlSeconds]], signal));
      } catch {
        return "indisponivel";
      }
    },

    async flagCachedFacts(analysisId, voter, ttlSeconds, signal): Promise<CacheFlag> {
      if (!AnalysisIdSchema.safeParse(analysisId).success || !VoterSchema.safeParse(voter).success) return FLAG_UNAVAILABLE;
      try {
        const read = await redis.exec([["GET", linkKey(analysisId)]], signal);
        if (read === null || read.length !== 1) return FLAG_UNAVAILABLE;
        if (read[0] === null) return { flag: "sem_ligacao" };
        // O valor do Upstash é dado hostil: só um sha256 vira chave de conjunto.
        const textHash = TextHashSchema.safeParse(read[0]);
        if (!textHash.success) return FLAG_UNAVAILABLE;
        const set = flaggedKey(textHash.data);
        const replies = await redis.exec(
          [
            ["SADD", set, voter],
            ["EXPIRE", set, ttlSeconds],
            ["SCARD", set],
            // O voto é único por análise (O3): a ligação já serviu, e sai antes das 24 h.
            ["DEL", linkKey(analysisId)],
          ],
          signal,
        );
        if (replies === null || replies.length !== 4) return FLAG_UNAVAILABLE;
        const voters = CountSchema.safeParse(replies[2]);
        return voters.success ? { flag: "marcada", textHash: textHash.data, voters: voters.data } : FLAG_UNAVAILABLE;
      } catch {
        return FLAG_UNAVAILABLE;
      }
    },

    async invalidateCachedFacts(cacheKey, textHash, signal): Promise<CacheInvalidation> {
      // I-6: só a chave daquela vaga, montada pela API, e só se ela terminar no mesmo sha256 do conjunto.
      const valid = CacheKeySchema.safeParse(cacheKey).success && TextHashSchema.safeParse(textHash).success && cacheKey.endsWith(`:${textHash}`);
      if (!valid) return "indisponivel";
      try {
        const replies = await redis.exec(
          [
            ["DEL", cacheKey],
            ["DEL", flaggedKey(textHash)],
          ],
          signal,
        );
        if (replies === null || replies.length !== 2) return "indisponivel";
        if (replies[0] === 1) return "removida";
        return replies[0] === 0 ? "ausente" : "indisponivel";
      } catch {
        return "indisponivel";
      }
    },

    async vote(analysisId, ttlSeconds, signal): Promise<FeedbackVote> {
      if (!AnalysisIdSchema.safeParse(analysisId).success) return UNAVAILABLE;
      try {
        const replies = await redis.exec(
          [
            ["SET", voteKey(analysisId), "1", "NX", "EX", ttlSeconds],
            ["GET", metaKey(analysisId)],
          ],
          signal,
        );
        if (replies === null || replies.length !== 2) return UNAVAILABLE;
        const [claimed, meta] = replies;
        if (meta !== null && typeof meta !== "string") return UNAVAILABLE;
        if (claimed === "OK") return { vote: "primeiro", meta };
        return claimed === null ? { vote: "repetido", meta } : UNAVAILABLE;
      } catch {
        return UNAVAILABLE;
      }
    },
  };
}
