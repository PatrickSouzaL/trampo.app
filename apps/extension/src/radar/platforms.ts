// As plataformas do radar de vagas (ADR-039 D1): a lista fechada das permissões opcionais de site, a mesma do manifesto, da
// listagem da loja e dos botões do painel. Só dados: o painel e o Service Worker importam daqui.
export const RADAR_PLATFORMS = ["linkedin", "gupy", "solides"] as const;
export type RadarPlatform = (typeof RADAR_PLATFORMS)[number];

/** O padrão de site de cada plataforma, pedido ao navegador só no clique da pessoa. Nenhum curinga além do subdomínio dela. */
export const RADAR_ORIGINS: Readonly<Record<RadarPlatform, string>> = Object.freeze({
  linkedin: "https://www.linkedin.com/*",
  gupy: "https://*.gupy.io/*",
  solides: "https://*.solides.com.br/*",
});

/** A plataforma de uma URL já canônica (o `canonicalJobUrl` só devolve endereço de uma das três). */
export function radarPlatformOf(vaga: string): RadarPlatform {
  const host = new URL(vaga).hostname;
  if (host === "www.linkedin.com") return "linkedin";
  return host.endsWith(".gupy.io") ? "gupy" : "solides";
}
