// A política de privacidade (PRE-LOJA-01; ADR-004 emenda da sessão 41, D-L5; runbook loja-extensao §4; a política
// completa da trilha B0a, ADR-031 §7.12). O texto é um catálogo em src/server, e nenhum número entra sem a fonte: a
// retenção e o teto do texto vêm do contrato; o TTL do cache e os provedores são lidos do código da API; os operadores, da
// evidência no repositório; as permissões e o Uso Limitado, da listagem da loja (o portal não importa a API nem a
// extensão: o teste lê o texto, como o gotrue.test.ts faz com o contrato). Só texto simples: nenhuma URL, HTML, link de
// markdown ou e-mail no catálogo (o repositório é público); o contato vem da configuração.
import { readFileSync } from "node:fs";

import { ANALYSES_RETENTION_DAYS, JOB_TEXT_MAX_CHARS } from "@trampo/contracts/limits";
import { describe, expect, it } from "vitest";

import {
  CONTROLLER_PENDING,
  PRIVACY_FACTS,
  PRIVACY_LINK_TEXT,
  PRIVACY_PAGE,
  controllerSection,
  privacySections,
} from "../../src/server/privacy";
import { PORTAL_SESSION_POLICY } from "../../src/server/session";

const repoFile = (relative: string): string => readFileSync(new URL(`../../../../${relative}`, import.meta.url), "utf8");
const apiSource = (relative: string): string => repoFile(`apps/api/src/${relative}`);
const listing = JSON.parse(repoFile("apps/extension/store/listing.json")) as {
  permissoes: Record<string, string>;
  sitesOpcionais: Record<string, string>;
  usoLimitado: string;
};
const allTexts = (): string[] => [
  PRIVACY_PAGE.titulo,
  PRIVACY_PAGE.atualizado,
  PRIVACY_PAGE.introducao,
  PRIVACY_PAGE.voltar,
  PRIVACY_LINK_TEXT,
  ...privacySections(null).flatMap((section) => [section.titulo, ...section.itens]),
];
const items = (id: string): readonly string[] => PRIVACY_PAGE.secoes.find((section) => section.id === id)?.itens ?? [];
const sectionText = (id: string): string => items(id).join(" ");
// Montado em tempo de execução: nenhum e-mail literal no repositório (cuidado 48).
const CONTACT = { name: "Maria da Silva", email: ["privacidade", "exemplo.test"].join("@") };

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

  it("os operadores: a lista literal, cada um com a evidência no repositório (o Vercel pelo ADR-030, fora do código)", () => {
    expect(PRIVACY_FACTS.operadores).toEqual(["Google Cloud", "Vercel", "Supabase", "Upstash", "Groq", "Cloudflare Workers AI"]);
    const apiEnv = repoFile("apps/api/.env.example").split(/\r?\n/);
    for (const name of ["SUPABASE_URL=", "UPSTASH_REDIS_REST_URL=", "GROQ_API_KEY=", "CLOUDFLARE_ACCOUNT_ID="]) {
      expect(apiEnv.some((line) => line.startsWith(name)), name).toBe(true);
    }
    const ci = repoFile(".github/workflows/ci.yml");
    expect(ci).toContain("docker.pkg.dev");
    expect(ci).toContain("gcloud run deploy trampo-api");
  });
});

describe("o texto diz os números e os fatos certos, na seção certa", () => {
  it("as seções do catálogo, nesta ordem, e o controlador entre os direitos e o Uso Limitado", () => {
    expect(PRIVACY_PAGE.secoes.map((section) => section.id)).toEqual([
      "proposito",
      "coleta",
      "aviso-de-vaga",
      "guarda",
      "operadores",
      "transferencia",
      "login",
      "nunca",
      "direitos",
      "uso-limitado",
      "permissoes",
    ]);
    expect(privacySections(null).map((section) => section.id)).toEqual([
      "proposito",
      "coleta",
      "aviso-de-vaga",
      "guarda",
      "operadores",
      "transferencia",
      "login",
      "nunca",
      "direitos",
      "controlador",
      "uso-limitado",
      "permissoes",
    ]);
  });

  it("o que sai do navegador: só com o clique, o teto do texto, a máscara e os dois provedores; o perfil nunca vai ao modelo", () => {
    const coleta = sectionText("coleta");
    expect(coleta).toContain("15.000 caracteres");
    expect(coleta).toContain("Groq");
    expect(coleta).toContain("Cloudflare Workers AI");
    expect(coleta).toMatch(/mascarados/);
    expect(coleta).toMatch(/nunca vão ao modelo de linguagem/);
    expect(coleta).toMatch(/nunca o conteúdo de outras abas/);
  });

  it("a identificação da vaga (ADR-037 §4, condição 9): a empresa e o link só com o segundo aceite, sem rastreamento, e o que apaga", () => {
    const company = items("coleta").filter((item) => /nome da empresa que aparece/.test(item));
    expect(company).toHaveLength(1);
    expect(company[0]).toMatch(/^Só se você ligar, no portal, o histórico e também/);
    expect(company[0]).toMatch(/sem parâmetros de rastreamento/);
    expect(company[0]).toMatch(/Sem esse aceite, nem a empresa nem o endereço são enviados/);
    for (const platform of ["LinkedIn", "Gupy", "Sólides"]) expect(company[0]).toContain(platform);
    const stored = items("guarda").filter((item) => /^O cargo, a empresa e o link/.test(item));
    expect(stored).toHaveLength(1);
    expect(stored[0]).toContain("90 dias");
    expect(stored[0]).toMatch(/segundo aceite/);
    expect(stored[0]).toMatch(/Desligar essa opção apaga na hora os três campos/);
    expect(sectionText("guarda")).toMatch(/resumo de como cada critério contou/);
    expect(items("operadores")[2]).toMatch(/o cargo, a empresa e o link/);
    expect(sectionText("direitos")).toMatch(/guarda do cargo, da empresa e do link/);
    // A frase que deixou de ser verdade não volta.
    expect(allTexts().filter((text) => /nunca a URL/.test(text))).toEqual([]);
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

  it("os operadores (Res. CD/ANPD 19/2024, art. 17 §2, II e IV): um item por operador, na ordem, com o país e a finalidade", () => {
    const operators = items("operadores");
    expect(operators.map((item) => PRIVACY_FACTS.operadores.find((name) => item.startsWith(`${name} `) || item.startsWith(`${name},`)))).toEqual([
      ...PRIVACY_FACTS.operadores,
    ]);
    for (const item of operators.slice(0, 5)) expect(item).toContain("nos Estados Unidos:");
    expect(operators[5]).toContain("na rede global da Cloudflare:");
    expect(operators[0]).toContain("30 dias");
  });

  it("o \"sem treino\" só onde a fonte confirma: o Groq e a Cloudflare Workers AI (P-5)", () => {
    const training = allTexts().filter((text) => /trein/.test(text));
    expect(training).toEqual([items("operadores")[4], items("operadores")[5]]);
    expect(training[0]).toMatch(/^Groq, /);
    expect(training[1]).toMatch(/^Cloudflare Workers AI, /);
  });

  it("a transferência (art. 33): o país, as medidas, a ANPD e o mecanismo ainda em revisão, nunca dado como decidido (P-6)", () => {
    const transfer = sectionText("transferencia");
    expect(transfer).toContain("fora do Brasil, nos Estados Unidos");
    expect(transfer).toMatch(/pretensão salarial cifrada/);
    expect(transfer).toContain("Autoridade Nacional de Proteção de Dados (ANPD)");
    expect(transfer).toContain("está em revisão");
    expect(allTexts().filter((text) => /cláusulas-padrão|consentimento específico|adequação/i.test(text))).toEqual([]);
  });

  it("a busca do histórico viaja no endereço (ADR-040): a política diz onde ela pode ficar", () => {
    expect(sectionText("guarda")).toMatch(/A busca que você digita no histórico.*registros da API não a guardam.*Vercel e do Supabase/);
  });

  it("o aviso de vaga aberta (ADR-039): desligado, por site, só o endereço, nada sai do navegador e o que apaga", () => {
    const aviso = sectionText("aviso-de-vaga");
    expect(aviso).toMatch(/^Vem desligado\./);
    expect(aviso).toMatch(/LinkedIn, Gupy ou Sólides/);
    expect(aviso).toMatch(/vê o endereço das páginas que você abre nele/);
    expect(aviso).toMatch(/O texto da página continua sendo lido só quando você clica/);
    expect(aviso).toMatch(/Nada disso sai do navegador.*ao fechar o navegador, ao sair da conta e ao desligar o site/);
    // A promessa geral não pode mais dizer que a extensão não vê nada sem o clique.
    expect(sectionText("nunca")).toContain("Leitura do conteúdo de páginas sem o seu clique.");
  });

  it("as permissões e o Uso Limitado: iguais à listagem da loja, na mesma ordem (P-2)", () => {
    // ADR-039: os sites opcionais, com o nome no lugar do endereço (a página não tem URL).
    const sites = Object.values(listing.sitesOpcionais).map((why, i) => `Site ${["LinkedIn", "Gupy", "Sólides"][i]}: ${why}`);
    expect(sites).toHaveLength(3);
    expect(items("permissoes")).toEqual([...Object.entries(listing.permissoes).map(([name, why]) => `${name}: ${why}`), ...sites]);
    expect(items("permissoes").slice(0, 5).map((item) => /^([A-Za-z]+)/.exec(item)?.[1])).toEqual(["activeTab", "scripting", "sidePanel", "storage", "identity"]);
    expect(items("uso-limitado")).toEqual([listing.usoLimitado]);
  });

  it("os direitos apontam para a página Seus dados (exportar e excluir) e para a ANPD", () => {
    expect(sectionText("direitos")).toMatch(/Seus dados/);
    expect(sectionText("direitos")).toMatch(/exportar/);
    expect(sectionText("direitos")).toMatch(/excluir/);
    expect(sectionText("direitos")).toMatch(/ANPD/);
  });
});

describe("o controlador e o contato (ADR-031 §7.12 D4, P-3)", () => {
  it("sem a configuração, a seção diz que o contato ainda não foi publicado", () => {
    expect(controllerSection(null)).toEqual({ id: "controlador", titulo: "Controlador e contato", itens: [CONTROLLER_PENDING] });
  });

  it("com a configuração, o nome e o e-mail como texto, nunca um link", () => {
    const filled = controllerSection(CONTACT);
    expect(filled.itens).toEqual([`Controlador: ${CONTACT.name}.`, `Contato para assuntos de privacidade: ${CONTACT.email}.`]);
    expect(filled.itens.join(" ")).not.toMatch(/mailto|href/);
    expect(privacySections(CONTACT).find((section) => section.id === "controlador")).toEqual(filled);
    expect(Object.isFrozen(filled) && Object.isFrozen(filled.itens)).toBe(true);
  });
});

describe("só texto simples (o repositório e a página são públicos)", () => {
  it.each([
    ["URL", /https?:|www\.|\.com\b|\.app\b|\.dev\b/],
    ["HTML", /[<>]/],
    ["link de markdown", /\]\(/],
    // Qualquer arroba: nenhum texto do catálogo tem uma (e a regex fica linear).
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
    expect(Object.isFrozen(PRIVACY_FACTS.operadores)).toBe(true);
    expect(Object.isFrozen(privacySections(null))).toBe(true);
  });
});
