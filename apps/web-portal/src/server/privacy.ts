// A política de privacidade (PRE-LOJA-01; ADR-004 emenda da sessão 41, D-L5; a política completa da trilha B0a,
// ADR-031 §7.12). Um catálogo fechado: a página só o renderiza como texto. Nenhum número sem a fonte (o teste de unidade
// prende cada um: a retenção e o teto do texto ao contrato, o cache e os provedores ao código da API, a sessão à política
// do portal, os operadores à evidência no repositório, as permissões e o Uso Limitado à listagem da loja). Só texto
// simples: nenhuma URL, HTML ou e-mail no catálogo; o contato do controlador vem da configuração (nunca do repositório).
import { ANALYSES_RETENTION_DAYS, JOB_TEXT_MAX_CHARS } from "@trampo/contracts/limits";

import type { PrivacyContact } from "./config";

export const PRIVACY_FACTS = Object.freeze({
  /** O histórico das análises, só com a opção ligada (ADR-031 D3). */
  historicoDias: ANALYSES_RETENTION_DAYS,
  /** O teto do texto da vaga que sai do navegador (ADR-005, a borda da API). */
  textoMaxCaracteres: JOB_TEXT_MAX_CHARS,
  /** O cache dos fatos extraídos da vaga, sem dado do usuário (ADR-015, `CACHE_POLICY.ttlSeconds`). */
  cacheDias: 10,
  /** Os registros da plataforma (Cloud Logging, retenção padrão do bucket `_Default`; ADR-030 §8). */
  registrosDias: 30,
  /** A idade máxima da sessão do portal (`PORTAL_SESSION_POLICY.maxAgeSeconds`). */
  sessaoPortalHoras: 24,
  /** Os provedores do modelo de linguagem com adapter de produção (o `composeProductionApp`), nesta ordem. */
  provedores: Object.freeze(["Groq", "Cloudflare Workers AI"] as const),
  /**
   * Os operadores da Fase 1, nesta ordem (ADR-031 §7.12 D5): cada um com a evidência no repositório (o teste confere).
   * Onde cada um processa vem do ADR-030 (fora do código): todos nos Estados Unidos, menos a rede global da Cloudflare.
   */
  operadores: Object.freeze(["Google Cloud", "Vercel", "Supabase", "Upstash", "Groq", "Cloudflare Workers AI"] as const),
});

export interface PrivacySection {
  readonly id: string;
  readonly titulo: string;
  readonly itens: readonly string[];
}

const thousands = (value: number): string => value.toLocaleString("pt-BR");
const [primary, fallback] = PRIVACY_FACTS.provedores;
const [google, vercel, supabase, upstash, groq, cloudflare] = PRIVACY_FACTS.operadores;

const section = (id: string, titulo: string, itens: readonly string[]): PrivacySection =>
  Object.freeze({ id, titulo, itens: Object.freeze([...itens]) });

/** O texto do link no rodapé e na página "Seus dados". */
export const PRIVACY_LINK_TEXT = "Política de privacidade";

/** As justificativas das permissões e a declaração de Uso Limitado: iguais às da listagem da loja (P-2). */
const PERMISSIONS: readonly (readonly [string, string])[] = [
  ["activeTab", "ler o texto do anúncio só na aba ativa, e só depois do clique."],
  ["scripting", "rodar a leitura do anúncio nessa aba, também só depois do clique."],
  ["sidePanel", "mostrar o relatório ao lado da página."],
  ["storage", "guardar a sessão de login na memória de sessão e o seu aceite do aviso de uso."],
  ["identity", "abrir a janela de login do provedor."],
];
/** Os sites opcionais do aviso de vaga aberta (ADR-039), com a mesma justificativa da listagem; o endereço vira o nome. */
const OPTIONAL_SITES: readonly (readonly [string, string])[] = [
  ["LinkedIn", "opcional e desligado na instalação: só se o usuário ligar o aviso de vaga aberta no LinkedIn. A extensão usa apenas o endereço da página, no próprio navegador, para mostrar no ícone que há uma vaga; não lê nem altera a página e não envia nada."],
  ["Gupy", "opcional e desligado na instalação: só se o usuário ligar o aviso de vaga aberta na Gupy. A extensão usa apenas o endereço da página, no próprio navegador, para mostrar no ícone que há uma vaga; não lê nem altera a página e não envia nada."],
  ["Sólides", "opcional e desligado na instalação: só se o usuário ligar o aviso de vaga aberta na Sólides. A extensão usa apenas o endereço da página, no próprio navegador, para mostrar no ícone que há uma vaga; não lê nem altera a página e não envia nada."],
];
const LIMITED_USE =
  "O uso das informações recebidas pela extensão segue a Política de Dados do Usuário da Chrome Web Store, incluindo os requisitos de Uso Limitado: os dados servem só ao propósito único da extensão, só vão aos operadores necessários para a análise, ninguém os lê fora das exceções da política e eles nunca são usados para publicidade, vendidos ou usados para avaliar crédito.";

export const PRIVACY_PAGE = Object.freeze({
  titulo: "Política de privacidade",
  atualizado: "Atualizada em 22 de dezembro de 2026.",
  introducao:
    "O Trampo é uma extensão para Chrome e Edge, com um portal, que analisa uma vaga de emprego contra os critérios que você salvou. Esta página diz o que sai do seu navegador, quem processa, onde, para quê e por quanto tempo fica guardado.",
  secoes: Object.freeze([
    section("proposito", "Para que serve", [
      "Analisar a vaga de emprego aberta na aba, quando você clica no ícone da extensão, contra os critérios que você salvou no portal, e mostrar uma nota com os motivos.",
    ]),
    section("coleta", "O que sai do navegador, e só quando você clica em Analisar", [
      `O texto visível do anúncio da vaga na aba ativa, com no máximo ${thousands(PRIVACY_FACTS.textoMaxCaracteres)} caracteres, e o título; nunca o conteúdo de outras abas.`,
      "Só se você ligar, no portal, o histórico e também a guarda da empresa e do link: o nome da empresa que aparece no anúncio e o endereço da vaga, reduzido ao site e ao número da vaga, sem parâmetros de rastreamento. O endereço só sai em páginas de vaga do LinkedIn, da Gupy e da Sólides. Sem esse aceite, nem a empresa nem o endereço são enviados.",
      "Esse texto vai para a API do Trampo, hospedada no Google Cloud Run nos Estados Unidos, por conexão segura.",
      `Na API, e-mails, telefones, CPF, CNPJ e links do texto são mascarados antes de qualquer outra etapa. O texto mascarado e cortado vai a um modelo de linguagem (${primary} e, como reserva, ${fallback}) só para extrair os fatos da vaga.`,
      "Seus critérios, seu perfil, o nome da empresa enviado à parte e o endereço da vaga nunca vão ao modelo de linguagem: a nota é calculada pela API, não pelo modelo.",
    ]),
    section("aviso-de-vaga", "O aviso de vaga aberta, só se você ligar", [
      "Vem desligado. Você liga cada site (LinkedIn, Gupy ou Sólides) num botão do painel da extensão, e o navegador pede a sua permissão. O texto do navegador fala em ler e alterar os dados do site: a extensão não faz isso com o aviso ligado.",
      "Com um site ligado, a extensão vê o endereço das páginas que você abre nele, para reconhecer uma vaga e mostrar um ponto no ícone, ou a nota se você já a analisou. O texto da página continua sendo lido só quando você clica.",
      "Nada disso sai do navegador. O endereço reduzido da vaga, um código calculado do texto que você mandou analisar e a nota ficam só na memória de sessão, que some ao fechar o navegador, ao sair da conta e ao desligar o site.",
    ]),
    section("guarda", "O que fica guardado, e por quanto tempo", [
      `Os fatos extraídos da vaga, sem dado seu, num cache por até ${PRIVACY_FACTS.cacheDias} dias, para a mesma vaga não ser processada de novo.`,
      "Seus critérios, com a pretensão salarial cifrada, até você excluir a conta.",
      `O histórico das análises, só se você ligar a opção no portal: a nota, o resumo de como cada critério contou (atende, não atende ou não informado, sem texto da vaga), o veredito, a data e a sua avaliação, por ${PRIVACY_FACTS.historicoDias} dias. Com ele ligado, cada análise guarda também a plataforma da vaga e a versão do modelo, sem dado seu, pelo mesmo prazo, para medir quantas notas recebem discordância. Desligar a opção apaga o histórico na hora.`,
      `O cargo, a empresa e o link da vaga, só se você der um segundo aceite no portal, junto das análises do histórico e pelo mesmo prazo de ${PRIVACY_FACTS.historicoDias} dias. Quem já tinha o histórico ligado continua sem eles até aceitar. Desligar essa opção apaga na hora os três campos de todas as análises, e o resto do histórico fica.`,
      "A busca que você digita no histórico do portal viaja no endereço da página: os registros da API não a guardam, mas os da Vercel e do Supabase podem guardá-la pelo prazo de cada um.",
      `Registros técnicos da API, sem o texto da vaga, sem token e sem o seu endereço IP no registro de pedidos da plataforma, por até ${PRIVACY_FACTS.registrosDias} dias.`,
      "Contadores de limite de uso, com o seu identificador e o endereço IP pseudonimizados, que expiram sozinhos.",
      `A sessão de login da extensão só na memória de sessão do navegador, que some ao fechar o navegador; no portal, um cookie de sessão selado que vale no máximo ${PRIVACY_FACTS.sessaoPortalHoras} horas.`,
    ]),
    section("operadores", "Quem processa os dados, onde e para quê", [
      `${google} (Cloud Run e Cloud Logging), nos Estados Unidos: hospeda a API, que recebe o texto da vaga e calcula a nota, e guarda os registros técnicos por até ${PRIVACY_FACTS.registrosDias} dias.`,
      `${vercel}, nos Estados Unidos: hospeda este portal.`,
      `${supabase}, nos Estados Unidos: o login e o banco de dados com os seus critérios e, se você ligar as opções, o histórico das análises e o cargo, a empresa e o link das vagas.`,
      `${upstash}, nos Estados Unidos: o cache dos fatos da vaga, sem dado seu, e os contadores de limite de uso, pseudonimizados.`,
      `${groq}, nos Estados Unidos: o modelo de linguagem que extrai os fatos do texto mascarado da vaga; pelo contrato de serviço, não usa o texto para treinar modelos.`,
      `${cloudflare}, na rede global da Cloudflare: o modelo de reserva, com o mesmo texto mascarado; não usa o texto para treinar modelos nem o guarda depois do pedido.`,
    ]),
    section("transferencia", "Transferência internacional de dados (LGPD, art. 33)", [
      "Os dados acima são processados fora do Brasil, nos Estados Unidos e, no modelo de reserva, na rede global da Cloudflare, porque é lá que a API, o portal, o banco e os modelos de linguagem rodam: o texto da vaga só pelo tempo da análise, os fatos extraídos no cache e os dados da conta até a exclusão.",
      "Medidas de segurança: conexão segura em todo o caminho; a pretensão salarial cifrada; o banco com isolamento por usuário; o identificador e o endereço IP pseudonimizados nos contadores; e-mails, telefones, CPF, CNPJ e links mascarados antes do modelo de linguagem.",
      "O mecanismo legal da transferência (LGPD, art. 33) está em revisão e será publicado nesta página antes da abertura do beta.",
      "Você pode pedir ao controlador o texto das garantias da transferência e peticionar à Autoridade Nacional de Proteção de Dados (ANPD).",
    ]),
    section("login", "Login", [
      "O login é feito pelo Supabase Auth, com GitHub ou Google. O Trampo recebe o identificador da conta e o e-mail que o provedor informa; nenhuma senha passa pelo Trampo.",
    ]),
    section("nunca", "O que nunca acontece", [
      "Venda ou compartilhamento de dados para publicidade.",
      "Leitura do conteúdo de páginas sem o seu clique.",
      "Código remoto: tudo o que a extensão roda está no pacote publicado.",
    ]),
    section("direitos", "Seus direitos (LGPD)", [
      "Na página Seus dados do portal, você pode exportar os seus dados (ou só o histórico, em planilha, na página dele) e excluir a conta, e ligar ou desligar o histórico das análises e a guarda do cargo, da empresa e do link.",
      "Você também pode falar com o controlador pelo contato abaixo e peticionar à ANPD.",
    ]),
    section("uso-limitado", "Uso limitado (Chrome Web Store)", [LIMITED_USE]),
    section(
      "permissoes",
      "Por que a extensão pede cada permissão",
      [...PERMISSIONS.map(([permission, why]) => `${permission}: ${why}`), ...OPTIONAL_SITES.map(([site, why]) => `Site ${site}: ${why}`)],
    ),
  ]),
  voltar: "Voltar ao início",
});

/** O texto do controlador quando o contato ainda não foi configurado (o item do §8 do threat model não se marca). */
export const CONTROLLER_PENDING = "O nome do controlador e o contato serão publicados nesta página antes da abertura do beta.";

/** A seção do controlador: o nome e o e-mail da configuração, só como texto (nunca um link `mailto:`). */
export function controllerSection(contact: PrivacyContact | null): PrivacySection {
  const itens = contact === null ? [CONTROLLER_PENDING] : [`Controlador: ${contact.name}.`, `Contato para assuntos de privacidade: ${contact.email}.`];
  return section("controlador", "Controlador e contato", itens);
}

/** As seções da página, na ordem: o controlador logo depois dos direitos, antes do Uso Limitado. */
export function privacySections(contact: PrivacyContact | null): readonly PrivacySection[] {
  const sections = [...PRIVACY_PAGE.secoes];
  sections.splice(sections.findIndex((item) => item.id === "uso-limitado"), 0, controllerSection(contact));
  return Object.freeze(sections);
}
