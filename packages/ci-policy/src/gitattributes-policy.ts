// Política do `.gitattributes` (QA-03 item 2, sessão 44). O SQL vai ao banco byte a byte: a CLI do Supabase aplica as
// migrations como estão na cópia de trabalho. Com o `core.autocrlf` do Windows, a função do hook ficava gravada com o CR
// e o restauro do `auth-hook.db.test.ts` pelo psql, sem ele, e o md5 da definição divergia na 1ª rodada. A regra prende
// todo `.sql` em LF, e nenhuma linha (antes ou depois) pode mexer no fim de linha de um `.sql`.

/** A linha exigida, comparada com os espaços normalizados. */
export const REQUIRED_SQL_RULE = "*.sql text eol=lf";

/** Padrões que alcançam qualquer arquivo, inclusive os `.sql`. */
const CATCH_ALL = new Set(["*", "**", "**/*"]);
/** Atributos que mudam o fim de linha ou desligam a conversão de texto. */
const EOL_ATTRIBUTE = /^(?:-?text(?:=.*)?|!text|-?eol(?:=.*)?|!eol|binary|-?crlf|!crlf)$/;

/** Os achados (código e linha), sem o conteúdo do arquivo. Vazio = conforme. */
export function auditGitattributes(text: string): string[] {
  const findings: string[] = [];
  let required = false;
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    const [pattern = "", ...attributes] = line.split(/\s+/);
    if (`${pattern} ${attributes.join(" ")}` === REQUIRED_SQL_RULE) {
      required = true;
      return;
    }
    const touchesSql = pattern.endsWith(".sql") || (CATCH_ALL.has(pattern) && attributes.some((a) => EOL_ATTRIBUTE.test(a)));
    if (touchesSql) findings.push(`sql_sobrescrito: linha ${index + 1}`);
  });
  return required ? findings : ["sql_sem_eol_lf", ...findings];
}
