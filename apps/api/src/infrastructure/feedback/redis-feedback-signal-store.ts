// Os registros do sinal de "discordo" no Upstash (ADR-031 §7.11; F1-OBS-04): `fb:meta:{analysisId}` (a plataforma e a
// versão do prompt, gravada pelo gravador) e `fb:voto:{analysisId}` (o 1º voto, O3). Um `SET NX` com o TTL dado para
// cada um; o voto e a leitura da meta vão numa transação só (uma ida ao Upstash). A chave é só o id da análise, que o
// servidor gerou e o contrato conferiu: nada do dono. Qualquer resposta fora do contrato é `indisponivel`; nunca rejeita.
import { z } from "zod";

import type { FeedbackMetaWrite, FeedbackSignalStore, FeedbackVote } from "../../application/ports/feedback-signal-store.js";
import type { RedisTransactions } from "../redis/upstash-rest-client.js";

/** A forma do id da análise na chave (o UUID em minúsculas do servidor): um id fora dela nem sai daqui. */
const AnalysisIdSchema = z.uuid().regex(/^[0-9a-f-]{36}$/);
const UNAVAILABLE: FeedbackVote = { vote: "indisponivel" };

const metaKey = (analysisId: string): string => `fb:meta:${analysisId}`;
const voteKey = (analysisId: string): string => `fb:voto:${analysisId}`;

export function createRedisFeedbackSignalStore(redis: RedisTransactions): FeedbackSignalStore {
  return {
    async writeMeta(analysisId, value, ttlSeconds, signal): Promise<FeedbackMetaWrite> {
      if (!AnalysisIdSchema.safeParse(analysisId).success) return "indisponivel";
      try {
        const replies = await redis.exec([["SET", metaKey(analysisId), value, "NX", "EX", ttlSeconds]], signal);
        if (replies === null || replies.length !== 1) return "indisponivel";
        if (replies[0] === "OK") return "gravada";
        return replies[0] === null ? "ja_existia" : "indisponivel";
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
