Siga este prompt na sessão 61. Responda em português.

**Última entrega (sessão 60, 37º ciclo):** a busca do histórico sem acento, a comparação de duas vagas, os critérios em arquivo e a acessibilidade de todas as páginas do portal. O detalhe está no `SESSION-LOG.md`.

**Só o humano faz (antes de colar):**
1. HITL-037 (37º ciclo): abrir o PR do `spike/s1-extraction` para o `master`, esperar os 6 checks, fazer o merge e aprovar o `deploy` logo em seguida. Não há migration.
2. HITL-072 (validação visual §11, 5 minutos, sem gastar cota): depois do `deploy`. Pode ficar para depois; não bloqueia nada.

HITLs externos congelados (056, 059 §2, 058, 054, 046 E1, modo portfólio): sem mudança, não bloqueiam nada abaixo.
Estação compartilhada: Portão Híbrido (AGENTS.md §4.5), sem Docker local por padrão; a regressão completa fica no CI.
Modo batelada autônoma prolongada: encadeie as Etapas 0 a 6 sem encerrar antecipadamente, em custo zero estrito, sem painéis externos, sem novas migrations no Supabase e sem gastar cota de LLM. Só pare antes do fim no freio de contexto (~75%), para garantir o Portão Final, a Fase 4 e a reescrita do `next-step.md`.
Push do `spike/s1-extraction` autorizado ao fim de cada etapa, depois do `git fetch`, das suítes dos pacotes mexidos verdes e do `prepush.sh` com `PORTAO: ok`.

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]): sigam o AGENTS.md. Leitura mínima na entrada: o bloco da sessão 60 no `STATE.md`, os cuidados 64 e 65 do `TRILHAS.md`, o ADR-040 e os arquivos tocados. Micro-checkpoint no `STATE.md` e commit atômico com push ao fim de cada etapa.

**ETAPA 0: sincronização e o que só o CI prova** [ORCHESTRATOR] + [QA_EVALS] + [SCRIBE]
- Procure cópias " (" e `.tmp.drive*`; rode `git fsck` e `git fetch`; confira `gh pr list --state all --limit 3`, o merge e o run do `deploy` no `master`. Sem PR ou sem merge, registre e siga: nada abaixo depende disso.
- Confira as contagens do CI contra o declarado: `test` 10.255, `db` 272, `e2e-csp` 97. No job `db`, confirme pelo nome que rodaram a busca com acento e metacaracteres e o isolamento da comparação entre contas. Se algum caiu, corrija antes da Etapa 1.
- Registre as respostas dos HITL-037 e HITL-072 que vierem no prompt.

**ETAPA 1: "você já analisou esta vaga"** [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- No painel e no popup, antes de analisar, avisar quando a mesma vaga já está no histórico: a data, a nota e o veredito, com "Analisar de novo". Evita gastar cota à toa.
- Só com o histórico e o segundo aceite (ADR-037) ligados. A busca é pela URL canônica guardada (`job_url`), numa rota própria na lista `EXTENSION_ROUTES`, com o JWT da pessoa, a RLS e o filtro pelo dono. Zero migration: meça o custo sem índice novo e registre no ADR.
- A URL vai no corpo do pedido, nunca na query. Sem aceite, nenhum pedido sai do navegador. A falha é silenciosa e nunca atrasa nem bloqueia a análise. ADR próprio ou emenda ao ADR-037, com o threat-model (T73). E2E da extensão na mesma etapa. Commit + push.

**ETAPA 2: ordenar e recortar o histórico** [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- Em `/conta/analises`: período (7, 30 ou 90 dias), nota mínima e a ordem (mais nova ou maior nota), somados aos filtros que já existem. Formulário `GET` nativo, listas fechadas no contrato, zero JS de cliente e zero migration.
- O cursor de chave composta precisa valer para a ordem por nota, sem pular nem repetir linha no empate; um cursor de outra ordem é recusado. Propriedades com empates, integração, E2E e um caso no `test:db`. Commit + push.

**ETAPA 3: acessibilidade da extensão e títulos do portal** [DEV] + [QA_EVALS]
- Leve a medida do `accessibility.e2e.test.ts` para o painel lateral e o popup: 360 px, texto em 200%, rótulo, foco e contraste AA, nos estados sem conta, pronto, analisando, resultado e erro. Comece pela borda clara do `.input`.
- Cada página do portal com o próprio título de aba (WCAG 2.4.2), sem nenhum dado da pessoa no título. Sem dependência nova. Commit + push.

**ETAPA 4: os E2E do portal no CI** [ARCHITECT] + [QA_EVALS]
- Os 63 casos de navegador do portal só rodam na estação. Avalie levá-los ao job `e2e-csp`, ao lado dos da extensão, sem check obrigatório novo e sem passar de 10 minutos. O `ci-policy` precisa aceitar o workflow. Se o tempo não couber, leve só os de acessibilidade e de critérios e registre a escolha. Commit + push.

**ETAPA 5: o `next` depois da quarentena (só a partir de 2026-12-29)** [APPSEC] + [DEV]
- Confira a data; antes disso, pule e registre. Quando elegível: `next` 16.5.2 ou a correção mais nova com mais de 14 dias; ler notas e avisos, conferir cabeçalhos, CSP com *nonce*, exportação em *streaming* e o envio do arquivo de critérios, e rodar a suíte completa do portal. Commit + push.

**ETAPA 6 (só com contexto < 68% e RAM livre >= 4 GB): pacotes de dev do F1-OPS-02** [APPSEC] + [DEV]
- `vitest` 5.1.2, `turbo` 2.11.14, `wxt` 0.21.5, `playwright-core` 1.65.2 e `tailwindcss` 4.3.5 (idade > 14 dias, notas lidas, 1 commit por pacote). Adiada nas sessões 57 a 60 por falta de RAM na estação.

**Restrições invioláveis**
- Custo zero estrito, zero cota de LLM e nenhum painel real; a equipe nunca aplica migration no Supabase real.
- Nenhuma URL real, ID, e-mail ou segredo em arquivo rastreado; literal com arroba em teste nasce em tempo de execução.
- Push só com as suítes verdes (o `ship.sh` recebe os logs) e o `prepush.sh` com `PORTAO: ok`; nunca no `master`, nunca com `--force`.
- Mutação dirigida só em código crítico novo; nenhuma edição entre `tree_check save` e `tree_check check`. "0 mortos e 0 sobreviventes" é mutação que não rodou.
- A suíte da API roda sem companhia pesada (o SR-09 mede relógio).
- Mudou extrator, aviso, protocolo ou manifesto: rode o E2E da extensão na mesma etapa. O E2E nunca escreve na área de transferência de verdade.
- Texto com barra invertida vai pela ferramenta de edição, nunca por heredoc do Bash.

**PORTÃO FINAL E FASE 4** [SCRIBE]
- Portão Híbrido nos pacotes alterados, `pnpm lint:deps` e `prepush.sh`.
- Atualize `STATE.md`, `SESSION-LOG.md` (só acréscimo), `HITL-QUEUE.md`, `BACKLOG.md` e `TRILHAS.md`.
- Atualize o espelho `docs/` (`publish_docs.py ../base .`, `gitleaks dir docs`, `scan_public.py`), o `README.md` e o mapa (`check_map.py`).
- Reescreva este `next-step.md` no padrão autônomo: no topo, só o que é obrigatoriamente humano; nenhum campo a preencher; a batelada completa pronta para colar.
