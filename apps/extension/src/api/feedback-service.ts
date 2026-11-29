// A avaliação "concordo/discordo" no Service Worker (F1-EXT-10; ADR-025 §6.7 D29 a D31; ADR-031 D4). Só avalia o
// relatório que o SW entregou àquela porta, uma avaliação em curso por porta, e confere a API e o token antes de
// qualquer rede. O 401 da API vale uma renovação, com o token capturado no envio, e um reenvio do mesmo pedido. Ao
// painel vai só o código do resultado e o `requestId` do `ApiError` do servidor; o log, só motivos da lista fechada:
// nunca o id da análise, o token, o status nem o corpo (T23).
import { ANALYSIS_FEEDBACK_ROUTE, ApiErrorSchema, type ApiError } from "@trampo/contracts/api";

import type { AuthService } from "../auth/auth-service";
import { type FeedbackRating, type FeedbackResult, WorkerToPanelSchema } from "../messaging/protocol";
import type { PanelPort } from "../messaging/worker-port";
import type { ApiClient, ApiResult } from "./api-client";

export const FEEDBACK_LOG_REASONS = [
  "avaliacao_fora_do_relatorio",
  "avaliacao_em_curso",
  "avaliacao_sem_api",
  "avaliacao_sem_token",
  "avaliacao_recusada",
  "avaliacao_indisponivel",
  "avaliacao_violacao",
  "avaliacao_falha_interna",
] as const;
export type FeedbackLogReason = (typeof FEEDBACK_LOG_REASONS)[number];

export interface FeedbackServiceDeps {
  /** O cliente da composição; ausente no build sem as duas origens. Só o `post`: a avaliação não usa o stream. */
  readonly api: Pick<ApiClient, "post"> | undefined;
  /** O `hasSession` é só um booleano, lido nos caminhos sem token (ADR-025 §6.6 D26). */
  readonly auth: Pick<AuthService, "accessToken" | "onUnauthorized" | "hasSession">;
  /** O relatório que o SW entregou a esta porta (o `deliveredReport` do analysis-service, D29). */
  readonly deliveredReport: (port: PanelPort) => string | undefined;
  readonly log: (motivo: FeedbackLogReason) => void;
}

export interface FeedbackService {
  /** Clique em "Concordo" ou "Discordo" nesta porta. Nunca rejeita. */
  rate(port: PanelPort, rating: FeedbackRating): Promise<void>;
}

/** O resultado ao painel, o `requestId` do servidor (ou nulo) e o motivo do log (ou nenhum). */
interface Outcome {
  readonly resultado: FeedbackResult;
  readonly requestId: string | null;
  readonly motivo: FeedbackLogReason | null;
}

type Sent = Outcome | { readonly kind: "nao_autenticado"; readonly requestId: string | null };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** O `ApiError` do contrato, com qualquer `requestId` (o do servidor, F1-EXT-09); fora do contrato, nada. */
function serverError(body: string): ApiError | undefined {
  const parsed = ApiErrorSchema.safeParse(parseJson(body));
  return parsed.success ? parsed.data : undefined;
}

const outcome = (resultado: FeedbackResult, requestId: string | null, motivo: FeedbackLogReason | null): Outcome => ({ resultado, requestId, motivo });

/** A tabela do D31 para uma resposta. */
function classify(result: ApiResult): Sent {
  if (!result.ok) {
    return result.reason === "pedido_recusado" ? outcome("falha", null, "avaliacao_violacao") : outcome("nao_confirmada", null, "avaliacao_indisponivel");
  }
  const error = serverError(result.body);
  const requestId = error?.requestId ?? null;
  if (result.status === 204) return outcome("registrada", null, null);
  // O 404 PROIBIDO é a análise que não foi guardada (o histórico desligado) ou a de outro dono, sem oráculo (ADR-031 D4).
  if (result.status === 404 && error?.code === "PROIBIDO") return outcome("nao_guardada", requestId, null);
  if (result.status === 401 && error?.code === "NAO_AUTENTICADO") return { kind: "nao_autenticado", requestId };
  // O 401 sem esse corpo não pede login (T30); o 429 e o 5xx podem dar certo de novo (o upsert é idempotente).
  if (result.status === 401 || result.status === 429 || result.status >= 500) return outcome("nao_confirmada", requestId, "avaliacao_indisponivel");
  return outcome("falha", requestId, "avaliacao_violacao");
}

export function createFeedbackService(deps: FeedbackServiceDeps): FeedbackService {
  // Uma avaliação em curso por porta (D29): a segunda é ignorada, e a em curso responde.
  const busy = new WeakSet<PanelPort>();

  /**
   * Sem token: o resultado acompanha a sessão (§6.6 D27). Sem sessão local, a renovação foi recusada e a apagou
   * (`sem_sessao`); com ela, ou na dúvida, a falha foi transitória (`nao_confirmada`, T30).
   */
  const withoutToken = async (motivoSemSessao: FeedbackLogReason, motivoComSessao: FeedbackLogReason, requestId: string | null): Promise<Outcome> =>
    (await deps.auth.hasSession().catch(() => true))
      ? outcome("nao_confirmada", requestId, motivoComSessao)
      : outcome("sem_sessao", requestId, motivoSemSessao);

  const send = async (api: Pick<ApiClient, "post">, rating: FeedbackRating, accessToken: string): Promise<Sent> =>
    classify(
      await api.post({
        path: ANALYSIS_FEEDBACK_ROUTE,
        analysisId: rating.analysisId,
        body: { agreement: rating.agreement, reason: rating.reason },
        accessToken,
      }),
    );

  const run = async (rating: FeedbackRating): Promise<Outcome> => {
    const api = deps.api;
    if (api === undefined) return outcome("falha", null, "avaliacao_sem_api");
    const token = await deps.auth.accessToken();
    if (token === undefined) return withoutToken("avaliacao_sem_token", "avaliacao_sem_token", null);
    const sent = await send(api, rating, token);
    if (!("kind" in sent)) return sent;
    // D11.4 do ADR-004: o token que levou o 401 é o capturado no envio, nunca um lido depois.
    const renewed = await deps.auth.onUnauthorized(1, token);
    if (renewed === undefined) return withoutToken("avaliacao_recusada", "avaliacao_indisponivel", sent.requestId);
    const again = await send(api, rating, renewed);
    if (!("kind" in again)) return again;
    // O 2º 401: a sessão do token do reenvio é apagada pelo auth-service, e não há 3º envio.
    await deps.auth.onUnauthorized(2, renewed);
    return outcome("sem_sessao", again.requestId, "avaliacao_recusada");
  };

  /** A resposta vai só à porta que pediu, validada pelo contrato da porta. A porta que caiu não faz o `rate` rejeitar. */
  const reply = (port: PanelPort, analysisId: string, result: Outcome): void => {
    try {
      port.postMessage(WorkerToPanelSchema.parse({ kind: "avaliacao", analysisId, resultado: result.resultado, requestId: result.requestId }));
    } catch {
      // Porta desconectada entre o pedido e a resposta.
    }
  };

  return {
    async rate(port, rating) {
      // D29: só o relatório que este SW entregou a esta porta. Fora disso, nada sai e não há resposta.
      if (deps.deliveredReport(port) !== rating.analysisId) {
        deps.log("avaliacao_fora_do_relatorio");
        return;
      }
      if (busy.has(port)) {
        deps.log("avaliacao_em_curso");
        return;
      }
      busy.add(port);
      let result: Outcome;
      try {
        result = await run(rating);
      } catch {
        result = outcome("falha", null, "avaliacao_falha_interna");
      } finally {
        busy.delete(port);
      }
      if (result.motivo !== null) deps.log(result.motivo);
      reply(port, rating.analysisId, result);
    },
  };
}
