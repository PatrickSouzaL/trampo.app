// Adapter em memória da porta Telemetry (ADR-010 D6): contadores e histogramas por série, para os testes
// e para o dev. O exportador externo depende da hospedagem e fica para o S-5. Valida cada evento com o
// schema estrito: evento inválido (chave extra, enum fora da lista, número fora da faixa) é descartado e
// contado. Nunca lança.
import {
  METRIC_CATALOG,
  TelemetryEventSchema,
  telemetryMetricSamples,
  type MetricName,
  type Telemetry,
  type TelemetryEvent,
} from "../../application/index.js";

export interface HistogramSnapshot {
  readonly count: number;
  readonly sum: number;
  /** Contagem acumulada por limite do catálogo; o último item é o +Inf (igual a `count`). */
  readonly cumulative: readonly number[];
}

function seriesKey(name: MetricName, labels: Readonly<Record<string, string>>): string {
  const sorted = Object.keys(labels)
    .sort()
    .map((label) => [label, labels[label]]);
  return `${name}${JSON.stringify(sorted)}`;
}

/** A série de um contador no resumo de telemetria (F1-OBS-03): `nome{rótulo=valor,...}`, com os rótulos em ordem. */
function summaryKey(name: MetricName, labels: Readonly<Record<string, string>>): string {
  const pairs = Object.entries(labels)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([label, value]) => `${label}=${value}`);
  return `${name}{${pairs.join(",")}}`;
}

export class InMemoryTelemetry implements Telemetry {
  readonly #counters = new Map<string, number>();
  /** Os mesmos contadores, já na série do resumo (F1-OBS-03). */
  readonly #summary = new Map<string, number>();
  readonly #histograms = new Map<string, HistogramSnapshot>();
  #dropped = 0;

  record(event: TelemetryEvent): void {
    try {
      const parsed = TelemetryEventSchema.safeParse(event);
      if (!parsed.success) {
        this.#dropped += 1;
        return;
      }
      for (const sample of telemetryMetricSamples(parsed.data)) {
        const key = seriesKey(sample.name, sample.labels);
        const definition = METRIC_CATALOG[sample.name];
        if (definition.type === "counter") {
          this.#counters.set(key, (this.#counters.get(key) ?? 0) + sample.value);
          const summary = summaryKey(sample.name, sample.labels);
          this.#summary.set(summary, (this.#summary.get(summary) ?? 0) + sample.value);
          continue;
        }
        // O último limite é o +Inf: a contagem acumulada dele é a contagem total.
        const bounds = [...definition.buckets, Number.POSITIVE_INFINITY];
        const previous = this.#histograms.get(key);
        this.#histograms.set(key, {
          count: (previous?.count ?? 0) + 1,
          sum: (previous?.sum ?? 0) + sample.value,
          cumulative: bounds.map((bound, index) => (previous?.cumulative[index] ?? 0) + (sample.value <= bound ? 1 : 0)),
        });
      }
    } catch {
      // Um evento hostil (getter que lança, Proxy) não derruba a análise.
      this.#dropped += 1;
    }
  }

  counter(name: MetricName, labels: Readonly<Record<string, string>> = {}): number {
    return this.#counters.get(seriesKey(name, labels)) ?? 0;
  }

  histogram(name: MetricName, labels: Readonly<Record<string, string>> = {}): HistogramSnapshot | undefined {
    const histogram = this.#histograms.get(seriesKey(name, labels));
    return histogram === undefined ? undefined : { ...histogram, cumulative: [...histogram.cumulative] };
  }

  /**
   * Os contadores para a linha `telemetria_resumo` (F1-OBS-03; ADR-010 D6): só contadores (nenhum histograma), com os
   * rótulos de cardinalidade fechada que o schema do evento já validou. Acumulados desde o boot.
   */
  counterSummary(): Record<string, number> {
    return Object.fromEntries(this.#summary);
  }

  /** Séries existentes, para provar que nenhum rótulo fora do catálogo foi criado. */
  seriesKeys(): string[] {
    return [...this.#counters.keys(), ...this.#histograms.keys()];
  }

  get droppedEvents(): number {
    return this.#dropped;
  }
}
