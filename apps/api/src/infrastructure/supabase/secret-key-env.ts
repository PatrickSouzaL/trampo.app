// Nenhuma chave de alto privilégio no ambiente da API (ADR-029 D1; ADR-030 D5 e §8.3 condição 5; emenda da sessão 36
// do ADR-007 D5). A exclusão da conta é a função do banco, e todo cliente de usuário usa só a publishable: a
// `SUPABASE_SECRET_KEY` não tem leitor. Presente, mesmo vazia, derruba o boot (variável morta não fica no ambiente, e uma
// chave secret esquecida num painel seria lida por quem visse as variáveis). A mensagem é fixa e não repete valor.
export class SupabaseSecretKeyError extends Error {
  constructor() {
    super("SUPABASE_SECRET_KEY não pode existir no ambiente da API (ADR-029 D1: nenhuma chave de alto privilégio)");
    this.name = "SupabaseSecretKeyError";
  }
}

export function assertNoSupabaseSecretKey(source: Readonly<Record<string, string | undefined>>): void {
  if (source["SUPABASE_SECRET_KEY"] !== undefined) throw new SupabaseSecretKeyError();
}
