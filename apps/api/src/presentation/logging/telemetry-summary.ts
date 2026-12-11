// O resumo de telemetria no fim do pedido (F1-OBS-03; ADR-030 §8.2 D6 e §8.3 condições 13 e 16; ADR-010 D6). No
// Cloud Run, a CPU só existe durante o pedido (F14): um `setInterval` de 15 minutos não é confiável. Então o resumo sai
// no `onResponse`: quando passaram 15 minutos (pelo relógio injetado) desde a última linha, ou desde o boot, uma linha
// `telemetria_resumo` com os contadores do catálogo. Nenhum timer novo no processo. Uma instância que morre antes perde
// só o intervalo corrente. A lista fechada do log confere a forma do `resumo` de novo (log-policy.ts). A B4 (emenda da
// sessão 47 ao ADR-010) acrescenta o `alerta`: os números do intervalo desde a linha anterior (alert-counts.ts).
import type { Clock } from "../../application/ports/clock.js";

import { NO_ALERT_TOTALS, alertInterval, alertTotals } from "./alert-counts.js";

/** De quanto em quanto tempo, no mínimo, sai uma linha de resumo. */
export const TELEMETRY_SUMMARY_INTERVAL_MS = 15 * 60_000;

/** A fonte dos contadores: a InMemoryTelemetry do processo. */
export interface CounterSummarySource {
  counterSummary(): Readonly<Record<string, number>>;
}

export interface TelemetrySummaryOptions {
  readonly source: CounterSummarySource;
  readonly clock: Clock;
}

interface SummaryRequest {
  readonly log: { info(fields: unknown, msg: string): void };
}

export function createTelemetrySummaryHook(options: TelemetrySummaryOptions) {
  const { source, clock } = options;
  let last = clock.nowMs();
  let previous = NO_ALERT_TOTALS;
  return function telemetrySummaryHook(request: SummaryRequest): void {
    const now = clock.nowMs();
    if (now - last < TELEMETRY_SUMMARY_INTERVAL_MS) return;
    try {
      const resumo = source.counterSummary();
      const totals = alertTotals(resumo);
      const alerta = alertInterval(totals, previous);
      last = now;
      previous = totals;
      request.log.info({ resumo, alerta }, "telemetria_resumo");
    } catch {
      // A fonte ou o log que falham não mudam o pedido; o próximo tenta de novo.
    }
  };
}
