// A política de privacidade (PRE-LOJA-01; a URL que a listagem da loja aponta). Server Component, sem JS próprio, sem
// sessão e sem leitura de pedido: só o catálogo de src/server/privacy.ts, como texto, com o controlador e o contato da
// configuração (ADR-031 §7.12 D4: dados de implantação, nunca do repositório; o e-mail só como texto). Dinâmica de propósito: página
// estática não recebe o nonce da CSP (o mesmo motivo do 404; `cacheComponents` desligado, cuidado 33).
import Link from "next/link";
import { connection } from "next/server";

import { readPortalConfig } from "../../server/config";
import { PRIVACY_PAGE, privacySections } from "../../server/privacy";

export default async function Privacidade() {
  await connection();
  return (
    <main className="page max-w-3xl">
      <div className="flex flex-col gap-2">
        <h1 className="page-title">{PRIVACY_PAGE.titulo}</h1>
        <p data-privacidade="atualizado" className="hint">
          {PRIVACY_PAGE.atualizado}
        </p>
      </div>
      <article className="card flex flex-col gap-8 text-base leading-relaxed">
        <p className="text-lg text-ink">{PRIVACY_PAGE.introducao}</p>
        {privacySections(readPortalConfig().privacyContact).map((section) => (
          <section key={section.id} data-privacidade={section.id} className="flex flex-col gap-3">
            <h2 className="section-title border-b border-line pb-2">{section.titulo}</h2>
            <ul className="flex list-disc flex-col gap-2 pl-6 text-ink marker:text-brand">
              {section.itens.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </article>
      <Link href="/" prefetch={false} className="link self-start">
        {PRIVACY_PAGE.voltar}
      </Link>
    </main>
  );
}
