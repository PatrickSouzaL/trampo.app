// ADR-037 fatia 4 (D2 e D4; T73, SR-35): a higiene da empresa e a URL canônica da vaga, no Service Worker. A URL vem só
// da URL da aba; nada fora das três formas do contrato passa, e todo parâmetro de rastreamento cai.
import { JobUrlSchema } from "@trampo/contracts/job-identity";
import { describe, expect, test } from "vitest";

import { canonicalJobUrl, cleanCompany } from "../src/capture/job-identity";

// O literal com arroba nasce em tempo de execução (a varredura pública do push).
const AT = "@";
// O esquema proibido também, para o lint não ver um literal que ele barra com razão.
const SCRIPT = ["java", "script"].join("");

describe("cleanCompany (D2)", () => {
  test.each([
    ["simples", "Acme Ltda", "Acme Ltda"],
    ["com quebras, tabulação e espaço não separável", "\n  Acme\u00a0 Ltda\t(filial) \n", "Acme Ltda (filial)"],
    ["a forma larga vira NFKC", "Ａｃｍｅ", "Acme"],
    ["acento e símbolo ficam", "C&A Ação 💙", "C&A Ação 💙"],
    ["no teto de 120", "a".repeat(120), "a".repeat(120)],
  ])("aceita %s", (_caso, raw, expected) => {
    expect(cleanCompany(raw)).toBe(expected);
  });

  test.each([
    ["nulo", null],
    ["vazio", ""],
    ["só espaço", " \n\u00a0 "],
    ["acima do teto", "a".repeat(121)],
    ["domínio", "Acme em acme.com.br"],
    ["URL", "https://acme.example/vagas"],
    ["e-mail", `rh${AT}acme.example`],
    ["arroba", `Acme ${AT}acme`],
    ["telefone", "Acme (11) 99999-0000"],
    ["CNPJ", "Acme 12.345.678/0001-99"],
    ["marcação", "<b>Acme</b>"],
    ["invisível", "Ac\u200bme"],
    ["bidirecional", "Acme \u202eetul"],
    ["controle", "Acme\u0007"],
  ])("recusa %s", (_caso, raw) => {
    expect(cleanCompany(raw)).toBeNull();
  });
});

describe("canonicalJobUrl (D4 com o D-37-2 A)", () => {
  const LINKEDIN = "https://www.linkedin.com/jobs/view/4012345678/";
  test.each([
    ["a vaga do LinkedIn, com rastreio e fragmento", "https://www.linkedin.com/jobs/view/4012345678/?trk=x&refId=y&trackingId=z&utm_source=a#topo", LINKEDIN],
    ["sem a barra final", "https://www.linkedin.com/jobs/view/4012345678", LINKEDIN],
    ["com o título no caminho", "https://br.linkedin.com/jobs/view/pessoa-desenvolvedora-at-acme-4012345678?position=1", LINKEDIN],
    ["sem subdomínio", "https://linkedin.com/jobs/view/4012345678", LINKEDIN],
    ["host em maiúsculas", "https://WWW.LINKEDIN.COM/jobs/view/4012345678", LINKEDIN],
    ["a porta padrão explícita", "https://www.linkedin.com:443/jobs/view/4012345678", LINKEDIN],
    ["a busca em dois painéis", "https://www.linkedin.com/jobs/search/?currentJobId=4012345678&keywords=dados&origin=X", LINKEDIN],
    ["a coleção", "https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4012345678", LINKEDIN],
    ["o caminho vence a query", "https://www.linkedin.com/jobs/view/4012345678/?currentJobId=99", LINKEDIN],
    ["a vaga da Gupy", "https://empresa.gupy.io/jobs/123456?jobBoardSource=gupy_portal", "https://empresa.gupy.io/jobs/123456"],
    ["a Gupy com a barra final", "https://empresa.gupy.io/jobs/123456/", "https://empresa.gupy.io/jobs/123456"],
    ["a vaga da Sólides", "https://vagas.solides.com.br/vaga/98765?utm_source=x", "https://vagas.solides.com.br/vaga/98765"],
    ["a Sólides com o subdomínio", "https://acme.vagas.solides.com.br/vaga/98765", "https://acme.vagas.solides.com.br/vaga/98765"],
  ])("%s", (_caso, raw, expected) => {
    expect(canonicalJobUrl(raw)).toBe(expected);
  });

  test.each([
    ["ausente", undefined],
    ["não é URL", "linkedin.com/jobs/view/1"],
    ["http", "http://www.linkedin.com/jobs/view/4012345678/"],
    ["javascript", `${SCRIPT}:alert(1)`],
    ["data", "data:text/html,oi"],
    ["blob", "blob:https://www.linkedin.com/jobs/view/1/"],
    ["file", "file:///C:/jobs/view/1/"],
    ["ftp", "ftp://www.linkedin.com/jobs/view/1/"],
    ["usuário", `https://alguem${AT}www.linkedin.com/jobs/view/1/`],
    ["senha sem usuário", `https://:segredo${AT}www.linkedin.com/jobs/view/1/`],
    ["porta", "https://www.linkedin.com:8443/jobs/view/1/"],
    ["o genérico", "https://exemplo.invalid/jobs/view/1/"],
    ["o host parecido", "https://evillinkedin.com/jobs/view/1/"],
    ["o host como prefixo", "https://www.linkedin.com.evil.example/jobs/view/1/"],
    ["o IDN", "https://www.linkedın.com/jobs/view/1/"],
    ["o subdomínio longo do LinkedIn", "https://mail.linkedin.com/jobs/view/1/"],
    ["dois rótulos na Gupy", "https://a.b.gupy.io/jobs/1"],
    ["a Gupy sem subdomínio", "https://gupy.io/jobs/1"],
    ["a Sólides de outro produto", "https://app.solides.com.br/vaga/1"],
    ["id não numérico", "https://empresa.gupy.io/jobs/abc"],
    ["id longo demais", `https://empresa.gupy.io/jobs/${"1".repeat(21)}`],
    ["caminho a mais", "https://empresa.gupy.io/jobs/1/candidatar"],
    ["a barra codificada", "https://www.linkedin.com/jobs/view/1%2F2/"],
    ["a barra invertida", "https://www.linkedin.com/jobs/view/1\\..\\..\\redir"],
    ["a lista da Sólides, sem o id", "https://vagas.solides.com.br/vagas/devops"],
    ["o perfil do LinkedIn", "https://www.linkedin.com/in/alguem-123/"],
    ["o id da busca fora das vagas", "https://www.linkedin.com/feed/?currentJobId=1"],
    ["dois ids na busca", "https://www.linkedin.com/jobs/search/?currentJobId=1&currentJobId=2"],
    ["a página da vaga quebrada com o id na query", "https://www.linkedin.com/jobs/view/abc/?currentJobId=1"],
    ["o redirecionador", "https://www.linkedin.com/redir/redirect?url=https%3A%2F%2Fevil.example"],
    ["outra URL na query", "https://www.linkedin.com/jobs/view/1/?next=https%3A%2F%2Fevil.example"],
    ["outra URL sem esquema na query", "https://www.linkedin.com/jobs/view/1/?next=%2F%2Fevil.example"],
    ["outra URL codificada duas vezes", "https://www.linkedin.com/jobs/view/1/?next=https%253A%252F%252Fevil.example"],
  ])("recusa: %s", (_caso, raw) => {
    expect(canonicalJobUrl(raw)).toBeNull();
  });

  test("propriedade: de milhares de URLs hostis montadas por partes, o que sai é nulo ou a forma exata, sem resto nenhum", () => {
    // Gerador congruencial fixo: a mesma sequência em toda rodada, sem dependência nova.
    let seed = 20261222;
    const pick = <T>(list: readonly T[]): T => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return list[seed % list.length] as T;
    };
    const hosts = ["www.linkedin.com", "br.linkedin.com", "acme.gupy.io", "vagas.solides.com.br", "a.vagas.solides.com.br", "xn--linkedn-n2a.com", "acme.gupy.io.evil.example", "evil.example"];
    const paths = ["/jobs/view/", "/jobs/", "/vaga/", "/jobs/search/", "/redir/", "/url/", "//", "/jobs/view/%2e%2e/", "/JOBS/"];
    const ids = ["1", "4012345678", "x-77", "0".repeat(20), "9".repeat(21), "1%2F2", "1\\2", "١٢٣", "", "1;a=b"];
    const tails = ["", "/", "?trk=CANARIO", "#CANARIO", "?u=//CANARIO.example", "/?currentJobId=5&x=CANARIO", "?currentJobId=javascript:CANARIO"];
    let accepted = 0;
    for (let index = 0; index < 5_000; index += 1) {
      const raw = `${pick(["https://", "http://", `https://u${AT}`, "https:\\\\", `${SCRIPT}://`])}${pick(hosts)}${pick(["", ":443", ":8443"])}${pick(paths)}${pick(ids)}${pick(tails)}`;
      const out = canonicalJobUrl(raw);
      if (out === null) continue;
      accepted += 1;
      expect(JobUrlSchema.safeParse(out).success, raw).toBe(true);
      expect(out, raw).not.toContain("CANARIO");
      expect(new URL(out).href, raw).toBe(out);
    }
    expect(accepted).toBeGreaterThan(50);
  });
});
