// QA-03 item 2 (sessão 44): o SQL vai ao banco byte a byte, então o `.gitattributes` prende `*.sql` em LF, e nenhuma
// linha depois desfaz isso. O teste do repositório confere o arquivo real e, na estação, que nenhuma migration da cópia
// de trabalho tem o CR (o CI faz o checkout em LF e passa trivialmente; a estação com o core.autocrlf é quem cai).
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { REQUIRED_SQL_RULE, auditGitattributes } from "../src/gitattributes-policy.js";

const ROOT_DIR = fileURLToPath(new URL("../../../", import.meta.url));
const MIGRATIONS_DIR = `${ROOT_DIR}supabase/migrations/`;

describe("auditGitattributes", () => {
  it("a regra exigida, com comentário e linha em branco, não tem achado", () => {
    expect(REQUIRED_SQL_RULE).toBe("*.sql text eol=lf");
    expect(auditGitattributes("# o SQL vai ao banco byte a byte\n\n*.sql text eol=lf\n")).toEqual([]);
    expect(auditGitattributes("*.sql   text\teol=lf\r\n*.png binary\n")).toEqual([]);
    expect(auditGitattributes("  *.sql text eol=lf  \n   # comentário recuado\n")).toEqual([]);
  });

  it("sem a regra: sql_sem_eol_lf", () => {
    expect(auditGitattributes("")).toEqual(["sql_sem_eol_lf"]);
    expect(auditGitattributes("*.sql text\n")).toEqual(["sql_sem_eol_lf", "sql_sobrescrito: linha 1"]);
    expect(auditGitattributes("# *.sql text eol=lf\n")).toEqual(["sql_sem_eol_lf"]);
    expect(auditGitattributes("*.sql text eol=lf extra\n")).toEqual(["sql_sem_eol_lf", "sql_sobrescrito: linha 1"]);
  });

  it.each([
    ["outra linha para o *.sql", "*.sql -text"],
    ["o binary num .sql de uma pasta", "supabase/migrations/*.sql binary"],
    ["o eol=crlf num .sql", "seed.sql eol=crlf"],
    ["o curinga com eol", "* text=auto eol=crlf"],
    ["o curinga de pastas com eol", "**/* eol=crlf"],
    ["o curinga binário", "** binary"],
    ["o curinga sem texto", "* -text"],
    ["o curinga com crlf", "* crlf"],
  ])("%s depois da regra: sql_sobrescrito", (_name, line) => {
    expect(auditGitattributes(`*.sql text eol=lf\n${line}\n`)).toEqual(["sql_sobrescrito: linha 2"]);
  });

  it("o curinga que não mexe em fim de linha e os padrões de outra extensão passam", () => {
    expect(auditGitattributes("*.sql text eol=lf\n* linguist-vendored=false\n*.sqlite binary\n*.md text eol=crlf\n")).toEqual([]);
  });
});

describe("o .gitattributes e as migrations do repositório", () => {
  it("o .gitattributes real não viola a política", () => {
    expect(auditGitattributes(readFileSync(`${ROOT_DIR}.gitattributes`, "utf8"))).toEqual([]);
  });

  it("nenhuma migration tem CR na cópia de trabalho (a função do hook chega ao banco igual ao restauro do teste)", () => {
    const files = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql"));
    expect(files.length).toBeGreaterThan(0);
    const withCr = files.filter((name) => readFileSync(MIGRATIONS_DIR + name).includes(0x0d));
    expect(withCr).toEqual([]);
  });
});
