**Última entrega (sessão 58, 2026-12-22):** o ADR-037 completo no código, o popup compacto e o ADR-039 proposto. Detalhe no `SESSION-LOG.md`.

**Antes de colar (só o que é seu):**

1. **Mergeie o PR #52** com os 6 checks verdes. O `deploy` fica em espera.
2. **Aplique a migration `20261221150000`** no Supabase real, pelo runbook `../base/03-infra-runbook/identificacao-historico.md` (HITL-069, 10 minutos).
3. **Só então aprove o `deploy`** da API.

**Opcional:** para liberar a detecção automática de vagas, acrescente ao fim do prompt a linha `HITL-070: sim, A, A, A` (as recomendadas: só o aviso no ícone; as três plataformas; teto 5). Sem essa linha, a equipe pula a Etapa 2.

**Quando quiser, depois do deploy:** a validação visual do popup e do histórico (HITL-071, 5 minutos, `../base/03-infra-runbook/validacao-visual-mvp.md` §9).

---

Siga este prompt na sessão 59. Responda em português.

HITL-037 (34º e 35º ciclos, PR #52) e HITL-069: confira merge, checks e `deploy` pelo `gh` na Etapa 0, sem pedir preenchimento.
HITLs externos congelados (056, 059 §2, 058, 054, 046 E1, modo portfólio): sem mudança, não bloqueiam nada abaixo.
Estação compartilhada: Portão Híbrido (AGENTS.md §4.5), sem Docker local por padrão; a regressão completa fica no CI.
Modo batelada autônoma: encadeie as Etapas 0 a 5 sem encerrar antes, em custo zero, sem painéis externos e sem cota de LLM. Pare só no freio de contexto (cerca de 75%), para garantir o Portão Final, a Fase 4 e a reescrita deste arquivo.
Push do `spike/s1-extraction` autorizado ao fim de cada etapa, depois de `git fetch` e do `prepush.sh` com `PORTAO: ok`.

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]): siga o AGENTS.md. Leitura mínima na entrada: o bloco da sessão 58 no `STATE.md`, os cuidados 60 a 63 do `TRILHAS.md` e os arquivos tocados. Micro-checkpoint no `STATE.md` e commit atômico com push ao fim de cada etapa.

**ETAPA 0: sincronização e estado real** [ORCHESTRATOR] + [SCRIBE]
- Procure cópias " (" e `.tmp.drive*`; rode `git fsck` e `git fetch`; veja `gh pr list --state all --limit 3`.
- Valide o PR #52 pelos logs (`ci_counts.py`). No `ef21ae3` eram: `test` 9.972, `db` 270, `e2e-csp` 13, `image`, `quality` e `secrets` verdes.
- Se o PR #52 ainda estiver aberto, siga no mesmo branch: os commits novos entram nele. Não abra nem mergeie PR.
- Se o `deploy` saiu e o humano não declarou a migration aplicada, registre o risco no HITL-069 e avise no início da resposta final. Não toque no Supabase real.
- Se algum job caiu, a correção é a prioridade absoluta (AGENTS §1.5).

**ETAPA 1: o E2E da extensão no CI** [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- Motivo: na sessão 58, dois defeitos ficaram escondidos porque o CI só roda a CSP e a ociosidade.
- Acrescente ao job `e2e-csp` o `popup.e2e.test.ts`, o `capture.e2e.test.ts` e o `panel.e2e.test.ts`, sem check novo, sem permissão nova no workflow e sem download. Emende o ADR-019.
- Atualize a política do `@trampo/ci-policy` e os testes dela, se o comando do job estiver preso.
- Meça o tempo no runner. Acima de 6 minutos no job, deixe só o popup e a captura. Se o popup não abrir no `xvfb`, registre a causa medida e deixe-o na estação.

**ETAPA 2: o radar de vagas do ADR-039** (só com a linha `HITL-070: sim` no prompt) [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- A resposta autoriza `optional_host_permissions` no manifesto só para as plataformas escolhidas. O `host_permissions` continua ausente.
- Primeiro a sondagem da §6 do ADR, no Edge: a URL no `tabs.onUpdated` só com a permissão opcional, o aviso do navegador e o `activeTab` pelo popup. Se um dos três falhar, pare a etapa e emende o ADR.
- Depois, em commits separados: (a) o detector puro (espera de 3,5 s, uma vez por vaga, badge), com TDD e Mutação Direcionada; (b) o botão por plataforma no painel, o `permissions.request` no clique, o `remove` e o `onRemoved`; (c) a `/privacidade`, o `listing.json` novo com a conferência no `build:loja`, e o threat model.
- As 7 condições do `[APPSEC]` na §4 são critério de aceite. O alcance B (análise automática) fica para outra sessão, mesmo se escolhido, porque exige mudança na API.

**ETAPA 3: a exportação grande no portal** [ARCHITECT] + [DEV] + [QA_EVALS]
- O QA-05 do `BACKLOG.md`: o portal aceita até 24 MiB da API, e o limite de resposta da Vercel não foi medido. Confira o limite na documentação oficial, por busca.
- Se for menor, transmita em partes, sem montar tudo na memória, mantendo o teto e a falha fechada. TDD, integração e o E2E da conta.

**ETAPA 4: polimento do popup e do histórico** [DEV] + [QA_EVALS]
- Popup: foco inicial na ação principal, leitura correta por leitor de tela quando o resultado chega, contraste AA e nenhum corte com zoom de 200%.
- Histórico no celular: cargo, empresa, link e detalhe da nota legíveis em 360 px, sem rolagem horizontal.
- Sem dependência nova e sem JavaScript de cliente no portal. Prove no E2E.

**ETAPA 5: dependências** [APPSEC] + [DEV]
- Produção: `next` 16.5.2 ou mais nova, só a partir de 2026-12-29. Leia as notas e a triagem das sessões 56 e 58 no ADR-001 §10.2, confira o `proxy.ts` e rode a integração e o E2E do portal.
- Desenvolvimento, só com pelo menos 4 GB de RAM livres: `vitest` 5.1.2, `turbo` 2.11.14, `wxt` 0.21.5, `playwright-core` 1.65.2 e `tailwindcss` 4.3.5, com mais de 14 dias e notas lidas, um commit por pacote. O portão completo é do CI.

**Restrições invioláveis**
- Custo zero, zero cota de LLM e nenhum painel real; a equipe nunca aplica migration no Supabase real.
- Nenhuma URL real, ID, e-mail ou segredo em arquivo rastreado; literal com arroba em teste nasce em tempo de execução.
- Push só depois do `prepush.sh` com `PORTAO: ok`; nunca no `master`, nunca com `--force`.
- Mutação dirigida só em código crítico novo; nenhuma edição entre o `tree_check save` e o `tree_check check`.
- Mudou extrator, aviso, protocolo ou manifesto: rode o E2E da extensão na mesma etapa.
- Texto com barra invertida vai pela ferramenta de edição, nunca por heredoc do Bash.

**PORTÃO FINAL E FASE 4** [SCRIBE]
- Portão Híbrido nos pacotes alterados, `pnpm lint:deps` e `prepush.sh`.
- Atualize `STATE.md`, `SESSION-LOG.md` (só acréscimo), `HITL-QUEUE.md`, `BACKLOG.md` e `TRILHAS.md`.
- Atualize o espelho `docs/` (`publish_docs.py ../base .`, `gitleaks dir docs`, `scan_public.py`), o `README.md` e o mapa (`check_map.py`).
- Reescreva este `next-step.md` no mesmo padrão: no topo, só o que é obrigatoriamente humano; nenhum campo a preencher; a batelada completa pronta para colar.
