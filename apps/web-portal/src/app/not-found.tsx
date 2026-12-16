// 404 dinâmico: página estática não recebe o nonce da CSP (documentação do Next 16.4.2, `content-security-policy.md`,
// "Forcing dynamic rendering"), e os scripts dela seriam bloqueados (ADR-027 D8).
import Link from "next/link";
import { connection } from "next/server";

export default async function NotFound() {
  await connection();
  return (
    <main className="page max-w-md items-start">
      <h1 className="page-title">Página não encontrada</h1>
      <p className="lead">O endereço não existe ou mudou.</p>
      <Link href="/" prefetch={false} className="btn-primary">
        Voltar ao início
      </Link>
    </main>
  );
}
