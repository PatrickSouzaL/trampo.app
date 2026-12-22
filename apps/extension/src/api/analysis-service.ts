// Envio da vaga à API no Service Worker (F1-EXT-04 parte 2, 04b-1; ADR-025 §6 D10 a D12; ADR-004 D11.1 e D11.4). Só
// envia com o consentimento vigente (conferido antes do accessToken e de novo antes de cada transmissão), uma vaga
// pronta e um token. O 401 da API vale uma renovação, com o token capturado no envio, e um reenvio do mesmo pedido.
// Ao painel vão só eventos do AnalysisStreamEventSchema; o erro sintetizado aqui só tem texto do catálogo do SW, e o
// log, só motivos da lista fechada: nunca texto da vaga, token, requestId, status ou corpo (T23).
import { AnalysisReportSchema } from "@trampo/contracts/analysis-report";
import { type AnalysisStreamEvent, AnalysisStreamEventSchema, type AnalyzeJobRequestInput, type ApiError, ApiErrorSchema } from "@trampo/contracts/api";
import { z } from "zod";

import type { CapturedJob } from "../capture/capture";
import type { ConsentService } from "../consent/consent-service";
import { createPanelHub } from "../messaging/panel-hub";
import type { AnalysisMode } from "../messaging/protocol";
import type { SessionStore } from "../messaging/session-store";
import type { PanelPort } from "../messaging/worker-port";
import type { AuthService } from "../auth/auth-service";
import type { AnalyzeResult, ApiClient } from "./api-client";
import { type TerminalEvent, createSseReader } from "./sse-reader";

export const ANALYSIS_LOG_REASONS = [
  "analise_sem_api",
  "analise_sem_consentimento",
  "analise_sem_vaga",
  "analise_sem_token",
  "analise_em_curso",
  "analise_recusada",
  "analise_indisponivel",
  "analise_violacao",
  "analise_erro_servidor",
  "analise_falha_interna",
] as const;
export type AnalysisLogReason = (typeof ANALYSIS_LOG_REASONS)[number];

/** Os códigos que o SW sintetiza (D11) e o texto fixo de cada um. O painel não mostra o `message` (ADR-025 D5). */
export const LOCAL_ERROR_MESSAGES = Object.freeze({
  ERRO_INTERNO: "Falha interna da extensão ao enviar a vaga.",
  SERVICO_INDISPONIVEL: "O servidor do Trampo não respondeu a tempo.",
  NAO_AUTENTICADO: "A sessão não foi aceita pelo servidor.",
  LIMITE_DE_TAXA: "Muitos envios em pouco tempo.",
} as const);
type LocalCode = keyof typeof LOCAL_ERROR_MESSAGES;

export interface AnalysisServiceDeps {
  /** O cliente da composição (ADR-025 §6 D13); ausente no build sem as duas origens. */
  readonly api: Pick<ApiClient, "analyze" | "identityAllowed"> | undefined;
  /** O `hasSession` é só um booleano, lido nos caminhos sem token (ADR-025 §6.6 D26). */
  readonly auth: Pick<AuthService, "accessToken" | "onUnauthorized" | "hasSession">;
  readonly consent: Pick<ConsentService, "isGranted">;
  /** A vaga da captura `pronto`, ou nada. */
  readonly job: () => Promise<CapturedJob | undefined>;
  /** O último relatório da vaga capturada (ADR-025 §6.10). */
  readonly reports: SessionStore<typeof LastReportSchema>;
  readonly randomUUID: () => string;
  /** A análise vigente terminou com nota para esta vaga: o radar lembra a nota (ADR-039 D2). */
  readonly onScored: (job: CapturedJob, nota: number) => void;
  readonly log: (motivo: AnalysisLogReason) => void;
}

export interface AnalysisService {
  /** Porta confiável: recebe os eventos das análises seguintes. O handshake não muda. */
  attach(port: PanelPort): Promise<void>;
  /**
   * O usuário saiu, ou vai entrar: o relatório guardado some, e a conta que entra nunca vê o da anterior (§6.10). A análise
   * em curso continua (ADR-025 §6.3 D17).
   */
  forget(): void;
  /** Clique em "Analisar vaga" ou "Reanalisar com IA". Nunca rejeita. */
  analyze(mode: AnalysisMode): Promise<void>;
  /**
   * A captura mudou, ou o consentimento foi retirado: o `fetch` em voo cai na hora, a análise em curso não chega mais
   * ao painel, e uma nova já pode começar.
   */
  cancel(): void;
  /**
   * O `analysisId` do último relatório (`result`) entregue a esta porta, ou nada (F1-EXT-10; ADR-025 §6.7 D29): a
   * avaliação só sai para ele. A porta que entrou depois do resultado tem o que o `attach` lhe entregou (§6.10); a que
   * caiu, nenhum.
   */
  deliveredReport(port: PanelPort): string | undefined;
}

/** O relatório da vaga capturada, só na memória de sessão (ADR-025 §6.10): some com a vaga, a retirada do aceite e o sair. */
export const REPORT_STORAGE_KEY = "trampo/relatorio/v1";
export const LastReportSchema = z.strictObject({ report: AnalysisReportSchema });

function localError(code: LocalCode, requestId: string | null): TerminalEvent {
  return AnalysisStreamEventSchema.parse({
    type: "error",
    error: { code, message: LOCAL_ERROR_MESSAGES[code], requestId, retryAfterSeconds: null },
  }) as TerminalEvent;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * O `ApiError` do servidor vale se for do contrato (F1-EXT-09; ADR-017, emenda da sessão 34). O `requestId` dele é o id
 * do servidor (o do log da API), nunca comparado ao do pedido: a resposta já é deste pedido pelo próprio `fetch`, e a
 * geração descarta a análise antiga. Quem escreve a resposta já podia mandar o `requestId` nulo, então a comparação
 * não protegia nada e recusava todo erro real.
 */
function serverError(raw: unknown): ApiError | undefined {
  const parsed = ApiErrorSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/** O código pelo status, quando o corpo não é um `ApiError` deste pedido. O 401 sem ele não pede login (T30). */
function codeForStatus(status: number): LocalCode {
  if (status === 429) return "LIMITE_DE_TAXA";
  if (status === 401 || status >= 500) return "SERVICO_INDISPONIVEL";
  return "ERRO_INTERNO";
}

type Sent =
  | { readonly kind: "terminal"; readonly event: TerminalEvent; readonly motivo: AnalysisLogReason | null }
  | { readonly kind: "nao_autenticado" }
  | { readonly kind: "cancelado" };

const CANCELADO: Sent = { kind: "cancelado" };

/** Uma análise aceita: a geração em que nasceu e o sinal que o `cancel()` aborta. */
interface Run {
  readonly gen: number;
  readonly signal: AbortSignal;
  /** A conta (pela contagem do sair e do entrar) que pediu. */
  readonly account: number;
}

export function createAnalysisService(deps: AnalysisServiceDeps): AnalysisService {
  const hub = createPanelHub();
  // A captura que muda soma a geração: nada da análise antiga chega mais ao painel.
  let generation = 0;
  let running = false;
  // Sair e entrar somam 1: o resultado de uma análise pedida pela conta anterior nunca é guardado para a que entra.
  let account = 0;
  // O controlador da análise aceita mais recente: um por análise, o mesmo no envio e no reenvio do 401.
  let inFlight: AbortController | undefined;
  // O relatório que cada porta recebeu por último (D29); a porta que some leva a entrada junto.
  const delivered = new WeakMap<PanelPort, string>();
  // O último estágio da análise em curso, para a porta que abre no meio dela.
  let stage: AnalysisStreamEvent | undefined;
  // As gravações do relatório, uma de cada vez e na ordem: o apagar de uma vaga nova nunca é passado por um gravar antigo.
  let saving: Promise<void> = Promise.resolve();
  const save = (write: () => Promise<void>): void => {
    saving = saving.then(write).catch(() => undefined);
  };
  const forget = (): void => save(() => deps.reports.remove());

  // Só sai o que a geração vigente produziu: o leitor recebe pedaço só com ela (o `onText` responde `parar` depois do
  // cancelamento), e o terminal só sai depois de conferi-la.
  const emit = (event: AnalysisStreamEvent): void => {
    stage = event.type === "stage" ? event : undefined;
    const report = event.type === "result" ? event.report.analysisId : undefined;
    hub.broadcast({ kind: "stream", event }, report === undefined ? undefined : (port) => delivered.set(port, report));
  };
  const fail = (motivo: AnalysisLogReason, code: LocalCode, requestId: string | null): Sent => ({
    kind: "terminal",
    event: localError(code, requestId),
    motivo,
  });

  /** O que a API respondeu, na tabela do D10. */
  const classify = (result: AnalyzeResult, requestId: string, end: () => ReturnType<ReturnType<typeof createSseReader>["end"]>): Sent => {
    if (!result.ok) {
      return result.reason === "sem_resposta" ? fail("analise_indisponivel", "SERVICO_INDISPONIVEL", requestId) : fail("analise_violacao", "ERRO_INTERNO", requestId);
    }
    if (!result.stream) {
      const error = serverError(parseJson(result.body));
      if (error === undefined) return fail("analise_violacao", codeForStatus(result.status), requestId);
      if (result.status === 401 && error.code === "NAO_AUTENTICADO") return { kind: "nao_autenticado" };
      return { kind: "terminal", event: { type: "error", error }, motivo: "analise_erro_servidor" };
    }
    if (result.fim === "queda") return fail("analise_indisponivel", "SERVICO_INDISPONIVEL", requestId);
    if (result.fim !== "completo") return fail("analise_violacao", "ERRO_INTERNO", requestId);
    const ended = end();
    if (ended.kind !== "completo") {
      return ended.kind === "incompleto" ? fail("analise_indisponivel", "SERVICO_INDISPONIVEL", requestId) : fail("analise_violacao", "ERRO_INTERNO", requestId);
    }
    // O leitor já validou o terminal pelo AnalysisStreamEventSchema (o `error` é um ApiError do contrato, F1-EXT-09).
    return { kind: "terminal", event: ended.terminal, motivo: null };
  };

  /**
   * Sem token: o código acompanha a sessão (§6.6 D27). Sem sessão local, a renovação foi recusada e a apagou
   * (`NAO_AUTENTICADO`); com ela, ou na dúvida, a falha foi transitória (`SERVICO_INDISPONIVEL`, T30).
   */
  const withoutToken = async (motivoSemSessao: AnalysisLogReason, motivoComSessao: AnalysisLogReason, requestId: string | null): Promise<Sent> =>
    (await deps.auth.hasSession().catch(() => true))
      ? fail(motivoComSessao, "SERVICO_INDISPONIVEL", requestId)
      : fail(motivoSemSessao, "NAO_AUTENTICADO", requestId);

  /** Uma transmissão: o consentimento e a geração conferidos logo antes, e o stream lido pelo leitor estrito. */
  const transmit = async (run: Run, api: Pick<ApiClient, "analyze">, body: AnalyzeJobRequestInput, token: string, first: boolean): Promise<Sent> => {
    const { gen, signal } = run;
    if (!(await deps.consent.isGranted())) return fail("analise_sem_consentimento", "ERRO_INTERNO", first ? null : body.requestId);
    if (gen !== generation) return CANCELADO;
    const reader = createSseReader(emit);
    const result = await api.analyze({ body, accessToken: token }, (text) => (gen === generation && reader.push(text) === "seguir" ? "seguir" : "parar"), signal);
    if (gen !== generation) return CANCELADO;
    return classify(result, body.requestId, () => reader.end());
  };

  const run = async (current: Run, mode: AnalysisMode): Promise<Sent> => {
    const api = deps.api;
    if (api === undefined) return fail("analise_sem_api", "ERRO_INTERNO", null);
    if (!(await deps.consent.isGranted())) return fail("analise_sem_consentimento", "ERRO_INTERNO", null);
    const job = await deps.job();
    if (job === undefined) return fail("analise_sem_vaga", "ERRO_INTERNO", null);
    // A nota é desta vaga e desta conta: quem saiu ou entrou no meio não a deixa para trás.
    const scored = (sent: Sent): Sent => {
      if (sent.kind === "terminal" && sent.event.type === "result" && current.account === account) deps.onScored(job, sent.event.report.score);
      return sent;
    };
    const token = await deps.auth.accessToken();
    if (token === undefined) return withoutToken("analise_sem_token", "analise_sem_token", null);
    // SR-35: a empresa e o link só saem com o aceite conferido na API agora; na dúvida, a vaga vai sem eles. Sem nenhum
    // dos dois, nem a leitura das opções acontece.
    const identified = (job.company !== null || job.url !== null) && (await api.identityAllowed(token, current.signal));
    const body: AnalyzeJobRequestInput = {
      schemaVersion: 1,
      requestId: deps.randomUUID(),
      source: { platform: job.platform, extractorVersion: job.extractorVersion },
      job: { titleHint: null, text: job.text, clientTruncated: job.truncated },
      mode,
      ...(identified ? { identificacao: { empresa: job.company, url: job.url } } : {}),
    };
    const sent = await transmit(current, api, body, token, true);
    if (sent.kind !== "nao_autenticado") return scored(sent);
    // D11.4: o token que levou o 401 é o capturado no envio, nunca um lido depois.
    const renewed = await deps.auth.onUnauthorized(1, token);
    if (renewed === undefined) return withoutToken("analise_recusada", "analise_indisponivel", body.requestId);
    // O reenvio leva o mesmo sinal: o cancelamento derruba o que estiver em voo (§6.3 D16).
    const again = await transmit(current, api, body, renewed, false);
    if (again.kind !== "nao_autenticado") return scored(again);
    await deps.auth.onUnauthorized(2, renewed);
    return fail("analise_recusada", "NAO_AUTENTICADO", body.requestId);
  };

  return {
    async attach(port) {
      hub.add(port);
      if (running) {
        if (stage !== undefined) hub.send(port, { kind: "stream", event: stage });
        return;
      }
      const gen = generation;
      await saving;
      const saved = await deps.reports.get();
      // Sem conta aberta não há entrega: a sessão recusada pelo servidor cai sem passar pelo sair.
      if (saved !== undefined && !(await deps.auth.hasSession())) return;
      // Enquanto a memória era lida, a vaga pode ter mudado, uma análise pode ter começado ou a porta pode ter caído.
      if (saved === undefined || gen !== generation || running || !hub.has(port)) return;
      if (hub.send(port, { kind: "relatorio", report: saved.report })) delivered.set(port, saved.report.analysisId);
    },
    forget() {
      account += 1;
      forget();
    },
    async analyze(mode) {
      if (running) {
        deps.log("analise_em_curso");
        return;
      }
      running = true;
      forget();
      const gen = generation;
      inFlight = new AbortController();
      const current: Run = { gen, signal: inFlight.signal, account };
      let sent: Sent;
      try {
        sent = await run(current, mode);
      } catch {
        sent = fail("analise_falha_interna", "ERRO_INTERNO", null);
      }
      // Cancelada: a análise nova (se houver) é dona do `running`, e nada desta sai. O `cancelado` só volta com a
      // geração trocada, e o `nao_autenticado` nunca sai do `run`: com a geração vigente, o resultado é um terminal.
      if (gen !== generation || sent.kind !== "terminal") return;
      running = false;
      if (sent.motivo !== null) deps.log(sent.motivo);
      emit(sent.event);
      const { event } = sent;
      if (event.type === "result" && current.account === account) save(() => deps.reports.set({ report: event.report }));
    },
    cancel() {
      generation += 1;
      running = false;
      stage = undefined;
      forget();
      // Na hora, sem esperar o próximo pedaço: o `fetch` em voo cai e solta a vaga da análise na API (§6.3 D16).
      inFlight?.abort();
    },
    deliveredReport(port) {
      return hub.has(port) ? delivered.get(port) : undefined;
    },
  };
}
