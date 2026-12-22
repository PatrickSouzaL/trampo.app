// Partes da análise no Side Panel (F1-EXT-04 parte 1; ADR-025). Só texto via React: nenhum innerHTML,
// nenhum <a>, nenhum href (o lint barra). O que chega aqui já passou pelo WorkerToPanelSchema. O visual (sessão 53,
// MVP Polish) sai só do style.css, pelos atributos `data-*`: a barra da nota é um <meter> nativo, sem estilo em linha.
import type { AnalysisReport, ReportItem } from "@trampo/contracts/analysis-report";
import type { ApiError } from "@trampo/contracts/api";
import { useState } from "react";

import { FeedbackReasonSchema, type FeedbackAgreement, type FeedbackReason } from "../../messaging/protocol";
import type { AnaliseView, BloqueioAnalise, FeedbackViewState } from "../../panel/panel-state";
import {
  ANALYZE_BLOCKED_TEXTS,
  COPY_TEXTS,
  DEAL_BREAKER_TEXT,
  DECISION_PATH_LABELS,
  DIMENSION_LABELS,
  ERROR_TEXTS,
  FEEDBACK_REASON_LABELS,
  FEEDBACK_RESULT_TEXTS,
  FEEDBACK_TEXTS,
  OUTCOME_LABELS,
  STAGE_LABELS,
  SENDING_TEXT,
  STAGE_ORDER,
  VERDICT_LABELS,
  WARNING_LABELS,
  describeReport,
  describeStage,
  describeWarningCount,
  formatPoints,
  formatRetry,
  type Stage,
} from "../../panel/texts";

export function Consent({ onAccept }: { onAccept: () => void }) {
  return (
    <section data-consentimento="pendente" aria-labelledby="consentimento-titulo" tabIndex={-1}>
      <h2 id="consentimento-titulo">Antes da primeira análise</h2>
      <p>Para dar a nota, o texto desta vaga sai do seu navegador:</p>
      <ul>
        <li>vai para o servidor do Trampo;</li>
        <li>e, de lá, para um provedor de inteligência artificial, que lê a vaga para extrair os fatos usados na nota.</li>
      </ul>
      <p>O nome da empresa e o endereço da vaga só vão ao servidor do Trampo se você aceitou guardá-los, no portal; à IA, nunca.</p>
      <p>O seu perfil e os seus critérios não vão para a IA.</p>
      <p>Nada é enviado sem você pedir a análise. Você pode retirar este consentimento quando quiser.</p>
      <button type="button" onClick={onAccept}>
        Concordo, pode enviar quando eu pedir
      </button>
    </section>
  );
}

/**
 * "Analisar vaga" e "Reanalisar com IA", pelo portão do analyzeBlock (ADR-004 D12): desabilitados, com o motivo, sem a
 * API, o consentimento ou a sessão. O clique só avisa o App, que despacha a ação e posta o `analisar` (ADR-025 §6.4).
 */
export function AnalyzeButton({ label, aviso, bloqueio, onClick }: { label: string; aviso: string | null; bloqueio: BloqueioAnalise | null; onClick: () => void }) {
  return (
    <div data-acao={label}>
      {aviso !== null && <p data-nota-conhecida="">{aviso}</p>}
      <button type="button" disabled={bloqueio !== null} aria-describedby={bloqueio === null ? undefined : "analise-bloqueada"} onClick={onClick}>
        {label}
      </button>
      {bloqueio !== null && (
        <p id="analise-bloqueada" className="nota" data-bloqueio={bloqueio}>
          {ANALYZE_BLOCKED_TEXTS[bloqueio]}
        </p>
      )}
    </div>
  );
}

/** O "enviando", entre o clique aceito e o 1º estágio do stream (ADR-025 §6.4 D20 e D21). */
export function Sending() {
  return (
    <section data-analise="enviando" aria-live="polite">
      <p>{SENDING_TEXT}</p>
    </section>
  );
}

function stageStatus(etapa: Stage, atual: Stage): "feita" | "atual" | "pendente" {
  const diff = STAGE_ORDER.indexOf(etapa) - STAGE_ORDER.indexOf(atual);
  return diff < 0 ? "feita" : diff === 0 ? "atual" : "pendente";
}

export function Progress({ analise }: { analise: Extract<AnaliseView, { estado: "andamento" }> }) {
  return (
    <section data-analise="andamento" aria-live="polite">
      <p>{describeStage(analise.etapa, analise.elapsedMs)}</p>
      <ol className="etapas">
        {STAGE_ORDER.map((etapa) => (
          <li key={etapa} data-etapa={stageStatus(etapa, analise.etapa)}>
            {STAGE_LABELS[etapa]}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function ErrorNotice({ error }: { error: ApiError }) {
  // O `message` do servidor não é exibido: o texto sai do catálogo, pelo código (ADR-025 D5).
  const { titulo, acao } = ERROR_TEXTS[error.code];
  const retry = formatRetry(error.retryAfterSeconds);
  return (
    <section data-analise="erro" data-erro={error.code} role="alert">
      <p>
        <strong>{titulo}</strong>
      </p>
      <p>{acao}</p>
      {retry !== null && <p>{retry}</p>}
      {error.requestId !== null && <p className="nota">Código do pedido: {error.requestId}</p>}
    </section>
  );
}

function Items({ titulo, itens, lista }: { titulo: string; itens: readonly ReportItem[]; lista: string }) {
  if (itens.length === 0) return null;
  return (
    <section data-lista={lista}>
      <h3>{titulo}</h3>
      <ul>
        {itens.map((item) => (
          <li key={item.dimension}>
            <strong>{DIMENSION_LABELS[item.dimension]}:</strong> {item.text}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** O placar: a nota grande, a barra e o veredito. O mesmo no painel e no popup. */
function Score({ report }: { report: AnalysisReport }) {
  return (
    <header className="placar">
      <h2 id="relatorio-titulo">
        <span className="rotulo">Nota</span> <span data-nota>{report.score}</span> <span className="de100">de 100</span>
      </h2>
      <meter className="barra-nota" min={0} max={100} low={40} high={70} optimum={100} value={report.score} aria-hidden="true" />
      <p data-veredito={report.verdict}>
        <strong>{VERDICT_LABELS[report.verdict]}</strong>
      </p>
      {report.dealBreakerHit && <p data-eliminatorio>{DEAL_BREAKER_TEXT}</p>}
    </header>
  );
}

/** "Copiar resumo": texto puro na área de transferência, só no clique e sem permissão nova. Nada é lido dela. */
function CopySummary({ report }: { report: AnalysisReport }) {
  const [estado, setEstado] = useState<"livre" | "copiado" | "falhou">("livre");
  const copiar = (): void => {
    navigator.clipboard.writeText(describeReport(report)).then(
      () => setEstado("copiado"),
      () => setEstado("falhou"),
    );
  };
  return (
    <div className="copiar">
      <button type="button" className="secundario" data-copiar="" onClick={copiar}>
        {COPY_TEXTS.rotulo}
      </button>
      <span role="status" className="nota" data-copia={estado}>
        {estado === "livre" ? null : COPY_TEXTS[estado]}
      </span>
    </div>
  );
}

/** O resultado no popup (ADR-025 §6.10): o placar, o resumo e quantos avisos há; o resto fica no painel lateral. */
export function CompactReport({ report }: { report: AnalysisReport }) {
  return (
    <article data-analise="concluida" aria-labelledby="relatorio-titulo">
      <Score report={report} />
      <p data-resumo>{report.summary}</p>
      {report.warnings.length > 0 && <p className="nota" data-avisos-resumo={report.warnings.length}>{describeWarningCount(report.warnings.length)}</p>}
      <CopySummary report={report} />
    </article>
  );
}

export function Report({ report }: { report: AnalysisReport }) {
  return (
    <article data-analise="concluida" aria-labelledby="relatorio-titulo">
      <Score report={report} />
      <section data-secao="resumo">
        <h3>Resumo</h3>
        <p data-resumo>{report.summary}</p>
        <CopySummary report={report} />
      </section>
      {report.warnings.length > 0 && (
        <section data-secao="avisos">
          <h3>Avisos</h3>
          <ul data-avisos className="avisos">
            {report.warnings.map((w) => (
              <li key={w} data-aviso={w}>
                {WARNING_LABELS[w]}
              </li>
            ))}
          </ul>
        </section>
      )}
      <Items titulo="Pontos fortes" itens={report.strengths} lista="fortes" />
      <Items titulo="Pontos de atenção" itens={report.redFlags} lista="atencao" />
      <Items titulo="A vaga não informa" itens={report.missingInfo} lista="faltando" />
      <section data-lista="composicao">
        <h3>Como a nota foi composta</h3>
        <ul>
          {report.breakdown.map((entry) => (
            <li key={entry.dimension}>
              <strong>
                {DIMENSION_LABELS[entry.dimension]}: {OUTCOME_LABELS[entry.outcome]} ({formatPoints(entry.points)})
              </strong>
              <br />
              {entry.explanation}
            </li>
          ))}
        </ul>
      </section>
      <p className="nota">{DECISION_PATH_LABELS[report.decisionPath]}</p>
      <p className="nota">Código da análise: {report.analysisId}</p>
    </article>
  );
}

/** O valor do `<select>` volta como texto do DOM: só um motivo do contrato passa; o resto vira "sem motivo". */
function readReason(value: string): FeedbackReason {
  const parsed = FeedbackReasonSchema.safeParse(value === "" ? null : value);
  return parsed.success ? parsed.data : null;
}

/**
 * "Concordo" e "Discordo" (F1-EXT-10; ADR-025 §6.7 D32 a D34), ao lado do código da análise. O que aparece sai do
 * `feedbackView`; o motivo é um `<select>` local (enum do contrato, sem texto livre), e o clique só avisa o App, que
 * confere a oferta, despacha a ação e posta o `avaliar`. A resposta sai só do catálogo, pelo código do resultado.
 */
export function Feedback({ view, onRate }: { view: FeedbackViewState; onRate: (agreement: FeedbackAgreement, reason: FeedbackReason) => void }) {
  const [motivo, setMotivo] = useState<FeedbackReason>(null);
  const resposta = view.resposta === null ? null : FEEDBACK_RESULT_TEXTS[view.resposta.resultado];
  return (
    <section data-avaliacao={view.enviando ? "enviando" : (view.resposta?.resultado ?? "livre")} aria-labelledby="avaliacao-titulo">
      <h3 id="avaliacao-titulo">{FEEDBACK_TEXTS.pergunta}</h3>
      {view.enviando && <p aria-live="polite">{FEEDBACK_TEXTS.enviando}</p>}
      {resposta !== null && view.resposta !== null && (
        <div role="status" data-avaliacao-resultado={view.resposta.resultado}>
          <p>
            <strong>{resposta.titulo}</strong>
          </p>
          {resposta.acao !== null && <p>{resposta.acao}</p>}
          {view.resposta.requestId !== null && <p className="nota">Código do pedido: {view.resposta.requestId}</p>}
        </div>
      )}
      {view.oferta && (
        <>
          <p className="acoes">
            <button type="button" data-avaliar="concordo" onClick={() => onRate("concordo", null)}>
              {FEEDBACK_TEXTS.concordo}
            </button>
            <button type="button" data-avaliar="discordo" onClick={() => onRate("discordo", motivo)}>
              {FEEDBACK_TEXTS.discordo}
            </button>
          </p>
          <p>
            <label htmlFor="motivo-avaliacao">{FEEDBACK_TEXTS.motivo}</label>
            <select id="motivo-avaliacao" value={motivo ?? ""} onChange={(e) => setMotivo(readReason(e.target.value))}>
              <option value="">{FEEDBACK_TEXTS.semMotivo}</option>
              {FeedbackReasonSchema.unwrap().options.map((reason) => (
                <option key={reason} value={reason}>
                  {FEEDBACK_REASON_LABELS[reason]}
                </option>
              ))}
            </select>
          </p>
        </>
      )}
    </section>
  );
}
