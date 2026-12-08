import { randomBytes } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { PortalConfigError, parsePortalConfig, readPortalConfig, resetPortalConfigForTests } from "../../src/server/config";

const material = (): string => randomBytes(32).toString("base64url");
// A chave publishable é montada em tempo de execução (cuidado 14 do TRILHAS).
const PUBLISHABLE = ["sb", "publishable", "x".repeat(20)].join("_");

function env(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    PORTAL_ORIGIN: "https://portal.exemplo.invalid",
    SUPABASE_URL: "https://projeto.supabase.invalid",
    SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
    API_ORIGIN: "https://api.exemplo.invalid",
    PORTAL_SEAL_KEYS: `a1:${material()}`,
    PORTAL_SEAL_ACTIVE_KEY: "a1",
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetPortalConfigForTests();
});

describe("parsePortalConfig (ADR-027 D9)", () => {
  it("deriva o issuer e o JWKS do SUPABASE_URL e marca o https do portal", () => {
    const config = parsePortalConfig(env());
    expect(config.portalOrigin).toBe("https://portal.exemplo.invalid");
    expect(config.https).toBe(true);
    expect(config.supabaseUrl).toBe("https://projeto.supabase.invalid");
    expect(config.issuer).toBe("https://projeto.supabase.invalid/auth/v1");
    expect(config.jwksUrl.href).toBe("https://projeto.supabase.invalid/auth/v1/.well-known/jwks.json");
    expect(config.publishableKey).toBe(PUBLISHABLE);
    expect(config.sealKeys.active.kid).toBe("a1");
    // ADR-028 D3: a origem exata da API, destino fixo do cliente.
    expect(config.apiOrigin).toBe("https://api.exemplo.invalid");
  });

  it("aceita http só em loopback (portal e Supabase locais)", () => {
    const config = parsePortalConfig(env({ PORTAL_ORIGIN: "http://127.0.0.1:3100", SUPABASE_URL: "http://localhost:54321", API_ORIGIN: "http://127.0.0.1:3000" }));
    expect(config.apiOrigin).toBe("http://127.0.0.1:3000");
    expect(config.https).toBe(false);
    expect(config.portalOrigin).toBe("http://127.0.0.1:3100");
  });

  it.each([
    ["PORTAL_ORIGIN", undefined],
    ["PORTAL_ORIGIN", ""],
    ["PORTAL_ORIGIN", "http://portal.exemplo.invalid"],
    ["PORTAL_ORIGIN", "https://portal.exemplo.invalid/"],
    ["PORTAL_ORIGIN", "https://portal.exemplo.invalid/conta"],
    ["PORTAL_ORIGIN", "https://user:senha@portal.exemplo.invalid"],
    ["PORTAL_ORIGIN", "https://PORTAL.exemplo.invalid"],
    ["PORTAL_ORIGIN", "nada"],
    ["SUPABASE_URL", "http://projeto.supabase.invalid"],
    ["SUPABASE_URL", "https://projeto.supabase.invalid/auth/v1"],
    ["SUPABASE_PUBLISHABLE_KEY", undefined],
    ["SUPABASE_PUBLISHABLE_KEY", ["sb", "secret", "x".repeat(20)].join("_")],
    ["SUPABASE_PUBLISHABLE_KEY", ["ey", "J", "x".repeat(20)].join("")],
    ["SUPABASE_PUBLISHABLE_KEY", `${PUBLISHABLE}\n`],
    ["API_ORIGIN", undefined],
    ["API_ORIGIN", ""],
    ["API_ORIGIN", "http://api.exemplo.invalid"],
    ["API_ORIGIN", "https://api.exemplo.invalid/"],
    ["API_ORIGIN", "https://api.exemplo.invalid/v1"],
    ["API_ORIGIN", "https://API.exemplo.invalid"],
    ["PORTAL_SEAL_KEYS", undefined],
    ["PORTAL_SEAL_KEYS", "a1:curta"],
    ["PORTAL_SEAL_ACTIVE_KEY", "b2"],
  ])("recusa %s = %j, com o nome do campo e sem o valor", (field, value) => {
    const input = env({ [field]: value });
    try {
      parsePortalConfig(input);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(PortalConfigError);
      expect((error as PortalConfigError).field).toBe(field);
      if (value !== undefined && value.length > 0) expect((error as Error).message).not.toContain(value);
    }
  });
});

// ADR-031 §7.12 D4 e P-3: o controlador e o contato da política de privacidade são dados de implantação, nunca do
// repositório. Opcionais (o deploy de hoje não quebra), as duas ou nenhuma, por lista positiva.
describe("parsePortalConfig: o controlador e o contato da política de privacidade", () => {
  // Montado em tempo de execução: nenhum e-mail literal no repositório (cuidado 48).
  const contact = ["privacidade", "exemplo.test"].join("@");

  it("sem as duas variáveis, o contato é nulo", () => {
    expect(parsePortalConfig(env()).privacyContact).toBeNull();
    expect(parsePortalConfig(env({ PRIVACY_CONTROLLER_NAME: "", PRIVACY_CONTACT_EMAIL: "" })).privacyContact).toBeNull();
  });

  it("com as duas, o nome e o e-mail", () => {
    const config = parsePortalConfig(env({ PRIVACY_CONTROLLER_NAME: "Maria da Silva", PRIVACY_CONTACT_EMAIL: contact }));
    expect(config.privacyContact).toEqual({ name: "Maria da Silva", email: contact });
    const accents = parsePortalConfig(env({ PRIVACY_CONTROLLER_NAME: "José D'Ávila-Conceição Jr.", PRIVACY_CONTACT_EMAIL: contact }));
    expect(accents.privacyContact?.name).toBe("José D'Ávila-Conceição Jr.");
  });

  it.each([
    ["só o nome", { PRIVACY_CONTROLLER_NAME: "Maria da Silva" }, "PRIVACY_CONTACT_EMAIL"],
    ["só o e-mail", { PRIVACY_CONTACT_EMAIL: ["a", "exemplo.test"].join("@") }, "PRIVACY_CONTROLLER_NAME"],
  ])("recusa %s", (_label, overrides, field) => {
    expect(() => parsePortalConfig(env(overrides))).toThrow(new PortalConfigError(field));
  });

  it.each([
    ["uma letra", "M"],
    ["com espaço nas pontas", " Maria"],
    ["com HTML", "<b>Maria</b>"],
    ["com arroba", ["maria", "x"].join("@")],
    ["com quebra de linha", "Maria\nSilva"],
    ["longo demais", "M".repeat(121)],
  ])("recusa o nome %s", (_label, name) => {
    expect(() => parsePortalConfig(env({ PRIVACY_CONTROLLER_NAME: name, PRIVACY_CONTACT_EMAIL: contact }))).toThrow(
      new PortalConfigError("PRIVACY_CONTROLLER_NAME"),
    );
  });

  it.each([
    ["sem arroba", "privacidade.exemplo.test"],
    ["sem domínio com ponto", ["privacidade", "exemplo"].join("@")],
    ["com maiúsculas", ["Privacidade", "exemplo.test"].join("@")],
    ["com mailto", "mailto:" + ["privacidade", "exemplo.test"].join("@")],
    ["com espaço", ["priv acidade", "exemplo.test"].join("@")],
    ["com duas arrobas", ["a", "b", "exemplo.test"].join("@")],
    ["longo demais (domínio com muitos rótulos)", ["a", [..."bcde"].map((letter) => letter.repeat(63)).join(".") + ".test"].join("@")],
  ])("recusa o e-mail %s", (_label, email) => {
    expect(() => parsePortalConfig(env({ PRIVACY_CONTROLLER_NAME: "Maria da Silva", PRIVACY_CONTACT_EMAIL: email }))).toThrow(
      new PortalConfigError("PRIVACY_CONTACT_EMAIL"),
    );
  });

  it("a mensagem do erro diz só o campo, nunca o valor", () => {
    expect(() => parsePortalConfig(env({ PRIVACY_CONTROLLER_NAME: "Maria da Silva", PRIVACY_CONTACT_EMAIL: "x" }))).toThrow(
      /^configuração do portal inválida: PRIVACY_CONTACT_EMAIL$/,
    );
  });
});

describe("readPortalConfig", () => {
  it("lê o process.env uma vez e guarda", () => {
    for (const [key, value] of Object.entries(env())) vi.stubEnv(key, value as string);
    const first = readPortalConfig();
    vi.stubEnv("PORTAL_ORIGIN", "https://outro.exemplo.invalid");
    expect(readPortalConfig()).toBe(first);
    resetPortalConfigForTests();
    expect(readPortalConfig().portalOrigin).toBe("https://outro.exemplo.invalid");
  });

  it("falha fechado sem ambiente", () => {
    expect(() => readPortalConfig()).toThrow(PortalConfigError);
  });
});
