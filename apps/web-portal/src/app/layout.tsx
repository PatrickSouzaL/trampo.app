// Layout raiz do portal. Sem fonte remota (a CSP só aceita `font-src 'self'`) e sem script próprio: o Next aplica o
// nonce da CSP do pedido aos scripts dele (ADR-027 D8). O rodapé leva só o link da política de privacidade (PRE-LOJA-01).
import type { Metadata } from "next";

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
      <body className="min-h-full flex flex-col">
        {children}
        <footer className="mx-auto mt-auto px-6 py-6 text-sm">
          <a href="/privacidade" className="underline">
            {PRIVACY_LINK_TEXT}
          </a>
        </footer>
      </body>
    </html>
  );
}
