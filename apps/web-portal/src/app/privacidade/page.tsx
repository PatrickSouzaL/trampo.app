// A política de privacidade (PRE-LOJA-01; a URL que a listagem da loja aponta). Server Component, sem JS próprio, sem
// sessão e sem leitura de pedido: só o catálogo de src/server/privacy.ts, como texto. Dinâmica de propósito: página
// estática não recebe o nonce da CSP (o mesmo motivo do 404; `cacheComponents` desligado, cuidado 33).
import Link from "next/link";
import { connection } from "next/server";

import { PRIVACY_PAGE } from "../../server/privacy";

export default async function Privacidade() {
  await connection();
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-6 py-16">
      <h1 className="text-2xl font-semibold">{PRIVACY_PAGE.titulo}</h1>
      <p data-privacidade="atualizado">{PRIVACY_PAGE.atualizado}</p>
      <p>{PRIVACY_PAGE.introducao}</p>
      {PRIVACY_PAGE.secoes.map((section) => (
        <section key={section.id} data-privacidade={section.id} className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{section.titulo}</h2>
          <ul className="flex list-disc flex-col gap-2 pl-6">
            {section.itens.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
      <Link href="/" prefetch={false} className="underline">
        {PRIVACY_PAGE.voltar}
      </Link>
    </main>
  );
}
