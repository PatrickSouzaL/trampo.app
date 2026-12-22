// GET /v1/account/export e POST /v1/account/delete (ADR-029 D3 a D5; SR-16), GET /v1/account/settings e
// PUT /v1/account/analysis-history (ADR-031 §7.2 D6.5). Registradas só com a opção `account` do buildApp.
//
// Ordem na borda, da rejeição mais barata à mais cara: hooks globais (CORS por rota, tipo de mídia, JWT e rate limit
// da classe `conta`, a mais estrita; as duas leituras curtas, a opção e o histórico, na `historico`), no POST o bodyLimit de 256 bytes (413 sem parse) e o AccountDeleteRequestSchema
// (400: sem a frase de confirmação, nada chega ao banco), e por último o AccountService. Nenhuma das duas gasta cota
// diária. As duas ficam fora de EXTENSION_ROUTES: a origem da extensão leva 403 na borda.
//
// O dono vem só do principal, e o token é o bearer que o hook de autenticação já verificou. A exclusão responde 204
// (apagou, ou já estava apagada), 403 `PROIBIDO` (o login não é recente: nada foi apagado) ou 503, que NÃO prova que
// nada foi apagado. A exportação sai validada pelo serializerCompiler ou não sai. `Cache-Control: no-store` em toda
// resposta. Nada do `sub`, do token nem dos dados vai para o log (SR-12): a linha `conta_excluida` não tem campo.
//
// A opção do histórico (ADR-031 §7.2 D6.5): a leitura responde 200 só com a opção revalidada (a falha é 503, nunca
// "desligada"); o PUT, com o bodyLimit de 64 bytes e o AnalysisHistoryRequestSchema, responde 204 só com a palavra do
// pedido vinda do banco, e 503 no resto (que NÃO prova que nada mudou: desligar pode ter apagado). Nenhum sucesso vai
// ao log; os avisos `conta_opcoes_indisponivel` e `historico_opcao_indisponivel` não têm campo. O PUT fica fora de
// EXTENSION_ROUTES, como as outras da conta.
//
// O aceite da identificação da vaga (ADR-037 D-37-3 A): PUT /v1/account/job-identity, com as mesmas regras do PUT do
// histórico (o mesmo teto, o mesmo 204 só com a palavra do pedido e o mesmo aviso no log). A leitura das opções é a única
// rota da conta que a extensão alcança (EXTENSION_ROUTES): só dois booleanos, para ela saber se pode mandar a empresa e
// o link (SR-35).
//
// O histórico no portal (ADR-031 §7.9 D9.4): GET /v1/account/analyses na classe `historico`, com a query estrita (só o
// cursor opaco: outra chave dá 400) e a página validada na saída. O cursor que não decodifica para o par dá 400
// `PAYLOAD_INVALIDO` sem tocar no banco; a falha dá 503 com o aviso `conta_historico_indisponivel`, sem campo. Fora do
// EXTENSION_ROUTES: o portal chama servidor a servidor.
import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import {
  ACCOUNT_ROUTES,
  AccountAnalysesPageSchema,
  AccountAnalysesPairQuerySchema,
  AccountAnalysesPairSchema,
  type AccountAnalysesPairQuery,
  AccountAnalysesSummarySchema,
  AccountAnalysesQuerySchema,
  type AccountAnalysesQuery,
  AccountDeleteRequestSchema,
  AccountExportSchema,
  AccountSettingsSchema,
  AnalysisHistoryRequestSchema,
  type AnalysisHistoryRequest,
  JobIdentityConsentRequestSchema,
} from "@trampo/contracts/account";
import { ACCOUNT_ANALYSIS_HISTORY_BODY_MAX_BYTES, ACCOUNT_DELETE_BODY_MAX_BYTES } from "@trampo/contracts/limits";
import type { FastifyReply, FastifyRequest } from "fastify";

import type {
  AccountAnalysesOutcome,
  AccountPairOutcome,
  AccountSummaryOutcome,
  AccountDeleteOutcome,
  AccountExportOutcome,
  AccountService,
  AccountSettingsOutcome,
  AnalysisHistoryOutcome,
} from "../../application/account/account-service.js";
import type { AccountSubject } from "../../application/ports/account-store.js";
import { sendApiError } from "../api-error.js";
import { bearerToken, unauthenticated } from "../edge/auth.js";

export interface AccountRouteOptions {
  readonly service: Pick<AccountService, "delete" | "export" | "settings" | "setAnalysisHistory" | "setJobIdentity" | "analyses" | "pair" | "summary">;
}

/** O log nunca derruba a resposta (um destino que lança, por exemplo). */
function safely(write: () => void): void {
  try {
    write();
  } catch {
    // Sem log possível: o próprio log falhou.
  }
}

/** Dono só do principal e token só do bearer já verificado. `null` é quebra de invariante: 401. */
function subjectOf(request: FastifyRequest): AccountSubject | null {
  const principal = request.principal;
  const accessToken = bearerToken(request.headers.authorization);
  return principal === null || accessToken === null ? null : { userId: principal.userId, accessToken };
}

export function createExportAccountHandler(service: AccountRouteOptions["service"]) {
  return async function exportAccountHandler(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const subject = subjectOf(request);
    if (subject === null) return unauthenticated(request, reply);
    let outcome: AccountExportOutcome;
    try {
      outcome = await service.export(subject);
    } catch {
      // O serviço nunca rejeita; se rejeitar, falha fechado.
      outcome = { ok: false };
    }
    if (outcome.ok) return reply.code(200).send(outcome.document);
    safely(() => request.log.warn("conta_exportacao_indisponivel"));
    return sendApiError(reply, request.id, "SERVICO_INDISPONIVEL");
  };
}

export function createDeleteAccountHandler(service: AccountRouteOptions["service"]) {
  return async function deleteAccountHandler(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const subject = subjectOf(request);
    if (subject === null) return unauthenticated(request, reply);
    let outcome: AccountDeleteOutcome;
    try {
      outcome = await service.delete(subject);
    } catch {
      outcome = "indisponivel";
    }
    if (outcome === "excluida") {
      // O registro mínimo de que o pedido foi atendido, sem dado pessoal (ADR-029 D3).
      safely(() => request.log.info("conta_excluida"));
      return reply.code(204).send();
    }
    if (outcome === "login_antigo") return sendApiError(reply, request.id, "PROIBIDO");
    safely(() => request.log.warn("conta_exclusao_indisponivel"));
    return sendApiError(reply, request.id, "SERVICO_INDISPONIVEL");
  };
}

export function createAccountSettingsHandler(service: AccountRouteOptions["service"]) {
  return async function accountSettingsHandler(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const subject = subjectOf(request);
    if (subject === null) return unauthenticated(request, reply);
    let outcome: AccountSettingsOutcome;
    try {
      outcome = await service.settings(subject);
    } catch {
      outcome = { ok: false };
    }
    if (outcome.ok) return reply.code(200).send(outcome.settings);
    safely(() => request.log.warn("conta_opcoes_indisponivel"));
    return sendApiError(reply, request.id, "SERVICO_INDISPONIVEL");
  };
}

/** O PUT de uma das duas opções (o histórico ou a identificação): o corpo já validado, com o booleano exato. */
export function createOptionHandler(service: AccountRouteOptions["service"], option: "setAnalysisHistory" | "setJobIdentity") {
  return async function optionHandler(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const subject = subjectOf(request);
    if (subject === null) return unauthenticated(request, reply);
    const { enabled } = request.body as AnalysisHistoryRequest;
    let outcome: AnalysisHistoryOutcome;
    try {
      outcome = await service[option](subject, enabled);
    } catch {
      outcome = "indisponivel";
    }
    // A promessa só com a palavra do pedido (condição 21): desligar confirma só com `desligado`.
    if (outcome === (enabled ? "ligado" : "desligado")) return reply.code(204).send();
    safely(() => request.log.warn("historico_opcao_indisponivel"));
    return sendApiError(reply, request.id, "SERVICO_INDISPONIVEL");
  };
}

export function createAccountAnalysesHandler(service: AccountRouteOptions["service"]) {
  return async function accountAnalysesHandler(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const subject = subjectOf(request);
    if (subject === null) return unauthenticated(request, reply);
    const { cursor, verdict, q } = (request.query ?? {}) as AccountAnalysesQuery;
    let outcome: AccountAnalysesOutcome;
    try {
      outcome = await service.analyses(subject, cursor, { verdict: verdict ?? null, search: q ?? null });
    } catch {
      outcome = { ok: false, reason: "indisponivel" };
    }
    if (outcome.ok) return reply.code(200).send(outcome.page);
    // O cursor do pedido fora da forma: nada foi lido (H2).
    if (outcome.reason === "cursor_invalido") return sendApiError(reply, request.id, "PAYLOAD_INVALIDO");
    safely(() => request.log.warn("conta_historico_indisponivel"));
    return sendApiError(reply, request.id, "SERVICO_INDISPONIVEL");
  };
}

export function createAccountSummaryHandler(service: AccountRouteOptions["service"]) {
  return async function accountSummaryHandler(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const subject = subjectOf(request);
    if (subject === null) return unauthenticated(request, reply);
    let outcome: AccountSummaryOutcome;
    try {
      outcome = await service.summary(subject);
    } catch {
      outcome = { ok: false };
    }
    if (outcome.ok) return reply.code(200).send(outcome.summary);
    safely(() => request.log.warn("conta_historico_indisponivel"));
    return sendApiError(reply, request.id, "SERVICO_INDISPONIVEL");
  };
}

export function createAccountPairHandler(service: AccountRouteOptions["service"]) {
  return async function accountPairHandler(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const subject = subjectOf(request);
    if (subject === null) return unauthenticated(request, reply);
    const { a, b } = request.query as AccountAnalysesPairQuery;
    let outcome: AccountPairOutcome;
    try {
      outcome = await service.pair(subject, a, b);
    } catch {
      outcome = { ok: false };
    }
    if (outcome.ok) return reply.code(200).send(outcome.result);
    safely(() => request.log.warn("conta_historico_indisponivel"));
    return sendApiError(reply, request.id, "SERVICO_INDISPONIVEL");
  };
}

/** onSend da rota: vale para o sucesso, para o erro do handler e para o erro dos hooks globais (401, 403, 413, 429). */
async function noStore(_request: FastifyRequest, reply: FastifyReply, payload: unknown): Promise<unknown> {
  void reply.header("cache-control", "no-store");
  return payload;
}

export const accountRoutes: FastifyPluginAsyncZod<AccountRouteOptions> = async (app, options) => {
  const exportHandler = createExportAccountHandler(options.service);
  const deleteHandler = createDeleteAccountHandler(options.service);
  const settingsHandler = createAccountSettingsHandler(options.service);
  const historyHandler = createOptionHandler(options.service, "setAnalysisHistory");
  const identityHandler = createOptionHandler(options.service, "setJobIdentity");
  const analysesHandler = createAccountAnalysesHandler(options.service);
  const summaryHandler = createAccountSummaryHandler(options.service);
  const pairHandler = createAccountPairHandler(options.service);
  app.get(
    ACCOUNT_ROUTES.export,
    { config: { rateLimit: "conta" }, schema: { response: { 200: AccountExportSchema } }, onSend: noStore },
    async (request, reply) => exportHandler(request, reply),
  );
  app.post(
    ACCOUNT_ROUTES.delete,
    {
      config: { rateLimit: "conta" },
      bodyLimit: ACCOUNT_DELETE_BODY_MAX_BYTES,
      schema: { body: AccountDeleteRequestSchema },
      onSend: noStore,
    },
    async (request, reply) => deleteHandler(request, reply),
  );
  // A leitura da opção é um `select` curto a cada visita à página: na `historico`, não na `conta` (ADR-031 §7.7).
  app.get(
    ACCOUNT_ROUTES.settings,
    { config: { rateLimit: "historico" }, schema: { response: { 200: AccountSettingsSchema } }, onSend: noStore },
    async (request, reply) => settingsHandler(request, reply),
  );
  app.put(
    ACCOUNT_ROUTES.analysisHistory,
    {
      config: { rateLimit: "conta" },
      bodyLimit: ACCOUNT_ANALYSIS_HISTORY_BODY_MAX_BYTES,
      schema: { body: AnalysisHistoryRequestSchema },
      onSend: noStore,
    },
    async (request, reply) => historyHandler(request, reply),
  );
  app.put(
    ACCOUNT_ROUTES.jobIdentity,
    {
      config: { rateLimit: "conta" },
      bodyLimit: ACCOUNT_ANALYSIS_HISTORY_BODY_MAX_BYTES,
      schema: { body: JobIdentityConsentRequestSchema },
      onSend: noStore,
    },
    async (request, reply) => identityHandler(request, reply),
  );
  app.get(
    ACCOUNT_ROUTES.analyses,
    {
      config: { rateLimit: "historico" },
      schema: { querystring: AccountAnalysesQuerySchema, response: { 200: AccountAnalysesPageSchema } },
      onSend: noStore,
    },
    async (request, reply) => analysesHandler(request, reply),
  );
  app.get(
    ACCOUNT_ROUTES.analysesSummary,
    { config: { rateLimit: "historico" }, schema: { response: { 200: AccountAnalysesSummarySchema } }, onSend: noStore },
    async (request, reply) => summaryHandler(request, reply),
  );
  app.get(
    ACCOUNT_ROUTES.analysesPair,
    {
      config: { rateLimit: "historico" },
      schema: { querystring: AccountAnalysesPairQuerySchema, response: { 200: AccountAnalysesPairSchema } },
      onSend: noStore,
    },
    async (request, reply) => pairHandler(request, reply),
  );
};
