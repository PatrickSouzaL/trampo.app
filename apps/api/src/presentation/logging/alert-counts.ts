// O campo `alerta` da linha `telemetria_resumo` (B4 da Fase 2; emendas das sessões 46 e 47 ao ADR-010). O `resumo`
// leva os contadores acumulados desde o boot, com os rótulos nas chaves; uma métrica baseada em log do Cloud Logging
// só conta linhas (não soma valores) e a linguagem de consulta não garante casar chaves de um objeto. Então a linha
// leva também os números do INTERVALO (desde a linha anterior, ou desde o boot), em quatro campos inteiros de nome
// simples, e os filtros dos alertas comparam números (o que a documentação garante). Funções puras, sem I/O.

/** Os totais acumulados que os alertas usam, lidos das séries do `resumo`. */
export interface AlertTotals {
  readonly analises: number;
  readonly fallback: number;
  readonly cotaOuCircuito: number;
}

/** O campo `alerta`: os números de um intervalo. A lista fechada do log confere a forma de novo (log-policy.ts). */
export interface AlertCounts {
  readonly analises: number;
  readonly fallback: number;
  /** A fração do fallback determinístico no intervalo, em milésimos, arredondada para baixo (0 sem análise). */
  readonly fallback_permil: number;
  readonly cota_ou_circuito: number;
}

export const NO_ALERT_TOTALS: AlertTotals = Object.freeze({ analises: 0, fallback: 0, cotaOuCircuito: 0 });

/** O alerta do fallback só vale com pelo menos tantas análises no intervalo (uma análise só não diz nada). */
export const ALERT_MIN_ANALYSES = 5;
/** 20% das análises do intervalo no fallback determinístico (ADR-010, emenda da sessão 46). */
export const ALERT_FALLBACK_PERMIL_MIN = 200;

/**
 * Os filtros das duas métricas baseadas em log (runbook alertas-observabilidade §2), presos pelo teste contra a linha
 * real. O runbook acrescenta só o recurso (`resource.type` e o nome do serviço).
 */
export const ALERT_LOG_FILTERS = Object.freeze({
  cota_ou_circuito: 'jsonPayload.msg = "telemetria_resumo" AND jsonPayload.alerta.cota_ou_circuito > 0',
  fallback: `jsonPayload.msg = "telemetria_resumo" AND jsonPayload.alerta.analises >= ${String(ALERT_MIN_ANALYSES)} AND jsonPayload.alerta.fallback_permil >= ${String(ALERT_FALLBACK_PERMIL_MIN)}`,
});

const SERIES = /^([a-z_]+)\{([^{}]*)\}$/;

/** Os rótulos de uma série `nome{rótulo=valor,...}` da métrica dada, ou `null` se a série for de outra métrica. */
function labelsOf(key: string, metric: string): ReadonlyMap<string, string> | null {
  const match = SERIES.exec(key);
  if (match?.[1] !== metric) return null;
  const body = match[2] as string;
  return new Map(body.split(",").map((pair) => pair.split("=", 2) as [string, string]));
}

/** Os totais acumulados lidos das séries do `counterSummary` (o `analysis_total` e o `llm_provider_step_total`). */
export function alertTotals(summary: Readonly<Record<string, number>>): AlertTotals {
  let analises = 0;
  let fallback = 0;
  let cotaOuCircuito = 0;
  for (const [key, count] of Object.entries(summary)) {
    const analysis = labelsOf(key, "analysis_total");
    if (analysis !== null) {
      analises += count;
      if (analysis.get("decision_path") === "fallback_deterministico") fallback += count;
      continue;
    }
    const outcome = labelsOf(key, "llm_provider_step_total")?.get("outcome");
    if (outcome === "cota_esgotada" || outcome === "circuito_aberto") cotaOuCircuito += count;
  }
  return { analises, fallback, cotaOuCircuito };
}

/** Os números do intervalo entre dois totais; um total que diminuiu (o que não acontece num processo) vira zero. */
export function alertInterval(current: AlertTotals, previous: AlertTotals): AlertCounts {
  const delta = (now: number, before: number): number => Math.max(0, now - before);
  const analises = delta(current.analises, previous.analises);
  const fallback = Math.min(delta(current.fallback, previous.fallback), analises);
  return {
    analises,
    fallback,
    fallback_permil: analises === 0 ? 0 : Math.floor((fallback * 1000) / analises),
    cota_ou_circuito: delta(current.cotaOuCircuito, previous.cotaOuCircuito),
  };
}
