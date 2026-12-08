// A política de privacidade (PRE-LOJA-01; ADR-004 emenda da sessão 41, D-L5; runbook loja-extensao §4). O texto é um
// catálogo em src/server, e nenhum número entra sem a fonte: a retenção e o teto do texto vêm do contrato; o TTL do
// cache e os provedores são lidos do código da API (o portal não importa a API: o teste lê o texto, como o gotrue.test.ts
// faz com o contrato). Só texto simples: nenhuma URL, HTML, link de markdown ou e-mail (o repositório é público).
import { readFileSync } from "node:fs";

import { ANALYSES_RETENTION_DAYS, JOB_TEXT_MAX_CHARS } from "@trampo/contracts/limits";
import { describe, expect, it } from "vitest";

import { PRIVACY_FACTS, PRIVACY_LINK_TEXT, PRIVACY_PAGE } from "../../src/server/privacy";
import { PORTAL_SESSION_POLICY } from "../../src/server/session";

const apiSource = (relative: string): string => readFileSync(new URL(`../../../api/src/${relative}`, import.meta.url), "utf8");
const allTexts = (): string[] => [
  PRIVACY_PAGE.titulo,
  PRIVACY_PAGE.atualizado,
  PRIVACY_PAGE.introducao,
  PRIVACY_PAGE.voltar,
  PRIVACY_LINK_TEXT,
  ...PRIVACY_PAGE.secoes.flatMap((section) => [section.titulo, ...section.itens]),
];
const sectionText = (id: string): string => PRIVACY_PAGE.secoes.find((section) => section.id === id)?.itens.join(" ") ?? "";

describe("os números vêm das fontes (nenhum número sem a fonte)", () => {
  it("a retenção do histórico e o teto do texto da vaga: as constantes do contrato", () => {
    expect(PRIVACY_FACTS.historicoDias).toBe(ANALYSES_RETENTION_DAYS);
    expect(PRIVACY_FACTS.textoMaxCaracteres).toBe(JOB_TEXT_MAX_CHARS);
  });

  it("o cache dos fatos da vaga: o TTL do CACHE_POLICY da API, em dias", () => {
    const ttl = /ttlSeconds: ([0-9_]+),/.exec(apiSource("application/cache/cache-policy.ts"))?.[1] ?? "";
    expect(Number(ttl.replaceAll("_", "")) / 86_400).toBe(PRIVACY_FACTS.cacheDias);
    expect(PRIVACY_FACTS.cacheDias).toBe(10);
  });

  it("os provedores: os únicos com adapter de produção no composeProductionApp, nesta ordem", () => {
    const cases = [...apiSource("composition/production-app.ts").matchAll(/case "([a-z_]+)":/g)].map((match) => match[1]);
    expect(cases).toEqual(["groq", "cloudflare_workers_ai"]);
    expect(PRIVACY_FACTS.provedores).toEqual(["Groq", "Cloudflare Workers AI"]);
  });

  it("os registros da plataforma: 30 dias (a retenção padrão do Cloud Logging, ADR-030 §8; fora do código)", () => {
    expect(PRIVACY_FACTS.registrosDias).toBe(30);
  });

  it("a sessão do portal: o teto de 24 horas do cookie selado (a idade máxima da sessão, ADR-027)", () => {
    expect(PRIVACY_FACTS.sessaoPortalHoras * 3_600).toBe(PORTAL_SESSION_POLICY.maxAgeSeconds);
  });
});

describe("o texto diz os números e os fatos certos, na seção certa", () => {
  it("as seções, nesta ordem", () => {
    expect(PRIVACY_PAGE.secoes.map((section) => section.id)).toEqual(["proposito", "coleta", "guarda", "login", "nunca", "direitos", "permissoes"]);
  });

  it("o que sai do navegador: só com o clique, o teto do texto, a máscara e os dois provedores; o perfil nunca vai ao modelo", () => {
    const coleta = sectionText("coleta");
    expect(coleta).toContain("15.000 caracteres");
    expect(coleta).toContain("Groq");
    expect(coleta).toContain("Cloudflare Workers AI");
    expect(coleta).toMatch(/mascarados/);
    expect(coleta).toMatch(/nunca vão ao modelo de linguagem/);
    expect(coleta).toMatch(/nunca a URL da página/);
  });

  it("o que fica guardado: 10 dias de cache, 90 dias de histórico só com a opção ligada, 30 dias de registros, 24 horas de sessão", () => {
    const guarda = sectionText("guarda");
    expect(guarda).toContain("10 dias");
    expect(guarda).toContain("90 dias");
    expect(guarda).toContain("30 dias");
    expect(guarda).toContain("24 horas");
    expect(guarda).toMatch(/só se você ligar a opção/);
    expect(guarda).toMatch(/sem dado seu/);
  });

  it("as permissões: exatamente as cinco do manifesto de loja, cada uma com a justificativa", () => {
    const itens = PRIVACY_PAGE.secoes.find((section) => section.id === "permissoes")?.itens ?? [];
    expect(itens.map((item) => /^([A-Za-z]+)/.exec(item)?.[1])).toEqual(["activeTab", "scripting", "sidePanel", "storage", "identity"]);
  });

  it("os direitos apontam para a página Seus dados (exportar e excluir)", () => {
    expect(sectionText("direitos")).toMatch(/Seus dados/);
    expect(sectionText("direitos")).toMatch(/exportar/);
    expect(sectionText("direitos")).toMatch(/excluir/);
  });
});

describe("só texto simples (o repositório e a página são públicos)", () => {
  it.each([
    ["URL", /https?:|www\.|\.com\b|\.app\b|\.dev\b/],
    ["HTML", /[<>]/],
    ["link de markdown", /\]\(/],
    // Qualquer arroba: nenhum texto da política tem uma (e a regex fica linear).
    ["e-mail", /@/],
    ["espaço nas pontas", /^\s|\s$/],
  ])("nenhum texto com %s", (_name, pattern) => {
    expect(allTexts().filter((text) => pattern.test(text))).toEqual([]);
  });

  it("controle positivo: os detectores acham o que foi plantado", () => {
    expect(/https?:|www\.|\.com\b|\.app\b|\.dev\b/.test("veja exemplo.com")).toBe(true);
    // Montado em tempo de execução, para a varredura pública do repositório não ver um e-mail (cuidado 35).
    expect(/@/.test(["fale com alguem", "exemplo.test"].join("@"))).toBe(true);
    expect(/[<>]/.test("<b>x</b>")).toBe(true);
  });

  it("nenhum texto vazio, e o catálogo inteiro congelado", () => {
    expect(allTexts().every((text) => text.length > 0)).toBe(true);
    expect(Object.isFrozen(PRIVACY_PAGE)).toBe(true);
    expect(Object.isFrozen(PRIVACY_PAGE.secoes)).toBe(true);
    expect(PRIVACY_PAGE.secoes.every((section) => Object.isFrozen(section) && Object.isFrozen(section.itens))).toBe(true);
    expect(Object.isFrozen(PRIVACY_FACTS)).toBe(true);
    expect(Object.isFrozen(PRIVACY_FACTS.provedores)).toBe(true);
  });
});
