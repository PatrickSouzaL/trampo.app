// A saúde da revisão nova no job `deploy` (ADR-033 D5): depois do `gcloud run deploy`, o `GET /health` do serviço tem
// de responder 200 com exatamente `{"status":"ok"}`. Prazo por tentativa, `redirect` fechado, teto de corpo e no máximo
// 3 tentativas. A saída diz só a tentativa e o motivo: a URL do serviço nunca é escrita (a origem do Cloud Run é o T53,
// e o log do CI é público). Roda direto no Node, sem build: só tipos apagáveis e APIs globais.

export const HEALTH_POLICY = Object.freeze({ attempts: 3, timeoutMs: 10_000, pauseMs: 5_000, maxBodyBytes: 1_024 });

export type HealthOutcome = "conforme" | "rede" | "status" | "corpo";

export interface HealthDeps {
  readonly fetch: (input: URL, init: RequestInit) => Promise<Response>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly write: (line: string) => void;
}

const USAGE = "uso: check-health.ts <URL https do serviço, só a origem>";

/** O `/health` da origem dada; `null` para o que não for só uma origem https sem credencial. */
export function healthUrl(serviceUrl: string): URL | null {
  let url: URL;
  try {
    url = new URL(serviceUrl);
  } catch {
    return null;
  }
  const originOnly =
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.pathname === "/" &&
    url.search === "" &&
    url.hash === "";
  return originOnly ? new URL("/health", url) : null;
}

/** O corpo até o teto; `null` acima dele (a leitura para no 1º pedaço que passa). */
async function readCapped(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > HEALTH_POLICY.maxBodyBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function isHealthy(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  return (
    typeof parsed === "object" &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    Object.keys(parsed).length === 1 &&
    (parsed as { status?: unknown }).status === "ok"
  );
}

async function probe(url: URL, deps: HealthDeps): Promise<HealthOutcome> {
  let response: Response;
  try {
    response = await deps.fetch(url, {
      method: "GET",
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(HEALTH_POLICY.timeoutMs),
    });
  } catch {
    return "rede";
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    return "status";
  }
  const text = await readCapped(response);
  return text !== null && isHealthy(text) ? "conforme" : "corpo";
}

/** O executável: 0 conforme, 1 sem saúde depois das tentativas, 2 com o uso errado (sem rede). */
export async function runHealthCheck(args: readonly string[], deps: HealthDeps): Promise<number> {
  const url = args.length === 1 && args[0] !== undefined ? healthUrl(args[0]) : null;
  if (url === null) {
    deps.write(USAGE);
    return 2;
  }
  for (let attempt = 1; attempt <= HEALTH_POLICY.attempts; attempt += 1) {
    const outcome = await probe(url, deps);
    if (outcome === "conforme") {
      deps.write(`saúde conforme na tentativa ${String(attempt)}`);
      return 0;
    }
    deps.write(`tentativa ${String(attempt)}: ${outcome}`);
    if (attempt < HEALTH_POLICY.attempts) await deps.sleep(HEALTH_POLICY.pauseMs);
  }
  return 1;
}
