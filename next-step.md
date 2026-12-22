Siga este prompt na sessão 60. Responda em português.

**Última entrega (sessão 59, 36º ciclo):** o radar de vagas no ícone, o popup com atalho e "Copiar resumo", o histórico com filtros, resumo e planilha, e os modelos prontos de critérios. O detalhe está no `SESSION-LOG.md`.

**O que é obrigatoriamente humano (nada a preencher aqui; a equipe confere pelo `gh`):**
1. **HITL-037:** abrir o PR do `spike/s1-extraction` para o `master`, esperar os 6 checks verdes, fazer o merge e **aprovar o `deploy` logo em seguida**. Não há migration neste ciclo. Entre o merge e a aprovação, o portal novo fala com a API antiga: o resumo da conta diz "indisponível" e os filtros não funcionam.
2. **HITL-071 (8 minutos, não bloqueia nada):** a validação visual, runbook `validacao-visual-mvp` §9 e §10. Só você pode aceitar o "Permitir" do navegador no aviso de vaga.

HITLs externos congelados (056, 059 §2, 058, 054, 046 E1, modo portfólio): sem mudança, não bloqueiam nada abaixo.
Estação compartilhada: Portão Híbrido (AGENTS.md §4.5), sem Docker local por padrão; a regressão completa fica no CI.
Modo batelada autônoma prolongada: encadeie as Etapas 0 a 6 sem encerrar antecipadamente, em custo zero estrito, sem painéis externos, sem novas migrations no Supabase e sem gastar cota de LLM. Só pare antes do fim no freio de contexto (~85%), para garantir o Portão Final, a Fase 4 e a reescrita do `next-step.md`.
Push do `spike/s1-extraction` autorizado ao fim de cada etapa, depois do `git fetch`, das suítes dos pacotes mexidos verdes e do `prepush.sh` com `PORTAO: ok`.

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]): sigam o AGENTS.md. Leitura mínima na entrada: o bloco da sessão 59 no `STATE.md`, os cuidados 62 a 64 do `TRILHAS.md`, o ADR-040 e os arquivos tocados. Micro-checkpoint no `STATE.md` e commit atômico com push ao fim de cada etapa.

**ETAPA 0: sincronização e o que só o CI prova** [ORCHESTRATOR] + [QA_EVALS] + [SCRIBE]
- Procure cópias " (" e `.tmp.drive*`; rode `git fsck` e `git fetch`; confira `gh pr list --state all --limit 3`, o merge e o run do `deploy` no `master`.
- Se o PR do 36º ciclo existir, confira com o `ci_counts.py`: `test` 10.170 (contratos 930, sonda 30, ci-policy 563, API 4.962, evals 111, extensão 2.689, portal 885), `db` 271, `e2e-csp` 97.
- Três coisas nunca rodaram no runner: o tempo do `e2e-csp` com os 6 arquivos (se passar de 6 minutos, mantenha a CSP, a ociosidade, o popup, a captura e o radar), o popup no `xvfb` e o teste do escape da busca contra o PostgREST real. Se algo caiu, corrija primeiro (AGENTS §1.5).
- Se o PR não existir, registre e siga: as etapas abaixo não dependem dele.

**ETAPA 1: a busca que ignora acentos (sem migration)** [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- Hoje "analise" não acha "Análise" (ADR-040 D1). Avalie o operador `imatch` do PostgREST com uma classe por letra (`[aáàâã]`), gerada só a partir de uma lista fechada, com todo metacaractere de regex escapado. Meça o risco de regex cara: a entrada tem no máximo 60 caracteres e nenhum quantificador vem do usuário.
- Se a classe não for segura ou não passar no teste, mantenha o `ilike` e registre a recusa no ADR-040. TDD, mutação dirigida no escape e um caso no `test:db`. Commit + push.

**ETAPA 2: comparar duas vagas do histórico** [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- Em `/conta/analises`, escolher duas análises e abrir `/conta/analises/comparar`: nota, veredito e cada critério lado a lado, com a diferença em destaque. Formulário `GET` nativo com os dois códigos validados por Zod, zero JS de cliente e zero migration.
- A leitura usa o JWT da pessoa e a RLS. Um código de outra conta, apagado ou inventado dá a mesma resposta de "não encontrada". Legível em 360 px. Integração, E2E e o caso de isolamento entre contas. Commit + push.

**ETAPA 3: levar os critérios de um lugar para outro** [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- "Baixar critérios (.json)" em `/conta/criterios`, com as barreiras da exportação, e "Carregar de um arquivo", que enche o formulário como **rascunho**, como os modelos prontos (ADR-028 §4.7). Nada grava sem o "Salvar critérios".
- O arquivo é entrada hostil: teto de bytes antes de ler, `multipart` com um campo só, JSON estrito pelo `UserCriteriaSchema`, e o rascunho selado de uso único que já existe. A pretensão nunca vai a URL, aviso ou log. Mutação dirigida na leitura do arquivo. Commit + push.

**ETAPA 4: acessibilidade do portal inteiro** [DEV] + [QA_EVALS]
- Um E2E que percorre todas as páginas (início, privacidade, conta, critérios, histórico, exclusão) em 360 px e com o texto em 200%: nenhuma rolagem horizontal, um `h1` por página, todo campo com rótulo, foco visível e contraste AA calculado dos tokens do `globals.css`. Corrija o que aparecer, sem dependência nova. Commit + push.

**ETAPA 5: o `next` depois da quarentena (só a partir de 2026-12-29)** [APPSEC] + [DEV]
- `next` 16.5.2 ou a correção mais nova com mais de 14 dias: leia as notas e os avisos, confira os cabeçalhos, a CSP com *nonce* e a exportação em *streaming*, e rode a suíte completa do portal. Commit + push.

**ETAPA 6 (só com contexto < 68% e RAM livre >= 4 GB): pacotes de dev do F1-OPS-02** [APPSEC] + [DEV]
- `vitest` 5.1.2, `turbo` 2.11.14, `wxt` 0.21.5, `playwright-core` 1.65.2 e `tailwindcss` 4.3.5 (idade > 14 dias, notas lidas, 1 commit por pacote). Adiada nas sessões 57, 58 e 59 por falta de RAM na estação.

**Restrições invioláveis**
- Custo zero estrito, zero cota de LLM e nenhum painel real; a equipe nunca aplica migration no Supabase real.
- Nenhuma URL real, ID, e-mail ou segredo em arquivo rastreado; literal com arroba em teste nasce em tempo de execução.
- Push só com as suítes verdes (o `ship.sh` recebe os logs) e o `prepush.sh` com `PORTAO: ok`; nunca no `master`, nunca com `--force`.
- Mutação dirigida só em código crítico novo; nenhuma edição entre `tree_check save` e `tree_check check`.
- Mudou extrator, aviso, protocolo ou manifesto: rode o E2E da extensão na mesma etapa. O E2E nunca escreve na área de transferência de verdade.
- Texto com barra invertida vai pela ferramenta de edição, nunca por heredoc do Bash.

**PORTÃO FINAL E FASE 4** [SCRIBE]
- Portão Híbrido nos pacotes alterados, `pnpm lint:deps` e `prepush.sh`.
- Atualize `STATE.md`, `SESSION-LOG.md` (só acréscimo), `HITL-QUEUE.md`, `BACKLOG.md` e `TRILHAS.md`.
- Atualize o espelho `docs/` (`publish_docs.py ../base .`, `gitleaks dir docs`, `scan_public.py`), o `README.md` e o mapa (`check_map.py`).
- Reescreva este `next-step.md` no padrão autônomo: no topo, só o que é obrigatoriamente humano; nenhum campo a preencher; a batelada completa pronta para colar.
