import { describe, expect, it } from "vitest";

import { COOKIE_NAMES, cookieClear, cookieWrite, hasCookie, readCookie, replaceCookie, serializeCookie } from "../../src/server/cookies";
import { SECURITY_HEADERS, buildCsp } from "../../src/server/headers";
import { CRITERIA_FIELDS } from "../../src/server/criteria-form";
import {
  ACCOUNT_NOTICES,
  ACCOUNT_PAGE_TEXTS,
  CRITERIA_FIELD_ERRORS,
  CRITERIA_NOTICES,
  CRITERIA_PAGE_TEXTS,
  DRAFT_NOTICES,
  LOGOUT_EVERYWHERE_TEXTS,
  NOTICES,
  parseAccountNotice,
  parseCriteriaNotice,
  parseNotice,
} from "../../src/server/notices";

describe("cookies (ADR-027 D3)", () => {
  it("nomes com o prefixo __Host-", () => {
    expect(COOKIE_NAMES).toEqual({ sessao: "__Host-trampo-sessao", fluxo: "__Host-trampo-fluxo", rascunho: "__Host-trampo-rascunho" });
  });

  it("Set-Cookie com os atributos exatos, na ordem", () => {
    expect(serializeCookie(cookieWrite(COOKIE_NAMES.fluxo, "f1.a.b.c.d", 300))).toBe("__Host-trampo-fluxo=f1.a.b.c.d; Path=/; Max-Age=300; HttpOnly; Secure; SameSite=Lax");
    expect(serializeCookie(cookieClear(COOKIE_NAMES.sessao))).toBe("__Host-trampo-sessao=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
  });

  it("Max-Age inteiro e nunca negativo", () => {
    expect(cookieWrite(COOKIE_NAMES.sessao, "v", 12.9).maxAge).toBe(12);
    expect(cookieWrite(COOKIE_NAMES.sessao, "v", -5).maxAge).toBe(0);
  });

  it("lê um cookie do cabeçalho Cookie, só pelo nome exato", () => {
    const header = "a=1; __Host-trampo-sessao=s1.x; __Host-trampo-sessao-x=2";
    expect(readCookie(header, COOKIE_NAMES.sessao)).toBe("s1.x");
    expect(readCookie(header, COOKIE_NAMES.fluxo)).toBeUndefined();
    expect(readCookie(null, COOKIE_NAMES.fluxo)).toBeUndefined();
    expect(readCookie("__Host-trampo-fluxo", COOKIE_NAMES.fluxo)).toBeUndefined();
  });

  it("hasCookie acha o nome uma ou mais vezes, com qualquer valor (para apagar)", () => {
    expect(hasCookie(`a=1; ${COOKIE_NAMES.rascunho}=r1.x`, COOKIE_NAMES.rascunho)).toBe(true);
    expect(hasCookie(`${COOKIE_NAMES.rascunho}=a; ${COOKIE_NAMES.rascunho}=b`, COOKIE_NAMES.rascunho)).toBe(true);
    expect(hasCookie(`${COOKIE_NAMES.rascunho}`, COOKIE_NAMES.rascunho)).toBe(true);
    expect(hasCookie(`${COOKIE_NAMES.rascunho}-x=1`, COOKIE_NAMES.rascunho)).toBe(false);
    expect(hasCookie(null, COOKIE_NAMES.rascunho)).toBe(false);
  });

  it("o cookie repetido no cabeçalho não vale (plantado por outra origem)", () => {
    expect(readCookie("__Host-trampo-sessao=a; __Host-trampo-sessao=b", COOKIE_NAMES.sessao)).toBeUndefined();
  });

  it("troca ou tira o cookie do pedido sem mexer nos outros", () => {
    expect(replaceCookie("a=1; __Host-trampo-sessao=velho", cookieWrite(COOKIE_NAMES.sessao, "novo", 10))).toBe("a=1; __Host-trampo-sessao=novo");
    expect(replaceCookie("a=1; __Host-trampo-sessao=velho", cookieClear(COOKIE_NAMES.sessao))).toBe("a=1");
    expect(replaceCookie(null, cookieWrite(COOKIE_NAMES.sessao, "novo", 10))).toBe("__Host-trampo-sessao=novo");
    expect(replaceCookie(null, cookieClear(COOKIE_NAMES.sessao))).toBe("");
  });
});

describe("CSP e cabeçalhos (ADR-027 D8)", () => {
  it("CSP com nonce, strict-dynamic e frame-ancestors 'none'", () => {
    expect(buildCsp({ nonce: "N", https: true, dev: false })).toBe(
      "default-src 'self'; script-src 'self' 'nonce-N' 'strict-dynamic'; style-src 'self' 'nonce-N'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests",
    );
  });

  it("upgrade-insecure-requests só em https; unsafe-eval só em desenvolvimento", () => {
    const local = buildCsp({ nonce: "N", https: false, dev: false });
    expect(local).not.toContain("upgrade-insecure-requests");
    expect(local).not.toContain("unsafe-eval");
    expect(buildCsp({ nonce: "N", https: false, dev: true })).toContain("script-src 'self' 'nonce-N' 'strict-dynamic' 'unsafe-eval';");
  });

  it("os demais cabeçalhos, uma vez cada", () => {
    expect(SECURITY_HEADERS).toEqual([
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      // `same-origin`: nenhum Referer para outra origem, e o POST do "Sair" leva o `Origin` exato (ADR-027 §7).
      { key: "Referrer-Policy", value: "same-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
      { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
    ]);
  });
});

describe("avisos (ADR-027 D7)", () => {
  it("catálogo fechado; valor fora dele é ignorado", () => {
    expect(Object.keys(NOTICES).sort()).toEqual(["entrada_recusada", "login_falhou", "saiu", "saiu_de_tudo", "saiu_local", "saiu_sem_confirmar", "servico_indisponivel", "sessao_expirada"].concat(["conta_excluida"]).sort());
    expect(parseNotice("saiu")).toBe("saiu");
    expect(parseNotice("saiu_de_tudo")).toBe("saiu_de_tudo");
    expect(parseNotice("saiu_sem_confirmar")).toBe("saiu_sem_confirmar");
    expect(parseNotice("<script>")).toBeNull();
    expect(parseNotice("toString")).toBeNull();
    expect(parseNotice(undefined)).toBeNull();
    expect(parseNotice(["saiu"])).toBeNull();
  });

  it("nenhum texto com link ou marcação", () => {
    for (const text of Object.values(NOTICES)) expect(text).not.toMatch(/[<>]|https?:/);
  });

  it("sair de tudo (ADR-027 §9.2): o sucesso diz o prazo real, e a falha não promete a saída dos outros dispositivos", () => {
    // O access já emitido vale até o `exp` (900 s): o texto nunca promete corte imediato.
    expect(NOTICES.saiu_de_tudo).toBe("Você saiu de todos os dispositivos. A extensão e os outros navegadores param de funcionar em até 15 minutos.");
    expect(NOTICES.saiu_sem_confirmar).toBe(
      "Você saiu deste navegador, mas não conseguimos confirmar a saída dos outros dispositivos. Entre de novo e repita. Sem isso, as outras sessões expiram sozinhas em até 24 horas.",
    );
    expect(NOTICES.saiu_sem_confirmar).not.toMatch(/saiu de todos/i);
  });

  it("a página de confirmação (ADR-027 §9.2): textos fixos, com o efeito real e sem prometer corte imediato", () => {
    expect(Object.keys(LOGOUT_EVERYWHERE_TEXTS)).toEqual(["titulo", "efeito", "prazo", "confirmar", "voltar"]);
    expect(LOGOUT_EVERYWHERE_TEXTS.prazo).toBe("A extensão e os outros navegadores saem na próxima renovação, em até 15 minutos. Depois disso, será preciso entrar de novo em cada um.");
    expect(LOGOUT_EVERYWHERE_TEXTS.efeito).toMatch(/extensão/);
    for (const text of Object.values(LOGOUT_EVERYWHERE_TEXTS)) {
      expect(text).not.toMatch(/[<>]|https?:/);
      expect(text).not.toMatch(/imediat|na hora|agora mesmo/i);
      expect(text.length).toBeGreaterThan(5);
    }
  });
});

describe("avisos e textos da conta (ADR-029 D9)", () => {
  it("catálogo fechado próprio; valor fora dele (inclusive o de outro catálogo) é ignorado", () => {
    expect(Object.keys(ACCOUNT_NOTICES).sort()).toEqual([
      "exclusao_frase_errada",
      "exclusao_indisponivel",
      "exclusao_nao_confirmada",
      "exclusao_pede_login",
      "exportacao_indisponivel",
      "historico_apagado",
      "historico_formulario_recusado",
      "historico_indisponivel",
      "historico_ligado",
      "historico_nao_confirmado",
      "identificacao_apagada",
      "identificacao_ligada",
    ]);
    expect(parseAccountNotice("exclusao_pede_login")).toBe("exclusao_pede_login");
    for (const value of ["conta_excluida", "saiu", "criterios_salvos", "toString", "<script>", undefined, ["exclusao_indisponivel"]]) expect(parseAccountNotice(value)).toBeNull();
  });

  it("conta_excluida só existe no catálogo da página inicial, e diz o prazo real das outras sessões", () => {
    expect(NOTICES.conta_excluida).toBe("Sua conta e os seus dados foram excluídos. A extensão e os outros navegadores saem em até 15 minutos.");
    expect(Object.hasOwn(ACCOUNT_NOTICES, "conta_excluida")).toBe(false);
  });

  it("T30: o não confirmado não promete nem nega; o indisponível e o do login dizem que nada foi excluído", () => {
    expect(ACCOUNT_NOTICES.exclusao_nao_confirmada).toBe(
      "Não conseguimos confirmar a exclusão. Abra Seus critérios: se eles sumiram e você for desconectado em alguns minutos, a conta foi excluída. Se continuam lá, tente de novo.",
    );
    expect(ACCOUNT_NOTICES.exclusao_nao_confirmada).not.toMatch(/nada foi exclu|foram exclu|excluída com sucesso/i);
    for (const notice of [ACCOUNT_NOTICES.exclusao_indisponivel, ACCOUNT_NOTICES.exclusao_pede_login]) expect(notice).toContain("Nada foi excluído.");
    expect(ACCOUNT_NOTICES.exportacao_indisponivel).not.toMatch(/exclu/i);
    expect(ACCOUNT_NOTICES.exclusao_frase_errada).toContain("excluir minha conta");
    expect(ACCOUNT_NOTICES.exclusao_pede_login).toContain("10 minutos");
  });

  it("textos das páginas: a frase a digitar, sem volta, o prazo das outras sessões e o que fica fora do arquivo", () => {
    expect(Object.keys(ACCOUNT_PAGE_TEXTS)).toEqual([
      "titulo", "exportar", "exportarFora", "baixar", "excluirLink", "excluirTitulo", "excluirEfeito", "excluirSemVolta", "excluirPrazo", "excluirInstrucao", "excluirBotao", "loginAntigo", "voltarDados", "voltarConta",
      "historicoTitulo", "historicoGuarda", "historicoLigado", "historicoDesligado", "historicoNaoLido", "historicoLigar", "historicoAvisoDesligar", "historicoDesligar",
      "identificacaoTitulo", "identificacaoConvite", "identificacaoGuarda", "identificacaoLigar", "identificacaoLigada", "identificacaoAvisoDesligar", "identificacaoDesligar",
    ]);
    expect(ACCOUNT_PAGE_TEXTS.excluirInstrucao).toBe("Para confirmar, digite a frase: excluir minha conta");
    expect(ACCOUNT_PAGE_TEXTS.excluirSemVolta).toBe("Não há como desfazer. Se você entrar de novo depois, será uma conta nova e vazia.");
    expect(ACCOUNT_PAGE_TEXTS.excluirPrazo).toContain("15 minutos");
    // F1-PORTAL-05: o e-mail e os provedores entram no arquivo; o nome e a foto do IdP ficam fora.
    expect(ACCOUNT_PAGE_TEXTS.exportar).toMatch(/e-mail, os provedores de login e a data da conta/);
    expect(ACCOUNT_PAGE_TEXTS.exportarFora).toMatch(/nome e a foto/);
    expect(ACCOUNT_PAGE_TEXTS.loginAntigo).toContain("10 minutos");
    for (const text of [...Object.values(ACCOUNT_NOTICES), ...Object.values(ACCOUNT_PAGE_TEXTS)]) {
      expect(text).not.toMatch(/[<>]|https?:/);
      expect(text.length).toBeGreaterThan(5);
    }
  });
});

describe("avisos dos critérios (ADR-028 D5 e D7)", () => {
  it("catálogo fechado próprio; valor fora dele é ignorado", () => {
    expect(Object.keys(CRITERIA_NOTICES).sort()).toEqual([
      "arquivo_grande",
      "arquivo_indisponivel",
      "arquivo_lido",
      "arquivo_nao_aberto",
      "arquivo_recusado",
      "arquivo_sem_criterios",
      "criterios_indisponiveis",
      "criterios_invalidos",
      "criterios_nao_confirmados",
      "criterios_recusados",
      "criterios_salvos",
      "formulario_recusado",
    ]);
    expect([...DRAFT_NOTICES].sort()).toEqual(["arquivo_lido", "criterios_indisponiveis", "criterios_invalidos", "criterios_nao_confirmados", "criterios_recusados"]);
    for (const key of ["arquivo_recusado", "arquivo_grande", "arquivo_nao_aberto"] as const) expect(CRITERIA_NOTICES[key]).toContain("Nada mudou.");
    expect(parseCriteriaNotice("criterios_salvos")).toBe("criterios_salvos");
    for (const value of ["saiu", "toString", "<script>", undefined, ["criterios_salvos"]]) expect(parseCriteriaNotice(value)).toBeNull();
  });

  it("um texto de erro por campo do contrato, e nenhum texto com link ou marcação", () => {
    expect(Object.keys(CRITERIA_FIELD_ERRORS)).toEqual([...CRITERIA_FIELDS]);
    for (const text of [...Object.values(CRITERIA_NOTICES), ...Object.values(CRITERIA_FIELD_ERRORS), ...Object.values(CRITERIA_PAGE_TEXTS)]) {
      expect(text).not.toMatch(/[<>]|https?:/);
      expect(text.length).toBeGreaterThan(5);
    }
  });
});

describe("estado da página (ADR-027 D6 e D7)", () => {
  it("o aviso explícito vem primeiro; sem ele, o estado do proxy", async () => {
    const { homeFor, noticeFor } = await import("../../src/server/page-state");
    expect(noticeFor("saiu", "expirada")).toBe("saiu");
    expect(noticeFor("lixo", "expirada")).toBe("sessao_expirada");
    expect(noticeFor(undefined, "indisponivel")).toBe("servico_indisponivel");
    expect(noticeFor(undefined, "ativa")).toBeNull();
    expect(noticeFor(undefined, null)).toBeNull();
    expect(homeFor("expirada")).toBe("/?aviso=sessao_expirada");
    expect(homeFor("ausente")).toBe("/");
  });
});

describe("avisos e textos da opção do histórico (ADR-031 §7.2 D6.5; condição 21)", () => {
  it("o desligar avisa ANTES do clique que o histórico será apagado, e o botão diz o mesmo", () => {
    expect(ACCOUNT_PAGE_TEXTS.historicoAvisoDesligar).toBe("Ao desligar, todo o histórico já guardado (as análises e as suas avaliações) é apagado na hora. Não há como desfazer.");
    expect(ACCOUNT_PAGE_TEXTS.historicoDesligar).toBe("Desligar e apagar o histórico");
    expect(ACCOUNT_PAGE_TEXTS.historicoGuarda).toMatch(/90 dias/);
    expect(ACCOUNT_PAGE_TEXTS.historicoGuarda).toMatch(/nunca o texto da vaga/);
  });

  it("o segundo aceite (ADR-037, D-37-3 A): diz o que guarda, por quanto tempo e que sem ele nada sai, antes do clique", () => {
    expect(ACCOUNT_PAGE_TEXTS.identificacaoConvite).toMatch(/cargo, a empresa e o link.*Sem este aceite, nada disso é enviado nem guardado/);
    expect(ACCOUNT_PAGE_TEXTS.identificacaoGuarda).toMatch(/90 dias.*LinkedIn, da Gupy e da Sólides, sem parâmetros de rastreamento/);
    expect(ACCOUNT_PAGE_TEXTS.identificacaoAvisoDesligar).toMatch(/somem na hora.*Não há como desfazer/);
    expect(ACCOUNT_NOTICES.identificacao_apagada).toMatch(/foram apagados de todas as análises/);
    expect(ACCOUNT_NOTICES.identificacao_ligada).not.toMatch(/apagad/);
  });

  it("`historico_apagado` é a única promessa de apagar; o não confirmado não promete nem nega; o indisponível diz que nada mudou", () => {
    expect(ACCOUNT_NOTICES.historico_apagado).toBe("Histórico desligado e apagado. As próximas análises não serão guardadas.");
    const others = [ACCOUNT_NOTICES.historico_nao_confirmado, ACCOUNT_NOTICES.historico_indisponivel, ACCOUNT_NOTICES.historico_formulario_recusado, ACCOUNT_NOTICES.historico_ligado];
    for (const text of others) expect(text).not.toMatch(/apagad|foi apag|exclu/i);
    expect(ACCOUNT_NOTICES.historico_nao_confirmado).toBe("Não conseguimos confirmar a mudança. Recarregue esta página para ver o estado da opção e, se precisar, tente de novo.");
    expect(ACCOUNT_NOTICES.historico_nao_confirmado).not.toMatch(/nada mudou/i);
    for (const text of [ACCOUNT_NOTICES.historico_indisponivel, ACCOUNT_NOTICES.historico_formulario_recusado]) expect(text).toContain("Nada mudou.");
    expect(ACCOUNT_NOTICES.historico_ligado).toMatch(/90 dias/);
  });
});
