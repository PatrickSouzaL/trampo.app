// Layout raiz do portal. Sem fonte remota (a CSP só aceita `font-src 'self'`) e sem script próprio: o Next aplica o
// nonce da CSP do pedido aos scripts dele (ADR-027 D8). O cabeçalho leva só a marca (um link para o início, sem ler a
// sessão: o layout vale também para a política de privacidade e o 404). O rodapé leva só o link da política de
// privacidade (PRE-LOJA-01).
import type { Metadata } from "next";
import Link from "next/link";

import { PRIVACY_LINK_TEXT } from "../server/privacy";
import "./globals.css";

export const metadata: Metadata = {
  title: "Trampo",
  description: "Portal do Trampo",
  // O mesmo valor do cabeçalho (ADR-027 D8 e §7): com `no-referrer`, o POST do "Sair" levaria `Origin: null`.
  referrer: "same-origin",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <header className="border-b border-line bg-surface">
          <div className="mx-auto flex w-full max-w-5xl items-center px-4 py-3 sm:px-6">
            <Link href="/" prefetch={false} className="flex items-center gap-2 text-lg font-bold tracking-tight text-ink">
              <span aria-hidden="true" className="grid size-7 place-items-center rounded-lg bg-brand text-sm text-white">
                T
              </span>
              Trampo
            </Link>
          </div>
        </header>
        <div className="flex flex-1 flex-col">{children}</div>
        <footer className="mt-auto border-t border-line bg-surface px-4 py-6 text-center text-sm text-muted">
          <a href="/privacidade" className="link">
            {PRIVACY_LINK_TEXT}
          </a>
        </footer>
      </body>
    </html>
  );
}
