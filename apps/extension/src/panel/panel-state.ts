// Estado do Side Panel (F1-EXT-04 parte 1; ADR-025 D3). Lógica pura, sem React e sem navegador: o
// App.tsx só liga a porta a este redutor e renderiza texto. Tudo o que chega do Service Worker passa
// pelo WorkerToPanelSchema antes de virar estado (ADR-001 §5.0 passo 6). F1-EXT-05b, 05b-2 (ADR-004 D12):
// o estado local da sessão ("entrando" e o último "Sair"), o "Reconectar" e o portão do "Analisar". 05b-3: a geração
// da porta, que o App segue para abrir uma porta nova. F1-EXT-04 parte 2, 04b-2 (ADR-025 §6.4): o `ready.envio` como
// fonte do portão da API, o que a área da análise oferece, o clique em "Analisar" e o "enviando" com teto. F1-EXT-10
// (ADR-025 §6.7 D32): a avaliação "concordo/discordo" do relatório na tela, com o envio em curso e o teto. F1-EXT-11
// (ADR-025 §6.8 D34): a religação automática e limitada da porta que caiu. HITL-066 2ª rodada (ADR-025 §6.9 D36 a
// D38): a religação silenciosa, com a tela estática, o "Analisar" guardado até o handshake e o relatório herdado.
import type { AnalysisReport } from "@trampo/contracts/analysis-report";
import type { ApiError, AnalysisStreamEvent } from "@trampo/contracts/api";

import {
  WorkerToPanelSchema,
  type AnalysisMode,
  type CaptureView,
  type FeedbackAgreement,
  type FeedbackReason,
  type FeedbackResult,
  type SessaoView,
  type WorkerToPanel,
} from "../messaging/protocol";
import type { RadarPlatform } from "../radar/platforms";

export type Conexao = "conectando" | "pronto" | "desconectado";

/** Por que a conexão caiu: a porta fechou, ou o painel a derrubou por mensagem fora do contrato. */
export type Queda = "porta_fechada" | "resposta_invalida";

export type AnaliseView =
  | { readonly estado: "nenhuma" }
  | { readonly estado: "andamento"; readonly etapa: Extract<AnalysisStreamEvent, { type: "stage" }>["stage"]; readonly elapsedMs: number }
  | { readonly estado: "concluida"; readonly report: AnalysisReport }
  | { readonly estado: "erro"; readonly error: ApiError };

/**
 * Teto do "entrando…" (ADR-004 D12): o prazo do login no SW (5 min, `AUTH_SERVICE_POLICY.loginDeadlineMs`) e mais
 * 10 s de folga. O SW sempre emite uma `sessao` no fim da tentativa; o teto cobre só a emissão que se perde (o SW
 * que morre no meio do login, D11.8). O painel nunca importa src/auth: um teste prende os dois valores.
 */
export const ENTRANDO_TETO_MS = 310_000;

/** Intervalo do tique do App enquanto o "entrando" estiver ligado: o teto vale com folga de 1 s, e o relógio que volta é visto no tique seguinte. */
export const ENTRANDO_TIQUE_MS = 1_000;

/**
 * Teto do "enviando" (ADR-025 §6.4 D20): o prazo total do stream no SW (45 s, `ANALYZE_STREAM_POLICY.totalMs`) e mais
 * 10 s de folga. O SW sempre termina o `analisar` aceito com um terminal; o teto cobre só o terminal que se perde. O
 * painel nunca importa src/api: um teste prende os dois valores. O tique é o mesmo do "entrando".
 */
export const ENVIANDO_TETO_MS = 55_000;

/**
 * O erro local do teto do "enviando": a tela mostra só o texto do catálogo, pelo `code` (ADR-025 D5), e não há
 * `requestId`, porque o painel não conhece o pedido.
 */
export const SENDING_TIMEOUT_ERROR: ApiError = Object.freeze({
  code: "SERVICO_INDISPONIVEL",
  message: "O painel não recebeu a resposta da análise a tempo.",
  requestId: null,
  retryAfterSeconds: null,
});

/**
 * Teto da avaliação em curso (ADR-025 §6.7 D32): 3 × o prazo do `post` no SW (10 s, `API_CLIENT_POLICY.timeoutMs`: o
 * envio, a renovação do 401 e o reenvio) e mais 10 s de folga. O SW sempre responde a avaliação aceita; o teto cobre só
 * a resposta que se perde. O painel nunca importa src/api: um teste prende os dois valores. O tique é o mesmo.
 */
export const AVALIANDO_TETO_MS = 40_000;

/**
 * Esperas da religação automática (ADR-025 §6.8 D34): na queda `porta_fechada`, até 3 religações seguidas sem handshake
 * completo, cada uma depois da espera da sua vez. O teto é o tamanho da lista; depois dele, só o "Reconectar".
 */
export const RELIGAR_ESPERAS_MS: readonly number[] = Object.freeze([3_000, 10_000, 30_000]);

/** A avaliação do relatório que está na tela (D32). Só em memória; zera quando a análise da tela muda. */
export type AvaliacaoView =
  | { readonly estado: "livre" }
  | { readonly estado: "enviando"; readonly desde: number }
  | { readonly estado: "resposta"; readonly resultado: FeedbackResult; readonly requestId: string | null };

/** `registrada` e `nao_guardada` encerram a avaliação; as outras deixam tentar de novo. */
const FINAL_RESULTS: ReadonlySet<FeedbackResult> = new Set<FeedbackResult>(["registrada", "nao_guardada"]);

/** O que a avaliação mostra (D32): o id do relatório na tela, o envio em curso, a última resposta e a oferta dos botões. */
export interface FeedbackViewState {
  readonly analysisId: string;
  readonly enviando: boolean;
  readonly resposta: { readonly resultado: FeedbackResult; readonly requestId: string | null } | null;
  readonly oferta: boolean;
}

export interface PanelState {
  /**
   * Geração da porta (F1-EXT-05b, 05b-3): o App abre uma porta nova quando ela muda. Só o "Reconectar" aceito pelo
   * redutor a muda, então nenhuma mensagem, tique nem clique ignorado reabre a porta (sem laço, condição 3 do [APPSEC]).
   */
  readonly geracao: number;
  /**
   * Religações automáticas seguidas sem handshake completo (ADR-025 §6.8 D34), de 0 ao teto. Zera na `sessao` (a última
   * mensagem do handshake) e no "Reconectar"; a `religar` aceita soma 1.
   */
  readonly religacoes: number;
  /**
   * A porta nova da religação ainda não completou o handshake (ADR-025 §6.9 D36): liga na `religar` aceita e desliga na
   * `sessao`, na queda e na recusa. Enquanto liga, a tela segue a de antes da queda (a `panelView`).
   */
  readonly religando: boolean;
  /**
   * O "Analisar" clicado na religação silenciosa (D37): o modo, guardado até o fim do handshake da porta nova, quando o
   * App o manda e confirma com `pendente_enviado`. Só existe com o "enviando" ligado.
   */
  readonly pendente: AnalysisMode | null;
  /** O relatório na tela veio de uma porta que caiu (D38): a avaliação é presa à porta que o recebeu (D29). */
  readonly herdada: boolean;
  readonly conexao: Conexao;
  readonly queda: Queda | null;
  /** O Service Worker tem a API (o `envio` do `ready`): o painel não lê o build (ADR-025 §6.4 D18). */
  readonly api: boolean;
  readonly captura: CaptureView;
  /** null enquanto o Service Worker não disse. */
  readonly consentimento: boolean | null;
  /** Só um booleano e um código do catálogo (ADR-004 D10 B6); null até o fim do handshake. */
  readonly sessao: SessaoView | null;
  /**
   * "Entrando…" (ADR-004 D12): a hora do clique em "Entrar", no relógio do App. Desliga na próxima `sessao` ou no
   * teto. Estado local: nada dele vai ao Service Worker.
   */
  readonly entrandoDesde: number | null;
  /** O último pedido de sessão foi "Sair": só então `{ false, SERVICO_INDISPONIVEL }` é a falha remota do logout (D11.5). */
  readonly pediuSair: boolean;
  /**
   * "Enviando" (ADR-025 §6.4 D20): a hora do clique aceito em "Analisar", no relógio do App. Desliga no terminal do
   * stream, na captura, sem consentimento, sem sessão, na queda e no teto. Estado local: nada dele vai ao Service Worker.
   */
  readonly enviandoDesde: number | null;
  readonly analise: AnaliseView;
  /** A avaliação do relatório na tela (ADR-025 §6.7 D32). Estado local: só o clique aceito vira mensagem ao SW. */
  readonly avaliacao: AvaliacaoView;
  /** O radar de vagas (ADR-039): os sites ligados e a nota já dada à vaga na tela. `null` até o Service Worker dizer. */
  readonly radar: { readonly ligadas: readonly RadarPlatform[]; readonly nota: number | null } | null;
}

const AVALIACAO_LIVRE: AvaliacaoView = { estado: "livre" };

export const INITIAL_PANEL_STATE: PanelState = {
  geracao: 0,
  religacoes: 0,
  religando: false,
  pendente: null,
  herdada: false,
  conexao: "conectando",
  queda: null,
  api: false,
  captura: { estado: "ocioso" },
  consentimento: null,
  sessao: null,
  entrandoDesde: null,
  pediuSair: false,
  enviandoDesde: null,
  analise: { estado: "nenhuma" },
  avaliacao: AVALIACAO_LIVRE,
  radar: null,
};

export type PanelAction =
  | { readonly type: "mensagem"; readonly message: WorkerToPanel }
  /** Mensagem fora do contrato: o App derruba a porta e nada dela é renderizado (fail closed). */
  | { readonly type: "recusada" }
  | { readonly type: "desconectou" }
  /** Clique em "Entrar com …". `agora` vem do relógio do App (injetado), para o teto do "entrando". */
  | { readonly type: "entrar"; readonly agora: number }
  /** Clique em "Sair da conta" ou em "Tentar sair de novo". */
  | { readonly type: "sair" }
  /** Clique em "Analisar vaga" (auto) ou em "Reanalisar com IA" (aprofundada). `agora` vem do relógio do App. */
  | { readonly type: "analisar"; readonly mode: AnalysisMode; readonly agora: number }
  /** Clique em "Concordo" ou "Discordo" (o motivo só com "Discordo"). `agora` vem do relógio do App. */
  | { readonly type: "avaliar"; readonly agreement: FeedbackAgreement; readonly reason: FeedbackReason; readonly agora: number }
  /** Relógio do App: desliga o "entrando", o "enviando" e a avaliação em curso no teto de cada um. */
  | { readonly type: "tique"; readonly agora: number }
  /** Clique em "Reconectar": o App abre uma porta nova, e o handshake recomeça do zero. */
  | { readonly type: "reconectar" }
  /**
   * A espera do `autoReconnectDelay` venceu, ou um clique achou a porta caída: o App abre uma porta nova, guardando a tela
   * (ADR-025 §6.8 D34 e §6.9 D36).
   */
  | { readonly type: "religar" }
  /** O App mandou o "Analisar" guardado pela porta nova (D37). */
  | { readonly type: "pendente_enviado" };

/** Os botões da sessão (ADR-004 D12). "entrar" vira um botão por provedor. */
export type AcaoSessao = "entrar" | "sair" | "tentar_sair";

/** Por que o "Analisar" está desabilitado. */
export type BloqueioAnalise = "sem_api" | "sem_consentimento" | "sem_sessao";

/**
 * O que a área da análise oferece (ADR-025 §6.4 D19): nada (`null`), o aviso de consentimento ou o botão, com o modo
 * que ele manda e o motivo do bloqueio (`null` = habilitado).
 */
export type ControleAnalise = null | "aviso" | { readonly mode: AnalysisMode; readonly bloqueio: BloqueioAnalise | null };

/** Revalida o que chegou pela porta. `null` = fora do contrato. */
export function parseWorkerMessage(raw: unknown): WorkerToPanel | null {
  const parsed = WorkerToPanelSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** O logout local já valeu, mas o servidor não confirmou (D11.5 passo 4). Só depois do clique em "Sair" deste painel. */
export function logoutUnconfirmed(state: Pick<PanelState, "sessao" | "pediuSair">): boolean {
  return state.pediuSair && state.sessao !== null && !state.sessao.autenticado && state.sessao.erro === "SERVICO_INDISPONIVEL";
}

/** Os botões da sessão que a tela oferece agora. O redutor ignora o clique que não está aqui. */
export function sessionActions(state: PanelState): readonly AcaoSessao[] {
  if (state.conexao !== "pronto" || state.sessao === null || state.entrandoDesde !== null) return [];
  if (state.sessao.autenticado) return ["sair"];
  return logoutUnconfirmed(state) ? ["tentar_sair", "entrar"] : ["entrar"];
}

/**
 * Só a queda da porta oferece "Reconectar"; com `resposta_invalida`, a queda continua definitiva (ADR-004 D12). A
 * `queda` só existe com a conexão desconectada: o redutor liga as duas juntas, e o "Reconectar" apaga as duas.
 */
export function canReconnect(state: Pick<PanelState, "queda">): boolean {
  return state.queda === "porta_fechada";
}

/**
 * A espera da religação automática agora (ADR-025 §6.8 D34): só na queda `porta_fechada` e antes do teto; `null` nos
 * outros casos. O App arma um `setTimeout` com ela, e o redutor aceita a `religar` pelo mesmo critério.
 */
export function autoReconnectDelay(state: Pick<PanelState, "queda" | "religacoes">): number | null {
  const espera = RELIGAR_ESPERAS_MS[state.religacoes];
  return state.queda === "porta_fechada" && espera !== undefined ? espera : null;
}

/**
 * Há uma religação silenciosa em curso (ADR-025 §6.9 D36): a porta caiu e ainda há espera, ou a porta nova da religação
 * ainda não completou o handshake. Depois do teto, e na `resposta_invalida`, não: a queda volta a ser visível.
 */
export function silentReconnect(state: Pick<PanelState, "religando" | "conexao" | "queda" | "religacoes">): boolean {
  return state.religando || (state.conexao === "desconectado" && autoReconnectDelay(state) !== null);
}

/** O "Analisar" guardado que o App manda agora (D37): só com a porta nova pronta e o handshake completo; `null` nos outros casos. */
export function pendingAnalysis(state: Pick<PanelState, "pendente" | "religando" | "conexao">): AnalysisMode | null {
  return state.conexao === "pronto" && !state.religando ? state.pendente : null;
}

/** O que a tela renderiza (D36): na religação silenciosa, o estado de antes da queda, conectado; fora dela, o próprio estado. */
export function panelView(state: PanelState): PanelState {
  return silentReconnect(state) ? { ...state, conexao: "pronto", queda: null } : state;
}

/**
 * Portão do "Analisar" (ADR-004 D12; ADR-025 D2): só com a API ligada, o consentimento dado e uma sessão local
 * (`autenticado: true`, com ou sem erro transitório da renovação). `api` é o `PanelState.api`, que vem do `ready` do
 * Service Worker: o painel não lê o build. `null` = habilitado.
 */
export function analyzeBlock(api: boolean, state: Pick<PanelState, "consentimento" | "sessao">): BloqueioAnalise | null {
  if (!api) return "sem_api";
  if (state.consentimento !== true) return "sem_consentimento";
  if (state.sessao?.autenticado !== true) return "sem_sessao";
  return null;
}

/**
 * O controle da área da análise agora. O redutor aceita o clique só com o botão oferecido aqui, no mesmo modo e sem
 * bloqueio. O modo é "aprofundada" com um relatório na tela e "auto" nos outros casos, inclusive depois de um erro.
 */
export function analysisControl(state: PanelState): ControleAnalise {
  if (state.conexao !== "pronto" || state.captura.estado !== "pronto" || state.consentimento === null) return null;
  if (state.enviandoDesde !== null || state.analise.estado === "andamento") return null;
  if (!state.consentimento) return "aviso";
  return { mode: state.analise.estado === "concluida" ? "aprofundada" : "auto", bloqueio: analyzeBlock(state.api, state) };
}

/** A nota que esta vaga já tem nesta sessão do navegador, só enquanto a tela oferece analisá-la pela 1ª vez (ADR-039 D2). */
export function knownScore(state: PanelState): number | null {
  const oferta = analysisControl(state);
  return oferta !== null && oferta !== "aviso" && oferta.mode === "auto" ? (state.radar?.nota ?? null) : null;
}

/**
 * A avaliação do relatório na tela (D32): nada sem conexão pronta ou sem relatório. A oferta dos botões exige a API, a
 * sessão autenticada, nenhum envio em curso e nenhuma resposta final. O consentimento de envio não é portão (D29).
 */
export function feedbackView(state: PanelState): FeedbackViewState | null {
  if (state.conexao !== "pronto" || state.analise.estado !== "concluida") return null;
  const { avaliacao } = state;
  const enviando = avaliacao.estado === "enviando";
  const resposta = avaliacao.estado === "resposta" ? { resultado: avaliacao.resultado, requestId: avaliacao.requestId } : null;
  const aberta = !enviando && (resposta === null || !FINAL_RESULTS.has(resposta.resultado));
  // O relatório herdado de uma porta caída não pode ser avaliado (D38; D29): a resposta já dada continua visível.
  return { analysisId: state.analise.report.analysisId, enviando, resposta, oferta: aberta && !state.herdada && state.api && state.sessao?.autenticado === true };
}

/** O redutor e o App aceitam o clique pelo mesmo critério: a oferta na tela e o motivo só com "discordo". */
export function acceptsFeedback(state: PanelState, agreement: FeedbackAgreement, reason: FeedbackReason): boolean {
  return feedbackView(state)?.oferta === true && (reason === null || agreement === "discordo");
}

/** O teto venceu, ou o relógio voltou: o estado local desliga e os botões voltam (o SW ignora o clique com fluxo pendente). */
function expired(desde: number, agora: number, teto: number): boolean {
  const decorrido = agora - desde;
  return !(decorrido >= 0 && decorrido < teto);
}

const NENHUMA: AnaliseView = { estado: "nenhuma" };

function reduceStream(event: AnalysisStreamEvent): AnaliseView {
  switch (event.type) {
    case "stage":
      return { estado: "andamento", etapa: event.stage, elapsedMs: event.elapsedMs };
    case "result":
      return { estado: "concluida", report: event.report };
    case "error":
      return { estado: "erro", error: event.error };
  }
}

/** A mesma captura pelo que o painel sabe dela: o estado e os metadados (ADR-025 §6.9 D38; o texto nunca vem, ADR-024 D4). */
function sameCapture(a: CaptureView, b: CaptureView): boolean {
  if (a.estado === "pronto" && b.estado === "pronto") return a.origem === b.origem && a.caracteres === b.caracteres && a.truncado === b.truncado;
  if (a.estado === "falhou" && b.estado === "falhou") return a.motivo === b.motivo;
  return a.estado === b.estado;
}

/**
 * O "Analisar" guardado só segue com o estado novo que ainda o permite (D37): a API, o consentimento e a sessão. A captura
 * não precisa de conferência aqui: o pedido nasce com a captura `pronto` na tela, e toda captura diferente o descarta.
 */
function keepsPending(state: PanelState): boolean {
  return analyzeBlock(state.api, state) === null;
}

function reduceMessage(state: PanelState, message: WorkerToPanel): PanelState {
  switch (message.kind) {
    case "ready":
      // O envio em curso (e o pedido guardado) não sobrevive a um `ready` que diga que não há API.
      return message.envio ? { ...state, conexao: "pronto", api: true } : { ...state, conexao: "pronto", api: false, enviandoDesde: null, pendente: null };
    case "captura":
      // Na religação silenciosa, a captura do handshake igual à da tela não muda nada (D38).
      if (state.religando && sameCapture(state.captura, message.captura)) return state;
      // Captura nova (ou o fim dela): a análise mostrada era de outra vaga e sai da tela, com o envio em curso e o pedido
      // guardado (nunca analisar uma vaga que não é a que o usuário viu, D37).
      return { ...state, captura: message.captura, analise: NENHUMA, enviandoDesde: null, pendente: null, radar: state.radar === null ? null : { ...state.radar, nota: null } };
    case "consentimento":
      if (message.dado) return { ...state, consentimento: true };
      // Retirado (ADR-025 §6.3 D17): o SW cancelou a análise em curso, e o andamento sai da tela. O relatório fica.
      return { ...state, consentimento: false, enviandoDesde: null, pendente: null, analise: state.analise.estado === "andamento" ? NENHUMA : state.analise };
    case "sessao": {
      // A próxima `sessao` encerra o "entrando": o SW emite no fim de cada tentativa, mesmo sem mudança. Uma sessão
      // autenticada encerra também o efeito do último "Sair". Sem sessão, o "enviando" desliga: o botão volta
      // bloqueado, e o terminal da análise que já saiu ainda aparece (o "Sair" não a cancela, ADR-025 §6.3 D17).
      const depois: PanelState = {
        ...state,
        sessao: message.sessao,
        // O fim do handshake: a conexão provou que o SW responde, e a religação seguinte volta à 1ª espera (D34); a
        // religação silenciosa acabou (D36).
        religacoes: 0,
        religando: false,
        entrandoDesde: null,
        pediuSair: state.pediuSair && !message.sessao.autenticado,
        enviandoDesde: message.sessao.autenticado ? state.enviandoDesde : null,
      };
      // O pedido guardado que o estado novo não permite cai com o "enviando" (D37).
      return depois.pendente === null || keepsPending(depois) ? depois : { ...depois, pendente: null, enviandoDesde: null };
    }
    case "stream": {
      // Só o terminal encerra o envio (e o pedido guardado, D37: a tela já mostra um terminal); o stage troca o
      // "enviando" pelo progresso.
      const terminal = message.event.type !== "stage";
      return { ...state, analise: reduceStream(message.event), enviandoDesde: terminal ? null : state.enviandoDesde, pendente: terminal ? null : state.pendente };
    }
    case "relatorio":
      // O relatório que já existia quando a porta abriu (§6.10). Nunca passa por cima de um pedido ou de uma análise em
      // curso. O mesmo da tela não é mais herdado: esta porta o recebeu, e a avaliação dela vale (D29 e D38).
      if (state.enviandoDesde !== null || state.captura.estado !== "pronto" || state.analise.estado === "andamento") return state;
      if (state.analise.estado === "concluida" && state.analise.report.analysisId === message.report.analysisId) return { ...state, herdada: false };
      return { ...state, analise: { estado: "concluida", report: message.report } };
    case "radar":
      return { ...state, radar: { ligadas: message.ligadas, nota: message.nota } };
    case "avaliacao":
      // Só vale para a avaliação em curso do relatório na tela; a resposta atrasada de outro relatório é ignorada.
      if (state.avaliacao.estado !== "enviando" || state.analise.estado !== "concluida" || state.analise.report.analysisId !== message.analysisId) return state;
      return { ...state, avaliacao: { estado: "resposta", resultado: message.resultado, requestId: message.requestId } };
  }
}

/**
 * A avaliação é do relatório na tela (D32): quando a análise da tela muda (outro relatório, um stage, um erro, a
 * captura, o clique em "Analisar", a queda ou o teto do envio), ela volta a livre.
 */
export function reducePanel(state: PanelState, action: PanelAction): PanelState {
  const next = reduceAction(state, action);
  if (next.analise === state.analise) return next;
  // A análise da tela mudou: a avaliação volta a livre, e o relatório novo nunca é herdado (D38).
  return next.avaliacao === AVALIACAO_LIVRE && !next.herdada ? next : { ...next, avaliacao: AVALIACAO_LIVRE, herdada: false };
}

/**
 * A religação aceita (ADR-025 §6.9 D36): a porta da geração seguinte, o contador somado e a tela guardada; o handshake
 * novo atualiza o que mudou.
 */
function religar(state: PanelState): PanelState {
  return { ...state, geracao: state.geracao + 1, religacoes: state.religacoes + 1, conexao: "conectando", queda: null, religando: true };
}

/**
 * A queda da porta (D34, D37 e D38): o pedido guardado fica enquanto houver religação silenciosa; a análise em curso sem
 * pedido vira o erro do catálogo (o terminal dela nunca chega à porta nova); o relatório vira herdado, e a avaliação em
 * curso, não confirmada.
 */
function fall(state: PanelState): PanelState {
  const caiu: PanelState = { ...state, conexao: "desconectado", queda: "porta_fechada", religando: false, herdada: state.analise.estado === "concluida" };
  const avaliou: PanelState = caiu.avaliacao.estado === "enviando" ? { ...caiu, avaliacao: { estado: "resposta", resultado: "nao_confirmada", requestId: null } } : caiu;
  if (avaliou.pendente !== null) return autoReconnectDelay(avaliou) === null ? { ...avaliou, pendente: null, enviandoDesde: null } : avaliou;
  if (avaliou.enviandoDesde === null && avaliou.analise.estado !== "andamento") return avaliou;
  return { ...avaliou, enviandoDesde: null, analise: { estado: "erro", error: SENDING_TIMEOUT_ERROR } };
}

/**
 * O "Analisar" na religação silenciosa (D37): só o botão que a tela oferece, no modo dela e sem bloqueio. O pedido fica
 * guardado com o "enviando"; com a porta ainda caída, a mesma ação já religa (conta para o teto).
 */
function queueAnalysis(state: PanelState, mode: AnalysisMode, agora: number): PanelState {
  const controle = analysisControl(panelView(state));
  if (controle === null || controle === "aviso" || controle.bloqueio !== null || controle.mode !== mode) return state;
  const guardado: PanelState = { ...state, pendente: mode, enviandoDesde: agora, analise: NENHUMA };
  return state.conexao === "desconectado" ? religar(guardado) : guardado;
}

function reduceAction(state: PanelState, action: PanelAction): PanelState {
  if (action.type === "analisar" && silentReconnect(state)) return queueAnalysis(state, action.mode, action.agora);
  // Depois da queda, nenhuma mensagem nem tique muda o estado: o usuário reabre o painel, ou, só com a porta fechada,
  // clica em "Reconectar" (depois do teto, o único jeito), que recomeça do estado inicial com a porta da geração
  // seguinte. A religação automática (D34), ou a do clique com a porta caída (D36), só vale com a porta fechada e até o
  // teto seguido (sem laço de falha), e guarda a tela.
  if (state.conexao === "desconectado") {
    if (action.type === "reconectar" && canReconnect(state)) return { ...INITIAL_PANEL_STATE, geracao: state.geracao + 1 };
    if (action.type === "religar" && autoReconnectDelay(state) !== null) return religar(state);
    return state;
  }
  switch (action.type) {
    case "mensagem":
      return reduceMessage(state, action.message);
    case "recusada":
      // Definitiva e visível (D36): nada da religação silenciosa a mascara.
      return { ...state, conexao: "desconectado", queda: "resposta_invalida", religando: false, analise: NENHUMA, enviandoDesde: null, pendente: null };
    case "desconectou":
      return fall(state);
    case "entrar":
      return sessionActions(state).includes("entrar") ? { ...state, entrandoDesde: action.agora, pediuSair: false } : state;
    case "sair":
      // O "Tentar sair de novo" chega com o pedido já ligado (o `logoutUnconfirmed` exige o `pediuSair`): nada muda.
      return sessionActions(state).includes("sair") ? { ...state, pediuSair: true } : state;
    case "analisar": {
      // Só o botão que a tela oferece, no modo dele e sem bloqueio. A análise anterior sai da tela.
      const controle = analysisControl(state);
      const aceito = controle !== null && controle !== "aviso" && controle.bloqueio === null && controle.mode === action.mode;
      return aceito ? { ...state, enviandoDesde: action.agora, analise: NENHUMA } : state;
    }
    case "avaliar":
      return acceptsFeedback(state, action.agreement, action.reason) ? { ...state, avaliacao: { estado: "enviando", desde: action.agora } } : state;
    case "tique": {
      const entrou = state.entrandoDesde !== null && expired(state.entrandoDesde, action.agora, ENTRANDO_TETO_MS);
      const enviou = state.enviandoDesde !== null && expired(state.enviandoDesde, action.agora, ENVIANDO_TETO_MS);
      const avaliou = state.avaliacao.estado === "enviando" && expired(state.avaliacao.desde, action.agora, AVALIANDO_TETO_MS);
      if (!entrou && !enviou && !avaliou) return state;
      const semEntrando = entrou ? { ...state, entrandoDesde: null } : state;
      // No teto da avaliação, os botões voltam com "não confirmada", sem pedido: a resposta que ainda chegar é ignorada (D32).
      const semAvaliando: PanelState = avaliou ? { ...semEntrando, avaliacao: { estado: "resposta", resultado: "nao_confirmada", requestId: null } } : semEntrando;
      // No teto do envio, o botão volta com o erro do catálogo, e o pedido guardado cai (D37); o terminal que ainda
      // chegar vale (D20).
      return enviou ? { ...semAvaliando, enviandoDesde: null, pendente: null, analise: { estado: "erro", error: SENDING_TIMEOUT_ERROR } } : semAvaliando;
    }
    case "pendente_enviado":
      // Pelo mesmo critério com que o App manda: antes do handshake completo, a confirmação não vale.
      return pendingAnalysis(state) === null ? state : { ...state, pendente: null };
    case "reconectar":
    case "religar":
      return state;
  }
}
