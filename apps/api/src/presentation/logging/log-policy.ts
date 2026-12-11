// Política de log da F1-OBS-01 (ADR-010; SR-12; threat-model T23).
//
// A lista fechada é imposta na ESCRITA FINAL: o hook `streamWrite` do pino recebe a linha JSON pronta e
// `enforceLogAllowlist` a reconstrói só com as chaves e formas permitidas. O hook é da raiz, então nenhum
// child logger, serializer de rota ou formatter consegue gravar um campo fora da tabela (D1). Os
// serializers só ESCOLHEM campos dos objetos do Fastify (D3); a mensagem sai de um catálogo (D2).
import type { FastifyServerOptions } from "fastify";

import { METRIC_CATALOG, type MetricName } from "../../application/index.js";

export type LogLevel = "fatal" | "error" | "warn" | "info" | "debug" | "trace";

/** Destino das linhas de log (stdout em produção; um coletor nos testes). */
export interface LogDestination {
  write(line: string): void;
}

/** O que `buildApp` aceita: só o nível e o destino. A política em si não é configurável. */
export interface LoggerConfig {
  readonly level?: LogLevel;
  readonly stream?: LogDestination;
}

/** Catálogo fechado de mensagens (ADR-010 D2). */
export const LOG_MESSAGES = [
  "requisicao_recebida",
  "requisicao_concluida",
  "requisicao_com_erro",
  "fluxo_encerrado_antes",
  "servidor_ouvindo",
  "erro_interno",
  "autenticacao_indisponivel",
  "limite_indisponivel",
  "cota_indisponivel",
  // POST /v1/analyze (ADR-017 D5 e D6): leitura corrompida do JobFactsCache e banco de critérios fora do ar.
  "cache_corrompido",
  "criterios_indisponiveis",
  // PUT /v1/criteria (ADR-021 D9): gravação que virou 503. O GET reusa `criterios_indisponiveis`.
  "criterios_gravacao_indisponivel",
  // A gravação da análise que falhou (ADR-031 D1): sem campo; a análise já saiu e não muda.
  "analise_gravacao_falhou",
  // POST /v1/analyses/:analysisId/feedback (ADR-031 D4): a gravação que virou 503, sem campo.
  "feedback_gravacao_indisponivel",
  // Exportar e excluir a conta (ADR-029 D3 e D4). `conta_excluida` é o registro mínimo do pedido atendido: sem campo.
  "conta_excluida",
  "conta_exclusao_indisponivel",
  "conta_exportacao_indisponivel",
  // A opção do histórico (ADR-031 §7.2 D6.5): a leitura e o ligar/desligar que não confirmaram. Sem campo.
  "conta_opcoes_indisponivel",
  "historico_opcao_indisponivel",
  // O histórico no portal (ADR-031 §7.9 D9.4): a página que não confirmou. Sem campo.
  "conta_historico_indisponivel",
  // BFF de autenticação (ADR-004 D8 item 7, F1-API-07 07g): linhas amostradas, 1 por motivo a cada 60 s, com o
  // contador `suprimidas`. A lista é a de AUTH_LOG_MESSAGES (auth-log-sampler.ts), presa por teste.
  "auth_troca_recusada",
  "auth_renovacao_recusada",
  "auth_envelope_invalido",
  "auth_sessao_idade_maxima",
  "auth_sessao_inativa",
  "auth_provedor_indisponivel",
  "auth_chaves_indisponiveis",
  "auth_token_fora_da_politica",
  "auth_renovacao_perdida",
  "auth_limite_local",
  "encerrando",
  // O resumo de telemetria no fim do pedido (F1-OBS-03, ADR-030 §8.2 D6): só o campo `resumo`, conferido abaixo.
  "telemetria_resumo",
  "mensagem_fora_do_catalogo",
  "linha_de_log_descartada",
] as const;
export type LogMessage = (typeof LOG_MESSAGES)[number];

/** Mensagens fixas do Fastify 5.12.7 traduzidas para o catálogo. As demais viram `mensagem_fora_do_catalogo`. */
const FASTIFY_MESSAGES: ReadonlyMap<string, LogMessage> = new Map([
  ["incoming request", "requisicao_recebida"],
  ["request completed", "requisicao_concluida"],
  ["request errored", "requisicao_com_erro"],
  ["stream closed prematurely", "fluxo_encerrado_antes"],
]);
/** `Server listening at <endereço>`: o endereço de bind também não sai. */
const LISTENING_PREFIX = "Server listening at ";

/** Nomes de erro do catálogo (ADR-010 D1). Qualquer outro vira `outro`. */
export const LOG_ERROR_TYPES = [
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "FastifyError",
  "ZodError",
  "AbortError",
  "RouterConfigError",
  "ProviderChainConfigError",
  "DependencyContractError",
  "SseEventContractError",
] as const;

export const UNKNOWN_ROUTE = "rota_desconhecida";

/** Chaves que uma linha pode ter, nos níveis 1 e 2 (a tabela do ADR-010 D1). */
export const LOG_ALLOWLIST = {
  top: ["level", "time", "msg", "reqId", "req", "res", "err", "responseTime", "signal", "suprimidas", "resumo", "alerta"],
  req: ["id", "method", "route"],
  res: ["statusCode"],
  err: ["type", "code", "statusCode"],
} as const;

/** Registro fixo para o que não é um objeto JSON (o pino sempre escreve um; isto é a última barreira). */
export const DISCARDED_LINE = `${JSON.stringify({ level: 50, msg: "linha_de_log_descartada" })}\n`;

const CATALOG: ReadonlySet<string> = new Set(LOG_MESSAGES);
const ERROR_TYPES: ReadonlySet<string> = new Set(LOG_ERROR_TYPES);
const LEVELS: ReadonlySet<unknown> = new Set([10, 20, 30, 40, 50, 60]);
const METHODS: ReadonlySet<unknown> = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const SIGNALS: ReadonlySet<unknown> = new Set(["SIGINT", "SIGTERM"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ERROR_CODE = /^(?:FST_ERR|ERR)_[A-Z0-9_]{1,60}$/;

type Fields = Record<string, unknown>;
type PinoOptions = Exclude<NonNullable<FastifyServerOptions["logger"]>, boolean>;

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Lê um campo de qualquer valor, sem confiar no tipo. */
function pick(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Fields)[key] : undefined;
}

function uuidOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && UUID.test(value) ? value : undefined;
}

function statusCodeOrUndefined(value: unknown): number | undefined {
  return Number.isInteger(value) && (value as number) >= 100 && (value as number) <= 599 ? (value as number) : undefined;
}

export function catalogMessage(raw: unknown): LogMessage {
  if (typeof raw !== "string") return "mensagem_fora_do_catalogo";
  if (CATALOG.has(raw)) return raw as LogMessage;
  const fastify = FASTIFY_MESSAGES.get(raw);
  if (fastify !== undefined) return fastify;
  return raw.startsWith(LISTENING_PREFIX) ? "servidor_ouvindo" : "mensagem_fora_do_catalogo";
}

function projectReq(value: unknown, knownRoutes: ReadonlySet<string>): Fields | undefined {
  if (!isFields(value)) return undefined;
  const id = uuidOrUndefined(value["id"]);
  const route = value["route"];
  return {
    ...(id === undefined ? {} : { id }),
    method: METHODS.has(value["method"]) ? value["method"] : "OUTRO",
    route: typeof route === "string" && knownRoutes.has(route) ? route : UNKNOWN_ROUTE,
  };
}

function projectRes(value: unknown): Fields | undefined {
  if (!isFields(value)) return undefined;
  const statusCode = statusCodeOrUndefined(value["statusCode"]);
  return statusCode === undefined ? {} : { statusCode };
}

function projectErr(value: unknown): Fields | undefined {
  if (!isFields(value)) return undefined;
  const type = value["type"];
  const code = value["code"];
  const statusCode = statusCodeOrUndefined(value["statusCode"]);
  return {
    type: typeof type === "string" && ERROR_TYPES.has(type) ? type : "outro",
    ...(typeof code === "string" && ERROR_CODE.test(code) ? { code } : {}),
    ...(statusCode === undefined ? {} : { statusCode }),
  };
}

/**
 * Reconstrói uma linha de log só com as chaves e formas do ADR-010 D1. Chave fora da lista ou valor com
 * forma errada é descartado; o que não é um objeto JSON vira `DISCARDED_LINE`. Nunca lança.
 */
export function enforceLogAllowlist(line: string, knownRoutes: ReadonlySet<string>): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return DISCARDED_LINE;
  }
  if (!isFields(parsed)) return DISCARDED_LINE;

  const out: Fields = {};
  if (LEVELS.has(parsed["level"])) out["level"] = parsed["level"];
  const time = parsed["time"];
  if (Number.isSafeInteger(time) && (time as number) >= 0) out["time"] = time;
  out["msg"] = catalogMessage(parsed["msg"]);
  const reqId = uuidOrUndefined(parsed["reqId"]);
  if (reqId !== undefined) out["reqId"] = reqId;
  const req = projectReq(parsed["req"], knownRoutes);
  if (req !== undefined) out["req"] = req;
  const res = projectRes(parsed["res"]);
  if (res !== undefined) out["res"] = res;
  const err = projectErr(parsed["err"]);
  if (err !== undefined) out["err"] = err;
  const responseTime = parsed["responseTime"];
  const roundedTime = typeof responseTime === "number" && responseTime >= 0 ? Math.round(responseTime) : Number.NaN;
  if (Number.isSafeInteger(roundedTime)) out["responseTime"] = roundedTime;
  if (SIGNALS.has(parsed["signal"])) out["signal"] = parsed["signal"];
  // Contador das linhas amostradas do BFF de autenticação (ADR-004 D8 item 7): só um inteiro seguro ≥ 0.
  const suppressed = parsed["suprimidas"];
  if (Number.isSafeInteger(suppressed) && (suppressed as number) >= 0) out["suprimidas"] = suppressed;
  const summary = projectSummary(parsed["resumo"]);
  if (summary !== undefined) out["resumo"] = summary;
  const alert = projectAlert(parsed["alerta"]);
  if (alert !== undefined) out["alerta"] = alert;
  return `${JSON.stringify(out)}\n`;
}

const ALERT_KEYS = ["analises", "fallback", "fallback_permil", "cota_ou_circuito"] as const;

/**
 * O campo `alerta` da linha `telemetria_resumo` (B4; emenda da sessão 47 ao ADR-010): exatamente as quatro chaves, em
 * ordem, cada uma um inteiro seguro >= 0, os milésimos até 1000 e o fallback até as análises. Fora disso, o campo cai.
 */
function projectAlert(value: unknown): Fields | undefined {
  if (!isFields(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== ALERT_KEYS.length || !ALERT_KEYS.every((key, index) => keys[index] === key)) return undefined;
  if (!ALERT_KEYS.every((key) => Number.isSafeInteger(value[key]) && (value[key] as number) >= 0)) return undefined;
  const counts = value as Record<(typeof ALERT_KEYS)[number], number>;
  if (counts.fallback_permil > 1000 || counts.fallback > counts.analises) return undefined;
  return Object.fromEntries(ALERT_KEYS.map((key) => [key, counts[key]]));
}

/**
 * No máximo tantas séries numa linha de resumo. Sessão 44 (emenda ao ADR-010 D6): o catálogo inteiro pode chegar a 529
 * séries (a soma presa no `telemetry-catalog-cardinality.test.ts`); 768 cobre com folga, e a linha fica perto de 40 KB
 * no pior caso, longe do teto de uma linha do Cloud Logging.
 */
export const SUMMARY_MAX_SERIES = 768;
const SUMMARY_SERIES = /^([a-z_]{1,64})\{([^{}]{0,512})\}$/;
const SUMMARY_LABEL = /^([a-z_]{1,32})=([A-Za-z0-9_]{1,40})$/;

/**
 * A série `nome{rótulo=valor,...}` de um contador do catálogo (F1-OBS-03; ADR-010 D6): a métrica é um contador, os
 * rótulos são exatamente os do catálogo, em ordem, e cada valor é uma palavra curta (um UUID, um IP ou um texto não
 * cabem). É a segunda trava: os valores já vêm dos enums do schema do evento.
 */
function isSummarySeries(key: string): boolean {
  const match = SUMMARY_SERIES.exec(key);
  if (match === null) return false;
  const name = match[1] as string;
  if (!Object.hasOwn(METRIC_CATALOG, name)) return false;
  const definition = METRIC_CATALOG[name as MetricName];
  if (definition.type !== "counter") return false;
  const body = match[2] as string;
  const labels = body === "" ? [] : body.split(",").map((pair) => SUMMARY_LABEL.exec(pair)?.[1]);
  const expected = [...definition.labels].sort();
  return labels.length === expected.length && labels.every((label, index) => label === expected.at(index));
}

/** O campo `resumo` da linha `telemetria_resumo`: só as séries conformes, com contagem inteira segura ≥ 0. */
function projectSummary(value: unknown): Fields | undefined {
  if (!isFields(value)) return undefined;
  const out: Fields = {};
  let kept = 0;
  for (const [key, count] of Object.entries(value)) {
    if (kept >= SUMMARY_MAX_SERIES) break;
    if (!isSummarySeries(key) || !Number.isSafeInteger(count) || (count as number) < 0) continue;
    out[key] = count;
    kept += 1;
  }
  return kept === 0 ? undefined : out;
}

/**
 * Serializers que só escolhem campos (ADR-010 D3). Substituem os padrões do Fastify (url com query, host,
 * remoteAddress, remotePort) e do pino (message, stack). Nenhum cabeçalho é escolhido.
 */
export const LOG_SERIALIZERS = {
  req: (req: unknown) => ({ id: pick(req, "id"), method: pick(req, "method"), route: pick(pick(req, "routeOptions"), "url") }),
  res: (res: unknown) => ({ statusCode: pick(res, "statusCode") }),
  err: (err: unknown) => ({ type: pick(err, "name"), code: pick(err, "code"), statusCode: pick(err, "statusCode") }),
};

/**
 * Opções do pino para o Fastify. `knownRoutes` é o conjunto fechado de rotas registradas (alimentado pelo
 * `onRoute` do buildApp): a rota só aparece no log se estiver nele.
 */
export function createLoggerOptions(config: LoggerConfig, knownRoutes: ReadonlySet<string>): PinoOptions {
  return {
    // Sem `base: null`: hostname e pid já caem na allowlist do streamWrite (seria código equivalente).
    level: config.level ?? "info",
    // Os tipos do Fastify prometem um FastifyRequest; em runtime o valor pode ser qualquer coisa, e os
    // serializers aceitam `unknown` de propósito.
    serializers: LOG_SERIALIZERS as unknown as NonNullable<PinoOptions["serializers"]>,
    hooks: { streamWrite: (line: string) => enforceLogAllowlist(line, knownRoutes) },
    ...(config.stream === undefined ? {} : { stream: config.stream }),
  };
}
