// Avisos do portal (ADR-027 D7; os dos critérios, ADR-028 D5). O `?aviso=` só escolhe um texto de um catálogo
// fechado: nenhum texto do GoTrue, do IdP, da API ou do pedido vai à tela.

export const NOTICES = Object.freeze({
  entrada_recusada: "Não foi possível começar a entrada. Use os botões desta página.",
  login_falhou: "Não deu para entrar. Tente de novo.",
  servico_indisponivel: "O serviço de login está indisponível agora. Tente de novo em instantes.",
  sessao_expirada: "Sua sessão expirou. Entre de novo.",
  saiu: "Você saiu.",
  saiu_local: "Você saiu deste navegador, mas não conseguimos confirmar com o servidor. A sessão expira sozinha em até 24 horas.",
  // "Sair de todos os dispositivos" (ADR-027 §9.2): o sucesso só com o 2xx do GoTrue, e o prazo é o do access já emitido.
  saiu_de_tudo: "Você saiu de todos os dispositivos. A extensão e os outros navegadores param de funcionar em até 15 minutos.",
  saiu_sem_confirmar:
    "Você saiu deste navegador, mas não conseguimos confirmar a saída dos outros dispositivos. Entre de novo e repita. Sem isso, as outras sessões expiram sozinhas em até 24 horas.",
  // Só com o 204 da API (ADR-029 D9): a conta e os dados já não existem.
  conta_excluida: "Sua conta e os seus dados foram excluídos. A extensão e os outros navegadores saem em até 15 minutos.",
} as const);

export type Notice = keyof typeof NOTICES;

export function parseNotice(value: unknown): Notice | null {
  return typeof value === "string" && Object.hasOwn(NOTICES, value) ? (value as Notice) : null;
}

/**
 * Os textos fixos da página de confirmação do "Sair de todos os dispositivos" (ADR-027 §9.2). Dizem o efeito real: o
 * access já emitido vale até o fim dele (900 s), então a extensão e os outros navegadores saem na renovação seguinte.
 */
export const LOGOUT_EVERYWHERE_TEXTS = Object.freeze({
  titulo: "Sair de todos os dispositivos",
  efeito: "Isto encerra a sua sessão neste navegador, na extensão e em todo outro navegador em que você entrou.",
  prazo: "A extensão e os outros navegadores saem na próxima renovação, em até 15 minutos. Depois disso, será preciso entrar de novo em cada um.",
  confirmar: "Sair de todos os dispositivos",
  voltar: "Voltar para a sua conta",
} as const);

/** Avisos de exportar e excluir a conta (ADR-029 D9), num catálogo próprio: o `?aviso=` das páginas de dados só escolhe daqui. */
export const ACCOUNT_NOTICES = Object.freeze({
  exportacao_indisponivel: "Não deu para gerar o arquivo agora. Tente de novo em instantes.",
  exclusao_frase_errada: "A frase de confirmação não confere. Digite exatamente: excluir minha conta",
  exclusao_pede_login: "Por segurança, a exclusão só vale nos 10 minutos depois de entrar. Saia, entre de novo e volte a esta página. Nada foi excluído.",
  exclusao_indisponivel: "Não deu para excluir agora: o serviço está indisponível. Nada foi excluído. Tente de novo em instantes.",
  // T30: nem "excluída", nem "nada foi excluído".
  exclusao_nao_confirmada:
    "Não conseguimos confirmar a exclusão. Abra Seus critérios: se eles sumiram e você for desconectado em alguns minutos, a conta foi excluída. Se continuam lá, tente de novo.",
  // A opção do histórico (ADR-031 §7.2 D6.5; condição 21): "apagado" só com o 204 do desligar.
  historico_ligado: "Histórico ligado: as próximas análises ficam guardadas por 90 dias.",
  historico_apagado: "Histórico desligado e apagado. As próximas análises não serão guardadas.",
  // O aceite do cargo, da empresa e do link (ADR-037, D-37-3 A): "apagados" só com o 204 do desligar.
  identificacao_ligada: "Pronto: as próximas análises guardam também o cargo, a empresa e o link da vaga, por 90 dias.",
  identificacao_apagada: "O cargo, a empresa e o link foram apagados de todas as análises. O resto do histórico continua.",
  historico_indisponivel: "Não deu para mudar a opção agora: o serviço está indisponível. Nada mudou. Tente de novo em instantes.",
  // T30: nem "apagado", nem "nada mudou" (o desligar pode ter apagado antes de a resposta se perder).
  historico_nao_confirmado: "Não conseguimos confirmar a mudança. Recarregue esta página para ver o estado da opção e, se precisar, tente de novo.",
  historico_formulario_recusado: "O formulário chegou alterado. Recarregue a página e tente de novo. Nada mudou.",
} as const);

export type AccountNotice = keyof typeof ACCOUNT_NOTICES;

export function parseAccountNotice(value: unknown): AccountNotice | null {
  return typeof value === "string" && Object.hasOwn(ACCOUNT_NOTICES, value) ? (value as AccountNotice) : null;
}

/** Os textos fixos das páginas de dados (ADR-029 D9). Dizem o que a exportação traz e o que a exclusão apaga, sem prometer além disso. */
export const ACCOUNT_PAGE_TEXTS = Object.freeze({
  titulo: "Seus dados",
  exportar: "O arquivo traz o seu e-mail, os provedores de login e a data da conta, os seus critérios (com a pretensão salarial), o registro das suas análises e as suas avaliações, em JSON.",
  exportarFora: "O nome e a foto que o provedor de login informou ficam só no serviço de autenticação, não entram no arquivo e são apagados com a conta.",
  baixar: "Baixar meus dados",
  excluirLink: "Excluir minha conta",
  excluirTitulo: "Excluir minha conta",
  excluirEfeito: "Isto apaga os seus critérios, o registro das suas análises, as suas avaliações, a sua conta e todas as suas sessões.",
  excluirSemVolta: "Não há como desfazer. Se você entrar de novo depois, será uma conta nova e vazia.",
  excluirPrazo: "A extensão e os outros navegadores saem em até 15 minutos.",
  excluirInstrucao: "Para confirmar, digite a frase: excluir minha conta",
  excluirBotao: "Excluir minha conta definitivamente",
  loginAntigo: "Por segurança, a exclusão só vale nos 10 minutos depois de entrar. Saia, entre de novo e volte a esta página.",
  voltarDados: "Voltar para os seus dados",
  voltarConta: "Voltar para a sua conta",
  // A opção do histórico (ADR-031 §7.2 D6.5): o estado, o que é guardado e o aviso do desligar ANTES do clique.
  historicoTitulo: "Histórico das análises",
  historicoGuarda: "Com a opção ligada, cada análise guarda por 90 dias a data, a nota, o que pesou nela, o veredito e o caminho da decisão; nunca o texto da vaga.",
  historicoLigado: "Situação: ligado. As suas análises ficam guardadas por 90 dias.",
  historicoDesligado: "Situação: desligado. Nenhuma análise é guardada.",
  historicoNaoLido: "Não deu para ler esta opção agora. Recarregue a página em instantes.",
  historicoLigar: "Guardar o meu histórico por 90 dias",
  historicoAvisoDesligar: "Ao desligar, todo o histórico já guardado (as análises e as suas avaliações) é apagado na hora. Não há como desfazer.",
  historicoDesligar: "Desligar e apagar o histórico",
  // O segundo aceite (ADR-037, D-37-3 A): só aparece com o histórico ligado, e diz o que muda antes do clique.
  identificacaoTitulo: "Cargo, empresa e link da vaga",
  identificacaoConvite:
    "Novidade, e só se você quiser: o histórico pode guardar também o cargo, a empresa e o link de cada vaga, para você achar a vaga de novo. Sem este aceite, nada disso é enviado nem guardado.",
  identificacaoGuarda:
    "Vale para as próximas análises, por 90 dias. O link só é guardado em vagas do LinkedIn, da Gupy e da Sólides, sem parâmetros de rastreamento. Só você vê esses dados, e eles entram no arquivo de Baixar meus dados.",
  identificacaoLigar: "Aceitar e guardar cargo, empresa e link",
  identificacaoLigada: "Situação: ligado. O cargo, a empresa e o link das vagas ficam guardados por 90 dias.",
  identificacaoAvisoDesligar: "Ao desligar, o cargo, a empresa e o link somem na hora de todas as análises guardadas. A nota e a sua avaliação ficam. Não há como desfazer.",
  identificacaoDesligar: "Desligar e apagar cargo, empresa e link",
} as const);

/**
 * Avisos da avaliação pelo histórico (ADR-031 §7.10 D10.5; PH10), num catálogo próprio: o `?aviso=` da `/conta/analises`
 * só escolhe daqui. "Registrada" só com o 204; o "não confirmada" nunca promete (o upsert é idempotente: repetir é seguro).
 */
export const HISTORY_NOTICES = Object.freeze({
  avaliacao_registrada: "Avaliação registrada.",
  avaliacao_nao_encontrada:
    "Esta análise não está mais guardada: o histórico guarda cada análise por 90 dias, e desligar a opção apaga tudo. Nada foi registrado.",
  avaliacao_indisponivel: "Não deu para registrar a avaliação agora: o serviço está indisponível. Nada mudou. Tente de novo em instantes.",
  avaliacao_nao_confirmada: "Não conseguimos confirmar a avaliação. Veja a linha da análise: se a avaliação não aparecer, avalie de novo.",
  avaliacao_recusada: "O formulário chegou alterado. Recarregue a página e tente de novo. Nada mudou.",
  planilha_indisponivel: "Não deu para gerar a planilha agora. Tente de novo em alguns minutos.",
} as const);

export type HistoryNotice = keyof typeof HISTORY_NOTICES;

export function parseHistoryNotice(value: unknown): HistoryNotice | null {
  return typeof value === "string" && Object.hasOwn(HISTORY_NOTICES, value) ? (value as HistoryNotice) : null;
}

/** Os textos fixos da página do histórico (ADR-031 §7.10). Nenhum texto do servidor vai à tela (PH6). */
export const HISTORY_PAGE_TEXTS = Object.freeze({
  titulo: "Seu histórico de análises",
  explicacao: "As análises guardadas por 90 dias, da mais nova para a mais velha: a data, a nota, o que pesou nela, o veredito e o caminho da decisão. O cargo, a empresa e o link só aparecem se você aceitou guardá-los em Seus dados. Nunca o texto da vaga.",
  desligada: "O histórico está desligado: nenhuma análise é guardada.",
  convite: "Para guardar as próximas análises, ligue a opção em Seus dados.",
  irParaDados: "Ir para Seus dados",
  vazia: "Nenhuma análise guardada ainda.",
  indisponivel: "Não deu para carregar o histórico agora. Tente de novo em instantes.",
  linkInvalido: "O endereço desta página não vale. Volte ao começo do histórico.",
  colunaData: "Data (horário de Brasília)",
  colunaVaga: "Vaga",
  colunaNota: "Nota",
  colunaVeredito: "Veredito",
  colunaCaminho: "Como foi decidida",
  colunaAvaliacao: "Sua avaliação",
  colunaCodigo: "Código da análise",
  vagaSemDados: "Sem cargo nem empresa guardados",
  abrirVaga: "Abrir a vaga",
  detalhe: "O que pesou na nota",
  semAvaliacao: "Sem avaliação",
  alterarAvaliacao: "Alterar avaliação",
  concordou: "Você concordou com a nota",
  discordou: "Você discordou da nota",
  concordo: "Concordo com a nota",
  discordo: "Discordo da nota",
  motivo: "Se discordar, o motivo (opcional)",
  semMotivo: "Sem motivo",
  proxima: "Próxima página",
  comeco: "Voltar ao começo",
  voltarConta: "Voltar para a sua conta",
  linkHistorico: "Seu histórico de análises",
  filtros: "Filtrar as análises",
  filtroVeredito: "Veredito",
  todosVereditos: "Todos",
  filtroBusca: "Cargo ou empresa",
  dicaBusca: "De 2 a 60 caracteres. Com ou sem acento, tanto faz. Só acha as vagas com o cargo ou a empresa guardados.",
  filtrar: "Filtrar",
  limparFiltros: "Limpar filtros",
  buscaInvalida: "A busca precisa ter de 2 a 60 caracteres, sem símbolos invisíveis.",
  vaziaComFiltro: "Nenhuma análise com esses filtros.",
  planilha: "Baixar planilha (.csv)",
  dicaPlanilha: "Todas as análises guardadas, sem os filtros. Usa o mesmo limite de “Baixar os seus dados”.",
} as const);

/** Os textos da comparação (ADR-040 D6). */
export const COMPARE_TEXTS = Object.freeze({
  titulo: "Comparar duas vagas",
  explicacao: "A nota, o veredito e cada critério lado a lado. O que mudou de uma vaga para a outra aparece com a marca Diferente.",
  marcar: "Comparar",
  botao: "Comparar as 2 marcadas",
  dica: "Marque duas vagas desta página. Para achar vagas de outras páginas, use os filtros.",
  nenhuma: "Nenhuma vaga marcada. Volte ao histórico, marque duas vagas e clique em Comparar as 2 marcadas.",
  uma: "Só uma vaga marcada. Volte ao histórico e marque mais uma.",
  demais: "Mais de duas vagas marcadas. Volte ao histórico e deixe só duas.",
  naoEncontrada: "Não encontramos as duas análises no seu histórico. Elas podem ter passado dos 90 dias ou sido apagadas. Volte ao histórico e escolha de novo.",
  indisponivel: "Não deu para carregar a comparação agora. Tente de novo em instantes.",
  voltar: "Voltar ao histórico",
  legenda: "As duas vagas lado a lado",
  criterio: "Critério",
  primeira: "Vaga 1",
  segunda: "Vaga 2",
  data: "Data",
  vaga: "Vaga",
  nota: "Nota",
  veredito: "Veredito",
  difere: "Diferente",
  naoGuardado: "Não guardado",
  empate: "As duas têm a mesma nota.",
  semDetalhe: "Nenhuma das duas guardou o que pesou na nota. As análises novas guardam.",
} as const);

/** Quem está na frente, em uma frase. */
export function compareSummary(difference: number): string {
  if (difference === 0) return COMPARE_TEXTS.empate;
  const points = Math.abs(difference);
  return `A ${difference > 0 ? COMPARE_TEXTS.primeira : COMPARE_TEXTS.segunda} tem ${points} ${points === 1 ? "ponto" : "pontos"} a mais.`;
}

/** Avisos da página de critérios (ADR-028 D5 e D6), num catálogo próprio: o `?aviso=` da `/conta/criterios` só escolhe daqui. */
export const CRITERIA_NOTICES = Object.freeze({
  criterios_salvos: "Critérios salvos.",
  criterios_invalidos: "Alguns campos precisam de ajuste. Veja as marcações no formulário.",
  criterios_recusados: "O servidor recusou os critérios enviados. Revise os campos e salve de novo.",
  criterios_indisponiveis: "Não deu para salvar agora: o serviço está indisponível. Tente de novo em instantes.",
  criterios_nao_confirmados: "Não conseguimos confirmar se salvou. Confira os valores e salve de novo.",
  formulario_recusado: "O formulário chegou incompleto ou alterado. Recarregue a página e tente de novo.",
  arquivo_lido: "Arquivo lido. Nada foi salvo ainda.",
  arquivo_recusado: "Não reconhecemos esse arquivo. Escolha o .json que o botão Baixar critérios gera, com até 64 KB. Nada mudou.",
  arquivo_grande: "O arquivo é válido, mas tem texto demais para abrir aqui. Encurte as listas ou as observações dele e carregue de novo. Nada mudou.",
  arquivo_nao_aberto: "Não deu para abrir o arquivo agora: o serviço está indisponível. Tente de novo em instantes. Nada mudou.",
  arquivo_indisponivel: "Não deu para baixar os critérios agora. Tente de novo em instantes.",
  arquivo_sem_criterios: "Você ainda não salvou critérios, então não há o que baixar.",
} as const);

export type CriteriaNotice = keyof typeof CRITERIA_NOTICES;

/** Os avisos que vêm com rascunho: a gravação que falhou (ADR-028 D8) e o arquivo carregado (§4.8). */
export const DRAFT_NOTICES: ReadonlySet<CriteriaNotice> = new Set(["criterios_invalidos", "criterios_recusados", "criterios_indisponiveis", "criterios_nao_confirmados", "arquivo_lido"]);

export function parseCriteriaNotice(value: unknown): CriteriaNotice | null {
  return typeof value === "string" && Object.hasOwn(CRITERIA_NOTICES, value) ? (value as CriteriaNotice) : null;
}

/** Os textos fixos da página de critérios. */
export const CRITERIA_PAGE_TEXTS = Object.freeze({
  rascunho: "Este é o rascunho que você enviou. Ele ainda não está salvo.",
  rascunhoPerdido: "Não deu para guardar o rascunho. O formulário mostra o que está salvo.",
  padroes: "Você ainda não salvou critérios. O formulário mostra os padrões.",
  indisponivel: "Não deu para carregar seus critérios agora. Tente de novo em instantes.",
  nenhumAtivo: "Nenhum critério conta na nota. Assim, toda vaga recebe a mesma nota neutra. Escolha a importância de pelo menos um critério, ou comece por um modelo.",
  modelos: "Comece por um modelo pronto e ajuste o que quiser. Nada é salvo até você clicar em Salvar critérios.",
  modeloCarregado: "Ele ainda não está salvo. O que o modelo não define, como a pretensão, a localização e as observações, ficou como você já tinha. Confira e clique em Salvar critérios.",
  arquivoTitulo: "Levar seus critérios para outro lugar",
  arquivoBaixar: "Baixar critérios (.json)",
  arquivoConteudo: "O arquivo traz os critérios salvos, com a sua pretensão e as observações. Guarde em um lugar só seu.",
  arquivoCampo: "Arquivo de critérios (.json)",
  arquivoCarregar: "Carregar de um arquivo",
  arquivoEfeito: "O arquivo enche o formulário no lugar do que está na tela. Nada é salvo até você clicar em Salvar critérios.",
  arquivoCarregado: "Estes são os critérios do arquivo. Eles ainda não estão salvos. Confira e clique em Salvar critérios.",
} as const);

/**
 * Um texto fixo por campo do contrato (ADR-028 D7). O erro de validação mostra só o nome do campo e este texto: nunca
 * o texto do Zod nem o valor recebido. `criterios` é o teto de 12.288 bytes do documento inteiro.
 */
export const CRITERIA_FIELD_ERRORS = Object.freeze({
  workModel: "Modelo de trabalho: marque pelo menos uma opção e escolha a importância.",
  seniority: "Senioridade: marque pelo menos uma opção e escolha a importância.",
  contractType: "Tipo de contrato: marque pelo menos uma opção e escolha a importância.",
  salary: "Pretensão salarial: um valor maior que zero e até 10.000.000, com no máximo duas casas decimais.",
  location: "Localização: escolha pelo menos um estado ou uma cidade (até 10 cidades, uma por linha, sem links nem os sinais de menor e maior).",
  stack: "Tecnologias: até 15 obrigatórias, 30 desejáveis e 15 eliminatórias, uma por linha, sem repetir entre as listas.",
  languages: "Idiomas: no máximo 8, cada um com o nível.",
  benefits: "Benefícios: marque pelo menos um e escolha a importância.",
  redFlagTolerance: "Sinais de alerta: escolha uma opção para cada sinal.",
  notes: "Observações: até 500 caracteres, sem links nem os sinais de menor e maior.",
  criterios: "Os critérios passaram do tamanho máximo. Encurte as listas ou as observações.",
} as const);

/** O painel da conta (ADR-040 D2): só textos fixos; os números e os critérios saem do resumo da API. */
export const OVERVIEW_TEXTS = Object.freeze({
  titulo: "Suas análises em resumo",
  periodo: "As análises guardadas nos últimos 90 dias.",
  periodoCortado: "As 1.000 análises mais recentes.",
  desligado: "O histórico está desligado, então não há o que resumir. Você pode ligá-lo em Seus dados.",
  vazio: "Nenhuma análise guardada ainda. O resumo aparece depois da primeira.",
  indisponivel: "Não deu para carregar o resumo agora. O resto da conta funciona normalmente.",
  total: "Vagas analisadas",
  altamente: "Altamente recomendadas",
  recomendadas: "Recomendadas",
  media: "Nota média",
  faltaram: "O que mais derrubou a nota",
  naoInformados: "O que as vagas menos informam",
  nenhum: "Nada se repete por enquanto.",
} as const);
