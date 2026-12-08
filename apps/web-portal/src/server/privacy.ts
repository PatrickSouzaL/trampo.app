// A política de privacidade (PRE-LOJA-01; ADR-004 emenda da sessão 41, D-L5; o texto do runbook loja-extensao §4 revisto
// contra o código na sessão 43). Um catálogo fechado: a página só o renderiza como texto. Nenhum número sem a fonte (o
// teste de unidade prende cada um: a retenção e o teto do texto ao contrato, o cache e os provedores ao código da API, a
// sessão à política do portal). Só texto simples: nenhuma URL, HTML ou e-mail.
import { ANALYSES_RETENTION_DAYS, JOB_TEXT_MAX_CHARS } from "@trampo/contracts/limits";

export const PRIVACY_FACTS = Object.freeze({
  /** O histórico das análises, só com a opção ligada (ADR-031 D3). */
  historicoDias: ANALYSES_RETENTION_DAYS,
  /** O teto do texto da vaga que sai do navegador (ADR-005, a borda da API). */
  textoMaxCaracteres: JOB_TEXT_MAX_CHARS,
  /** O cache dos fatos extraídos da vaga, sem dado do usuário (ADR-015, `CACHE_POLICY.ttlSeconds`). */
  cacheDias: 10,
  /** Os registros da plataforma (Cloud Logging, retenção padrão; ADR-030 §8). */
  registrosDias: 30,
  /** A idade máxima da sessão do portal (`PORTAL_SESSION_POLICY.maxAgeSeconds`). */
  sessaoPortalHoras: 24,
  /** Os provedores do modelo de linguagem com adapter de produção (o `composeProductionApp`), nesta ordem. */
  provedores: Object.freeze(["Groq", "Cloudflare Workers AI"] as const),
});

export interface PrivacySection {
  readonly id: string;
  readonly titulo: string;
  readonly itens: readonly string[];
}

const thousands = (value: number): string => value.toLocaleString("pt-BR");
const [primary, fallback] = PRIVACY_FACTS.provedores;

const section = (id: string, titulo: string, itens: readonly string[]): PrivacySection =>
  Object.freeze({ id, titulo, itens: Object.freeze([...itens]) });

/** O texto do link no rodapé e na página "Seus dados". */
export const PRIVACY_LINK_TEXT = "Política de privacidade";

export const PRIVACY_PAGE = Object.freeze({
  titulo: "Política de privacidade",
  atualizado: "Atualizada em 7 de dezembro de 2026.",
  introducao:
    "O Trampo é uma extensão para Chrome e Edge, com um portal, que analisa uma vaga de emprego contra os critérios que você salvou. Esta página diz o que sai do seu navegador, para onde vai e por quanto tempo fica guardado.",
  secoes: Object.freeze([
    section("proposito", "Para que serve", [
      "Analisar a vaga de emprego aberta na aba, quando você clica no ícone da extensão, contra os critérios que você salvou no portal, e mostrar uma nota com os motivos.",
    ]),
    section("coleta", "O que sai do navegador, e só quando você clica em Analisar", [
      `O texto visível do anúncio da vaga na aba ativa, com no máximo ${thousands(PRIVACY_FACTS.textoMaxCaracteres)} caracteres, e o título; nunca a URL da página nem o conteúdo de outras abas.`,
      "Esse texto vai para a API do Trampo, hospedada no Google Cloud Run nos Estados Unidos, por conexão segura.",
      `Na API, e-mails, telefones, CPF, CNPJ e links do texto são mascarados antes de qualquer outra etapa. O texto mascarado e cortado vai a um modelo de linguagem (${primary} e, como reserva, ${fallback}) só para extrair os fatos da vaga.`,
      "Seus critérios e seu perfil nunca vão ao modelo de linguagem: a nota é calculada pela API, não pelo modelo.",
    ]),
    section("guarda", "O que fica guardado, e por quanto tempo", [
      `Os fatos extraídos da vaga, sem dado seu, num cache por até ${PRIVACY_FACTS.cacheDias} dias, para a mesma vaga não ser processada de novo.`,
      "Seus critérios, com a pretensão salarial cifrada, até você excluir a conta.",
      `O histórico das análises, só se você ligar a opção no portal: a nota, o veredito, a data e a sua avaliação, por ${PRIVACY_FACTS.historicoDias} dias. Com ele ligado, cada análise guarda também a plataforma da vaga e a versão do modelo, sem dado seu, pelo mesmo prazo, para medir quantas notas recebem discordância. Desligar a opção apaga o histórico na hora.`,
      `Registros técnicos da API, sem o texto da vaga, sem token e sem o seu endereço IP no registro de pedidos da plataforma, por até ${PRIVACY_FACTS.registrosDias} dias.`,
      "Contadores de limite de uso, com o seu identificador e o endereço IP pseudonimizados, que expiram sozinhos.",
      `A sessão de login da extensão só na memória de sessão do navegador, que some ao fechar o navegador; no portal, um cookie de sessão selado que vale no máximo ${PRIVACY_FACTS.sessaoPortalHoras} horas.`,
    ]),
    section("login", "Login", [
      "O login é feito pelo Supabase Auth, com GitHub ou Google. O Trampo recebe o identificador da conta e o e-mail que o provedor informa; nenhuma senha passa pelo Trampo.",
    ]),
    section("nunca", "O que nunca acontece", [
      "Venda ou compartilhamento de dados para publicidade.",
      "Leitura de páginas sem o seu clique, ou acesso a outras abas.",
      "Código remoto: tudo o que a extensão roda está no pacote publicado.",
    ]),
    section("direitos", "Seus direitos (LGPD)", [
      "Na página Seus dados do portal, você pode exportar os seus dados e excluir a conta, e ligar ou desligar o histórico das análises.",
    ]),
    section("permissoes", "Por que a extensão pede cada permissão", [
      "activeTab: ler o texto do anúncio só na aba ativa, e só depois do clique.",
      "scripting: rodar a leitura do anúncio nessa aba, também só depois do clique.",
      "sidePanel: mostrar o relatório ao lado da página.",
      "storage: guardar a sessão de login na memória de sessão e o seu aceite do aviso de uso.",
      "identity: abrir a janela de login do provedor.",
    ]),
  ]),
  voltar: "Voltar ao início",
});
