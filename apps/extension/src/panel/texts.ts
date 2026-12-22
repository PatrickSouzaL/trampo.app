// Catálogo de textos do Side Panel (pt-BR; ADR-025 D4). Cada enum do contrato tem um Record exaustivo:
// um valor novo no contrato quebra a compilação até ganhar texto. Os erros saem SÓ daqui, pelo `code`;
// o `message` do servidor não é exibido (ADR-025 D5). A sessão (ADR-004 D12) também sai só daqui, pelo booleano e
// pelo código da SessaoView, sem conta nem provedor.
import type { AnalysisReport, AnalysisWarning, DecisionPath, DimensionOutcome, ReportItem, ScoreDimension, Verdict } from "@trampo/contracts/analysis-report";
import type { ApiErrorCode } from "@trampo/contracts/api";

import type { AnalysisMode, AuthProvider, CaptureView, FeedbackReason, FeedbackResult, SessaoErro, SessaoView } from "../messaging/protocol";
import type { RadarPlatform } from "../radar/platforms";
import { logoutUnconfirmed, type AcaoSessao, type AnaliseView, type BloqueioAnalise, type PanelState } from "./panel-state";

export type Stage = Extract<AnaliseView, { estado: "andamento" }>["etapa"];

export function describeConnection(state: Pick<PanelState, "conexao" | "queda">): string {
  switch (state.conexao) {
    case "conectando":
      return "Conectando ao Trampo…";
    case "pronto":
      return "Pronto. Abra uma vaga e clique no ícone do Trampo na barra do navegador para analisá-la.";
    case "desconectado":
      if (state.queda === "resposta_invalida") {
        return "Recebemos uma resposta fora do formato esperado e paramos por segurança. Feche e abra o painel de novo.";
      }
      // Só aparece depois do teto da religação: antes, a tela é a de antes da queda (ADR-025 §6.9 D36).
      return "A conexão com o Trampo caiu. Clique em Reconectar para continuar.";
  }
}

const CAPTURE_FAILURES: Record<Extract<CaptureView, { estado: "falhou" }>["motivo"], string> = {
  sem_acesso: "O Trampo não pode ler esta página. Clique no ícone do Trampo com a aba da vaga aberta, ou cole o texto da vaga abaixo.",
  texto_insuficiente: "Não encontramos o texto da vaga. Cole o texto da vaga abaixo.",
  erro: "Não foi possível ler a vaga. Cole o texto da vaga abaixo.",
};

export function describeCapture(captura: CaptureView): string | null {
  switch (captura.estado) {
    case "ocioso":
      return null;
    case "lendo":
      return "Lendo a vaga…";
    case "pronto": {
      const origem = captura.origem === "pagina" ? "lida da página" : "colada";
      const corte = captura.truncado ? " O texto foi cortado no limite." : "";
      return `Vaga ${origem}: ${captura.caracteres} caracteres.${corte}`;
    }
    case "falhou":
      return CAPTURE_FAILURES[captura.motivo];
  }
}

/** A ordem do funil (ADR-001 §4): a etapa N de 6. */
export const STAGE_ORDER: readonly Stage[] = ["recebido", "normalizando", "triagem_deterministica", "consultando_cache", "extraindo_fatos", "pontuando"];

export const STAGE_LABELS: Record<Stage, string> = {
  recebido: "Pedido recebido",
  normalizando: "Preparando o texto da vaga",
  triagem_deterministica: "Conferindo os critérios eliminatórios",
  consultando_cache: "Procurando uma leitura recente desta vaga",
  extraindo_fatos: "Lendo os fatos da vaga com IA",
  pontuando: "Calculando a nota",
};

export function describeStage(etapa: Stage, elapsedMs: number): string {
  const posicao = STAGE_ORDER.indexOf(etapa) + 1;
  return `Etapa ${posicao} de ${STAGE_ORDER.length}: ${STAGE_LABELS[etapa]} (${formatSeconds(elapsedMs)})`;
}

export const VERDICT_LABELS: Record<Verdict, string> = {
  altamente_recomendado: "Altamente recomendada",
  recomendado: "Recomendada",
  neutro: "Neutra",
  baixo_alinhamento: "Baixo alinhamento",
  foge: "Foge dos seus critérios",
};

export const DEAL_BREAKER_TEXT = "Um dos seus critérios eliminatórios não foi atendido.";

export const DIMENSION_LABELS: Record<ScoreDimension, string> = {
  stack: "Tecnologias",
  modelo_trabalho: "Modelo de trabalho",
  senioridade: "Senioridade",
  contrato: "Contrato",
  salario: "Salário",
  localizacao: "Localização",
  idiomas: "Idiomas",
  beneficios: "Benefícios",
  red_flags: "Sinais de alerta",
};

export const OUTCOME_LABELS: Record<DimensionOutcome, string> = {
  atende: "Atende",
  atende_parcialmente: "Atende em parte",
  nao_atende: "Não atende",
  nao_informado: "Não informado",
  conflito: "Informação contraditória",
  ignorado: "Ignorado",
};

export const WARNING_LABELS: Record<AnalysisWarning, string> = {
  possivel_prompt_injection: "A vaga parece ter instruções escondidas para a IA. Confira os fatos com atenção.",
  informacao_contraditoria: "A vaga se contradiz em algum ponto. Os campos em conflito ficaram como não informados.",
  baixa_confianca_extracao: "A leitura da vaga teve baixa confiança. Confira os fatos antes de decidir.",
  texto_truncado: "O texto da vaga era longo e foi cortado no limite. O fim da vaga não entrou na análise.",
  analise_degradada: "A leitura com IA falhou, e a nota usou só a leitura automática da vaga.",
  decisao_sem_ia: "Os seus critérios eliminatórios decidiram a nota sem precisar da IA.",
};

export const DECISION_PATH_LABELS: Record<DecisionPath, string> = {
  triagem_deterministica: "Decidida pelos seus critérios eliminatórios, sem IA.",
  cache_jobfacts: "Fatos de uma leitura recente da mesma vaga.",
  extracao_llm: "Fatos lidos pela IA nesta análise.",
  fallback_deterministico: "Só com a leitura automática: a IA não estava disponível.",
};

export interface ErrorText {
  readonly titulo: string;
  readonly acao: string;
}

export const ERROR_TEXTS: Record<ApiErrorCode, ErrorText> = {
  NAO_AUTENTICADO: { titulo: "Sua sessão expirou.", acao: "Entre de novo na sua conta do Trampo e tente outra vez." },
  PROIBIDO: { titulo: "Sua conta não tem acesso a esta análise.", acao: "Se achar que é um engano, fale com o suporte do Trampo." },
  PAYLOAD_GRANDE_DEMAIS: { titulo: "O texto da vaga ficou grande demais para enviar.", acao: "Cole só a descrição da vaga e tente de novo." },
  PAYLOAD_INVALIDO: { titulo: "O pedido saiu com um formato inválido.", acao: "Clique no ícone do Trampo para ler a vaga de novo." },
  TEXTO_CURTO_DEMAIS: { titulo: "O texto da vaga é curto demais para analisar.", acao: "Abra a página completa da vaga ou cole o texto inteiro." },
  CRITERIOS_NAO_CONFIGURADOS: { titulo: "Você ainda não configurou os seus critérios.", acao: "Configure os critérios no portal do Trampo e analise de novo." },
  LIMITE_DE_TAXA: { titulo: "Muitas análises em pouco tempo.", acao: "Espere um pouco e tente de novo." },
  COTA_DIARIA_ESGOTADA: { titulo: "Você usou todas as análises de hoje.", acao: "A cota volta amanhã." },
  SERVICO_INDISPONIVEL: { titulo: "O serviço do Trampo está fora do ar agora.", acao: "Tente de novo em alguns minutos." },
  ERRO_INTERNO: { titulo: "Algo deu errado do nosso lado.", acao: "Tente de novo. Se continuar, informe o código do pedido ao suporte." },
};

/** O que a área da sessão mostra: a linha do estado e, se houver, o problema e o que fazer (ADR-004 D12). */
export interface SessionText {
  readonly estado: string;
  readonly erro: ErrorText | null;
}

type ErroComSessao = NonNullable<Extract<SessaoView, { autenticado: true }>["erro"]>;

const CONECTADO = "Conectado à sua conta do Trampo.";
const ENTRE = "Entre com a sua conta do GitHub ou do Google para analisar vagas.";
/** O ERROR_TEXTS fala de análises no LIMITE_DE_TAXA; na sessão, o limite é do login ou da renovação (emenda do 05b-2). */
const LIMITE_DA_SESSAO: ErrorText = { titulo: "Muitas tentativas em pouco tempo.", acao: "Espere um pouco e tente de novo." };

/**
 * Texto de cada `SessaoView` (ADR-004 D12), exaustivo: um código novo no SessaoErroSchema quebra a compilação. Os
 * códigos reaproveitam o ERROR_TEXTS, menos o ERRO_INTERNO, que não pede o código do pedido (a SessaoView não tem
 * `requestId`), e o LIMITE_DE_TAXA. Nenhum texto mostra conta nem provedor da sessão (residual "conta trocada", §3).
 */
export const SESSION_TEXTS: {
  readonly conectado: Record<ErroComSessao | "nenhum", SessionText>;
  readonly desconectado: Record<SessaoErro | "nenhum", SessionText>;
} = {
  conectado: {
    nenhum: { estado: CONECTADO, erro: null },
    SERVICO_INDISPONIVEL: { estado: CONECTADO, erro: ERROR_TEXTS.SERVICO_INDISPONIVEL },
    LIMITE_DE_TAXA: { estado: CONECTADO, erro: LIMITE_DA_SESSAO },
  },
  desconectado: {
    nenhum: { estado: ENTRE, erro: null },
    NAO_AUTENTICADO: { estado: ENTRE, erro: ERROR_TEXTS.NAO_AUTENTICADO },
    SERVICO_INDISPONIVEL: { estado: ENTRE, erro: ERROR_TEXTS.SERVICO_INDISPONIVEL },
    LIMITE_DE_TAXA: { estado: ENTRE, erro: LIMITE_DA_SESSAO },
    ERRO_INTERNO: { estado: ENTRE, erro: { titulo: "Algo deu errado do nosso lado.", acao: "Tente de novo. Se continuar, fale com o suporte do Trampo." } },
  },
};

/** `{ false, SERVICO_INDISPONIVEL }` depois do clique em "Sair" (D11.5 passo 4), com o botão "Tentar sair de novo". */
export const LOGOUT_UNCONFIRMED_TEXT: SessionText = {
  estado: "Você saiu neste navegador, mas o servidor não confirmou o encerramento da sessão. Tente de novo.",
  erro: null,
};

/** O "entrando…", estado local do painel (D12). */
export const SIGNING_IN_TEXT: SessionText = { estado: "Entrando… Conclua o acesso na janela que abriu.", erro: null };

/** O texto da sessão agora; null antes da conexão pronta e da `sessao` do handshake (como o consentimento null). */
export function describeSession(state: PanelState): SessionText | null {
  if (state.conexao !== "pronto" || state.sessao === null) return null;
  if (state.entrandoDesde !== null) return SIGNING_IN_TEXT;
  if (logoutUnconfirmed(state)) return LOGOUT_UNCONFIRMED_TEXT;
  return state.sessao.autenticado ? SESSION_TEXTS.conectado[state.sessao.erro ?? "nenhum"] : SESSION_TEXTS.desconectado[state.sessao.erro ?? "nenhum"];
}

/** Botões, nunca links (D12). Um provedor novo na AUTH_PROVIDERS quebra a compilação até ganhar rótulo. */
export const SIGN_IN_LABELS: Record<AuthProvider, string> = { github: "Entrar com GitHub", google: "Entrar com Google" };

export const SESSION_ACTION_LABELS: Record<Exclude<AcaoSessao, "entrar"> | "reconectar", string> = {
  sair: "Sair da conta",
  tentar_sair: "Tentar sair de novo",
  reconectar: "Reconectar",
};

/** Os botões da análise (ADR-025 §6.4 D19): um rótulo por modo do contrato. "aprofundada" é o "Reanalisar com IA". */
export const ANALYZE_LABELS: Record<AnalysisMode, string> = { auto: "Analisar vaga", aprofundada: "Reanalisar com IA" };

/** O "enviando", antes do 1º estágio do stream (ADR-025 §6.4 D21). Estado local do painel. */
export const SENDING_TEXT = "Enviando a vaga ao Trampo…";

/** O botão "Copiar resumo" (popup e painel): o rótulo e a confirmação. */
export const COPY_TEXTS = Object.freeze({
  rotulo: "Copiar resumo",
  copiado: "Resumo copiado.",
  falhou: "Não deu para copiar. Tente de novo.",
} as const);

/** O resultado numa frase: o que o leitor de tela anuncia e a primeira linha do resumo copiado. */
export function describeVerdict(report: Pick<AnalysisReport, "score" | "verdict">): string {
  return `Nota ${report.score} de 100: ${VERDICT_LABELS[report.verdict]}`;
}

/**
 * O resumo copiado: texto puro, só com o que está na tela. O contrato já barra HTML e endereço no resumo e nos itens
 * (`safeText`); o cargo, a empresa e o endereço da vaga não entram, nem o código da análise.
 */
export function describeReport(report: AnalysisReport): string {
  const itens = (titulo: string, lista: readonly ReportItem[]): string[] =>
    lista.length === 0 ? [] : [[titulo, ...lista.map((item) => `- ${DIMENSION_LABELS[item.dimension]}: ${item.text}`)].join("\n")];
  return [
    report.dealBreakerHit ? `${describeVerdict(report)}\n${DEAL_BREAKER_TEXT}` : describeVerdict(report),
    report.summary,
    ...itens("Pontos fortes", report.strengths),
    ...itens("Pontos de atenção", report.redFlags),
  ].join("\n\n");
}

/** O popup (ADR-025 §6.10): a visão compacta e a passagem para o painel lateral. */
export const POPUP_TEXTS = Object.freeze({
  lendo: "Lendo a vaga desta aba…",
  detalhes: "Ver detalhes completos",
  colar: "Colar o texto no painel lateral",
  painel: "Abrir o painel lateral",
} as const);

/** Quantos avisos o relatório tem; os textos deles estão no painel lateral. */
export function describeWarningCount(total: number): string {
  return total === 1 ? "Há 1 aviso sobre esta análise nos detalhes." : `Há ${total} avisos sobre esta análise nos detalhes.`;
}

/** O rótulo do botão que abre o painel lateral: o que o usuário vai achar lá agora. */
export function describeExpand(state: Pick<PanelState, "analise" | "captura">): string {
  if (state.analise.estado === "concluida") return POPUP_TEXTS.detalhes;
  return state.captura.estado === "falhou" ? POPUP_TEXTS.colar : POPUP_TEXTS.painel;
}

/** A vaga que já tem nota nesta sessão do navegador (ADR-039 D2): o aviso vem antes de gastar outra análise. */
export const ANALYZE_AGAIN_LABEL = "Analisar de novo";
export function describeKnownScore(nota: number): string {
  return `Você já analisou esta vaga nesta sessão do navegador: nota ${nota}. Analisar de novo usa mais uma análise da sua cota de hoje.`;
}

/** O radar de vagas (ADR-039 D1): o que faz, o que o navegador vai pedir e o que nunca acontece. */
export const RADAR_NAMES: Record<RadarPlatform, string> = { linkedin: "LinkedIn", gupy: "Gupy", solides: "Sólides" };
export const RADAR_TEXTS = Object.freeze({
  oQue: "Com um site ligado, o ícone do Trampo mostra um ponto quando você abre uma vaga nele, e a nota se ela já foi analisada. Nada é enviado, e a sua cota não é gasta: a análise continua só no seu clique.",
  permissao:
    "O navegador vai pedir a permissão de ler e alterar os seus dados no site. O Trampo usa só o endereço da página, para reconhecer a vaga, e nunca altera nada. Você pode desligar quando quiser.",
  ligado: "ligado",
  desligado: "desligado",
} as const);
export function describeRadar(ligados: number): string {
  return ligados === 0 ? "Avisar quando houver vaga aberta (desligado)" : `Avisar quando houver vaga aberta (${plural(ligados, "site ligado", "sites ligados")})`;
}
export function describeRadarToggle(platform: RadarPlatform, ligada: boolean): string {
  return `${ligada ? "Desligar" : "Ligar"} ${platform === "linkedin" ? "o" : "a"} ${RADAR_NAMES[platform]}`;
}
/** O título do ícone acompanha o aviso, para quem não vê o ponto. */
export const ICON_TITLES = Object.freeze({ padrao: "Analisar esta vaga com o Trampo", vaga: "Trampo: vaga pronta para analisar" } as const);
export function describeIconScore(nota: number): string {
  return `Trampo: esta vaga já tem nota ${nota}`;
}

/** A avaliação do relatório (F1-EXT-10; ADR-025 §6.7 D33). Nenhum link: o convite do 404 cita o portal em texto. */
export const FEEDBACK_TEXTS = Object.freeze({
  pergunta: "Você concorda com esta nota?",
  concordo: "Concordo com a nota",
  discordo: "Discordo da nota",
  motivo: "Se discordar, o motivo (opcional)",
  semMotivo: "Sem motivo",
  enviando: "Enviando a sua avaliação…",
} as const);

/** Um rótulo por motivo do contrato (exaustivo: um motivo novo quebra a compilação até ganhar texto). */
export const FEEDBACK_REASON_LABELS: Record<NonNullable<FeedbackReason>, string> = {
  nota_alta_demais: "A nota está alta demais",
  nota_baixa_demais: "A nota está baixa demais",
  fato_extraido_errado: "Algum fato da vaga foi lido errado",
  veredito_errado: "O veredito não combina com a vaga",
  outro: "Outro motivo",
};

export interface FeedbackResultText {
  readonly titulo: string;
  readonly acao: string | null;
}

/** O texto de cada resultado da avaliação (D33). O SW manda só o código; o texto é daqui. */
export const FEEDBACK_RESULT_TEXTS: Record<FeedbackResult, FeedbackResultText> = {
  registrada: { titulo: "Avaliação registrada. Obrigado!", acao: null },
  nao_guardada: {
    titulo: "Esta análise não foi guardada, então não dá para avaliá-la.",
    acao: "Para avaliar as próximas, entre no portal do Trampo, abra Conta e ligue a opção 'Guardar o meu histórico por 90 dias'.",
  },
  nao_confirmada: { titulo: "A avaliação não foi confirmada. Tente de novo.", acao: null },
  sem_sessao: { titulo: "A sua sessão não foi aceita. Entre de novo para avaliar.", acao: null },
  falha: { titulo: "Não deu para registrar a avaliação.", acao: null },
};

/** Por que o "Analisar" está desabilitado (D12). O `sem_api` é o do build sem a origem da API (ADR-025 D5). */
export const ANALYZE_BLOCKED_TEXTS: Record<BloqueioAnalise, string> = {
  sem_api: "A ligação com o servidor do Trampo ainda não está ativa nesta versão.",
  sem_consentimento: "Aceite o aviso de envio para analisar a vaga.",
  sem_sessao: "Entre com a sua conta para analisar a vaga.",
};

function plural(n: number, singular: string, varios: string): string {
  return `${n} ${n === 1 ? singular : varios}`;
}

/** "Tente de novo em 2 minutos." a partir do `retryAfterSeconds` (0 a 86.400) do contrato. */
export function formatRetry(seconds: number | null): string | null {
  if (seconds === null) return null;
  if (seconds < 60) return `Tente de novo em ${plural(seconds, "segundo", "segundos")}.`;
  if (seconds < 3600) return `Tente de novo em ${plural(Math.ceil(seconds / 60), "minuto", "minutos")}.`;
  return `Tente de novo em ${plural(Math.ceil(seconds / 3600), "hora", "horas")}.`;
}

/** Contribuição assinada de uma dimensão: "+12", "-5", "0". */
export function formatPoints(points: number): string {
  return points > 0 ? `+${points}` : String(points);
}

export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
}
