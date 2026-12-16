// A navegação das páginas da conta (sessão 53, MVP Polish): só links, nenhum formulário (o "Sair" e o "Sair de todos
// os dispositivos" ficam no painel, onde a confirmação mora) e nenhum JS próprio. A página ativa vem da própria página,
// marcada com `aria-current`; o CSS pinta a partir dele. Os rótulos curtos não repetem o texto dos links do painel,
// para cada link da página continuar com um nome só.
const ITEMS = Object.freeze([
  { id: "painel", href: "/conta", label: "Painel" },
  { id: "criterios", href: "/conta/criterios", label: "Critérios" },
  { id: "analises", href: "/conta/analises", label: "Histórico" },
  { id: "dados", href: "/conta/dados", label: "Dados" },
] as const);

export type AccountSection = (typeof ITEMS)[number]["id"];

export function AccountNav({ active }: { readonly active: AccountSection }) {
  return (
    <nav aria-label="Conta" data-nav="conta" className="account-nav -mx-1 flex flex-wrap gap-1 border-b border-line pb-3">
      {ITEMS.map((item) => (
        <a key={item.id} href={item.href} aria-current={item.id === active ? "page" : undefined}>
          {item.label}
        </a>
      ))}
    </nav>
  );
}
