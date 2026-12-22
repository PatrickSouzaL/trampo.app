// Contrato PRIVADO da extensão entre o Side Panel e o Service Worker (F1-EXT-02).
// Fica fora do @trampo/contracts porque não cruza a rede. Estrito dos dois lados: chave extra,
// tipo desconhecido ou versão errada derrubam a porta (SR-10).
import { AnalysisFeedbackRequestSchema, AnalysisStreamEventSchema, AnalyzeJobRequestSchema, ApiErrorCodeSchema } from "@trampo/contracts/api";
import { AnalysisReportSchema } from "@trampo/contracts/analysis-report";
import { JOB_TEXT_MAX_CHARS } from "@trampo/contracts/limits";
import { z } from "zod";

import { RADAR_PLATFORMS } from "../radar/platforms";

/** Nome fixo da única porta aceita pelo Service Worker. */
export const PANEL_PORT_NAME = "trampo/sidepanel/v1";

/**
 * As páginas da extensão autorizadas a abrir a porta: o painel lateral e o popup do ícone (ADR-025 §6.10). As duas falam o
 * mesmo protocolo; só a abertura do popup, que é o clique no ícone (o gesto que concede o `activeTab`), lê a aba.
 */
export const PANEL_PAGES = Object.freeze({ "/sidepanel.html": "painel", "/popup.html": "popup" } as const);
export type PanelPage = (typeof PANEL_PAGES)[keyof typeof PANEL_PAGES];

export const PROTOCOL_VERSION = 1 as const;

/**
 * Teto do texto colado em unidades UTF-16 (o `maxLength` do campo usa a mesma unidade). O dobro do
 * teto em code points: o Service Worker corta em JOB_TEXT_MAX_CHARS code points depois da limpeza.
 */
export const PASTE_MAX_UTF16 = 2 * JOB_TEXT_MAX_CHARS;

/**
 * Versão do aviso de envio (Limited Use; ADR-001 §5.0 passo 7). Mudou o texto do aviso, muda a versão:
 * o consentimento guardado com a versão antiga deixa de valer (ADR-025 D2).
 */
export const CONSENT_VERSION = "aviso-2";

/**
 * Provedores do login (HITL-004; ADR-004 D2 e D12): só GitHub e Google. Fica aqui, e não em src/auth,
 * porque o painel também precisa da lista e nunca importa src/auth (ADR-004 D10 B3).
 */
export const AUTH_PROVIDERS = ["github", "google"] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

/** Os códigos do catálogo do ADR-025 que a sessão usa (ADR-004 D12). Nenhum código privado novo. */
export const SessaoErroSchema = ApiErrorCodeSchema.extract(["NAO_AUTENTICADO", "SERVICO_INDISPONIVEL", "LIMITE_DE_TAXA", "ERRO_INTERNO"]);
export type SessaoErro = z.infer<typeof SessaoErroSchema>;

/**
 * Visão da sessão no painel (ADR-004 D10 B6 e D12): um booleano e um código do catálogo, nunca token, claim,
 * e-mail, `sub`, expiração nem `session_id`. A união proíbe `{ autenticado: true, erro: "NAO_AUTENTICADO" }`
 * (e `ERRO_INTERNO`) em tempo de compilação; o `refine` do schema proíbe o mesmo em tempo de execução (M-08).
 */
export type SessaoView =
  | { readonly autenticado: true; readonly erro: Extract<SessaoErro, "SERVICO_INDISPONIVEL" | "LIMITE_DE_TAXA"> | null }
  | { readonly autenticado: false; readonly erro: SessaoErro | null };

/** Com sessão, só um erro transitório da renovação (D11.3). A guarda de tipo faz a saída do schema ser a união. */
function sessaoCoerente(view: { readonly autenticado: boolean; readonly erro: SessaoErro | null }): view is SessaoView {
  return !view.autenticado || view.erro === null || view.erro === "SERVICO_INDISPONIVEL" || view.erro === "LIMITE_DE_TAXA";
}

/** Estrito: chave extra derruba a porta nos dois sentidos (SR-10). */
export const SessaoViewSchema = z.strictObject({ autenticado: z.boolean(), erro: SessaoErroSchema.nullable() }).refine(sessaoCoerente);

const SESSAO_FALHA_INTERNA: SessaoView = { autenticado: false, erro: "ERRO_INTERNO" };

/**
 * A única saída da sessão para o painel: copia só `autenticado` e `erro` e revalida a cópia. Um objeto com
 * campo a mais (um espalhamento da sessão guardada, por exemplo) nunca sai como veio; um valor fora do schema
 * vira `{ false, ERRO_INTERNO }`, sem eco do que chegou.
 */
export function toSessaoView(view: SessaoView): SessaoView {
  const parsed = SessaoViewSchema.safeParse({ autenticado: view.autenticado, erro: view.erro });
  return parsed.success ? parsed.data : SESSAO_FALHA_INTERNA;
}

/**
 * O modo da análise (ADR-025 §6 D12), o mesmo do contrato público: "aprofundada" é o "Reanalisar com IA". É tudo o que
 * o painel manda no `analisar`; o texto, o `requestId`, a plataforma e o token são do Service Worker.
 */
export const AnalysisModeSchema = AnalyzeJobRequestSchema.shape.mode;
export type AnalysisMode = z.infer<typeof AnalysisModeSchema>;

/** O acordo e o motivo da avaliação (F1-EXT-10; ADR-025 §6.7 D28), os mesmos do contrato público: o motivo é enum, sem texto livre. */
export const FeedbackAgreementSchema = AnalysisFeedbackRequestSchema.shape.agreement;
export type FeedbackAgreement = z.infer<typeof FeedbackAgreementSchema>;
export const FeedbackReasonSchema = AnalysisFeedbackRequestSchema.shape.reason;
export type FeedbackReason = z.infer<typeof FeedbackReasonSchema>;

/** O motivo só acompanha "discordo"; com "concordo", ele é nulo. */
function reasonOnlyWhenDisagreeing(rating: { readonly agreement: FeedbackAgreement; readonly reason: FeedbackReason }): boolean {
  return rating.reason === null || rating.agreement === "discordo";
}

/** A avaliação que o painel pede: o id do relatório que ele mostra, o acordo e o motivo. */
export interface FeedbackRating {
  readonly analysisId: string;
  readonly agreement: FeedbackAgreement;
  readonly reason: FeedbackReason;
}

/** O que o SW responde a cada avaliação (D31). Só o código: o texto é do catálogo do painel. */
export const FEEDBACK_RESULTS = ["registrada", "nao_guardada", "nao_confirmada", "sem_sessao", "falha"] as const;
export const FeedbackResultSchema = z.enum(FEEDBACK_RESULTS);
export type FeedbackResult = z.infer<typeof FeedbackResultSchema>;

export const PanelToWorkerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("hello"), protocolVersion: z.literal(PROTOCOL_VERSION) }),
  // Fallback "colar o texto" (ADR-001 D10; ADR-024 D5). O texto é dado, nunca comando.
  z.strictObject({ kind: z.literal("colar"), texto: z.string().max(PASTE_MAX_UTF16) }),
  // Consentimento antes da 1ª transmissão (ADR-025 D2). Só a versão do aviso que o painel mostrou.
  z.strictObject({ kind: z.literal("consentir"), versao: z.literal(CONSENT_VERSION) }),
  z.strictObject({ kind: z.literal("revogar") }),
  // Sessão (ADR-004 D12): o painel só pede. O login, o token e o logout vivem no Service Worker.
  z.strictObject({ kind: z.literal("entrar"), provedor: z.enum(AUTH_PROVIDERS) }),
  z.strictObject({ kind: z.literal("sair") }),
  // Envio da vaga (F1-EXT-04 parte 2): só o modo. O SW confere o consentimento, a vaga e a sessão.
  z.strictObject({ kind: z.literal("analisar"), mode: AnalysisModeSchema }),
  // Avaliação (F1-EXT-10; ADR-025 §6.7 D28): o id do relatório na tela, o acordo e o motivo de lista fechada. O SW
  // confere de novo que o id é o do último relatório que ele entregou a esta porta (D29).
  z
    .strictObject({ kind: z.literal("avaliar"), analysisId: z.uuid(), agreement: FeedbackAgreementSchema, reason: FeedbackReasonSchema })
    .refine(reasonOnlyWhenDisagreeing),
]);
export type PanelToWorker = z.infer<typeof PanelToWorkerSchema>;

/**
 * O que o painel sabe da captura: só o estado e metadados, NUNCA o texto da vaga, que fica no
 * Service Worker (ADR-024 D4). `falhou` sempre oferece colar o texto.
 */
export const CaptureViewSchema = z.discriminatedUnion("estado", [
  z.strictObject({ estado: z.literal("ocioso") }),
  z.strictObject({ estado: z.literal("lendo") }),
  z.strictObject({
    estado: z.literal("pronto"),
    origem: z.enum(["pagina", "texto_colado"]),
    caracteres: z.int().min(0).max(JOB_TEXT_MAX_CHARS),
    truncado: z.boolean(),
  }),
  z.strictObject({ estado: z.literal("falhou"), motivo: z.enum(["sem_acesso", "texto_insuficiente", "erro"]) }),
]);
export type CaptureView = z.infer<typeof CaptureViewSchema>;

export const WorkerToPanelSchema = z.discriminatedUnion("kind", [
  // `envio`: a composição do Service Worker tem a API (ADR-025 §6 D14 e §6.4 D18). Só um booleano, nunca a origem (B6).
  z.strictObject({ kind: z.literal("ready"), protocolVersion: z.literal(PROTOCOL_VERSION), envio: z.boolean() }),
  z.strictObject({ kind: z.literal("captura"), captura: CaptureViewSchema }),
  z.strictObject({ kind: z.literal("consentimento"), dado: z.boolean() }),
  // Último do handshake ([ready, captura, consentimento, sessao]) e reemitida a cada mudança (ADR-004 D12).
  z.strictObject({ kind: z.literal("sessao"), sessao: SessaoViewSchema }),
  // O que o painel renderiza vem do contrato público e é revalidado antes de qualquer render.
  z.strictObject({ kind: z.literal("stream"), event: AnalysisStreamEventSchema }),
  // O último relatório da vaga capturada, para a porta que abriu depois dele (ADR-025 §6.10): o popup reaberto e o painel
  // aberto pelo "Ver detalhes completos" mostram o mesmo resultado, sem outra análise.
  z.strictObject({ kind: z.literal("relatorio"), report: AnalysisReportSchema }),
  // O radar de vagas (ADR-039): os sites ligados e a nota da vaga na tela, se ela já foi analisada nesta sessão do navegador.
  // Nunca o endereço. Vem depois do handshake e a cada mudança.
  z.strictObject({ kind: z.literal("radar"), ligadas: z.array(z.enum(RADAR_PLATFORMS)).max(RADAR_PLATFORMS.length), nota: AnalysisReportSchema.shape.score.nullable() }),
  // A resposta da avaliação (D28): só o código do resultado e o `requestId` do servidor (cuidado 40), nunca o texto dele.
  z.strictObject({ kind: z.literal("avaliacao"), analysisId: z.uuid(), resultado: FeedbackResultSchema, requestId: z.uuid().nullable() }),
]);
export type WorkerToPanel = z.infer<typeof WorkerToPanelSchema>;
