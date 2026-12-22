// A identificação da vaga no Service Worker (ADR-037 D2 e D4; T73, SR-35): a higiene da empresa lida pelo extrator e a
// URL canônica tirada da URL da aba (nunca da página). As duas falham fechado em `null`, e a análise segue sem elas. O
// último passo é sempre o schema do contrato, o mesmo que a API e o banco conferem de novo.
import { JobCompanySchema, JobUrlSchema } from "@trampo/contracts/job-identity";

/** O nome numa linha só, em NFKC; link, e-mail, telefone, invisível ou mais de 120 caracteres viram `null`. */
export function cleanCompany(raw: string | null): string | null {
  const parsed = JobCompanySchema.safeParse(raw?.normalize("NFKC").replace(/\s+/gu, " ").trim());
  return parsed.success ? parsed.data : null;
}

/** Uma URL dentro da query (em claro ou codificada de novo) é redirecionador: a página inteira é recusada (D4). */
const NESTED_URL = /^\/\/|:\/\/|%3a%2f%2f/i;

/** O id da vaga no LinkedIn: no caminho da vaga (com ou sem o título na frente) ou na busca em dois painéis. */
function linkedinJobId(url: URL): string | undefined {
  const fromPath = /^\/jobs\/view\/(?:[^/]+-)?([0-9]+)\/?$/.exec(url.pathname)?.[1];
  if (fromPath !== undefined) return fromPath;
  const current = url.searchParams.getAll("currentJobId");
  return url.pathname.startsWith("/jobs/") && !url.pathname.startsWith("/jobs/view/") && current.length === 1 ? current[0] : undefined;
}

/**
 * A forma canônica da vaga (D4 com o D-37-2 A): só `https`, só as plataformas com extrator próprio e só o id numérico;
 * todo parâmetro de rastreamento cai. Qualquer outra coisa (o genérico, usuário, porta, redirecionador) é `null`.
 */
export function canonicalJobUrl(raw: string | undefined): string | null {
  if (raw === undefined || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") return null;
  if ([...url.searchParams.values()].some((value) => NESTED_URL.test(value))) return null;
  const host = url.hostname;
  let candidate: string;
  if (/^(?:[a-z]{2,3}\.)?linkedin\.com$/.test(host)) candidate = `https://www.linkedin.com/jobs/view/${linkedinJobId(url)}/`;
  else if (host.endsWith(".gupy.io")) candidate = `https://${host}/jobs/${/^\/jobs\/([0-9]+)\/?$/.exec(url.pathname)?.[1]}`;
  else candidate = `https://${host}/vaga/${/^\/vaga\/([0-9]+)\/?$/.exec(url.pathname)?.[1]}`;
  // O id ausente ("undefined"), longo demais ou o host fora da lista param aqui: o padrão do contrato é exato.
  const parsed = JobUrlSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}
