# Próximo passo: fechar o 32º ciclo pelo CI, terminar o F1-OPS-02 (fastify, jose e o next 16.5) e levar a prova da ociosidade ao CI; o HITL-067 se você responder

> **Última entrega, sessão 55 (2026-12-21):** o painel que caía aos 30 s parado, provado no Edge e corrigido (o SW vivo enquanto houver painel e a religação limitada, `b19b452`); a UX do portal do HITL-066 (`4bd0db8`); a QA-03 do `session.test.ts` pela causa medida (`cd84f48`); o F1-OPS-02 em parte (`4d6b78d`); o HITL-067 no papel. O detalhe está no `SESSION-LOG.md`.

## Pendências do humano

- **HITL-037, 32º ciclo:** abra o PR do `spike/s1-extraction` (runbook `publicar-branch-pr.md`). Confira os **6** checks: o `test` com **9.667** (contratos 820, sonda 30, ci-policy 563, API 4.864, evals 111, extensão **2.475**, portal **804**), o `db` com **252**, o `e2e-csp` com 10 passed e o `image` com o *lockfile* novo. No run do `master`, o `deploy` fica em *Waiting*. Aprovado, é o 1º com o login explícito e leva a API com o `type-provider-zod` 1.0.4. Rejeitado, nada muda.
- **HITL-066, 2ª rodada (depois do merge e do Vercel):** o painel ocioso, os rótulos dos critérios e o "Alterar avaliação". Runbook `validacao-visual-mvp.md` §7.
- **HITL-067 (decisão, sem pressa):** o detalhe da nota e o cargo, a empresa e o link no histórico. Runbook: o próprio item na `HITL-QUEUE.md`. A equipe recomenda `detalhe A` e `identificacao A-sessao` (ou `nada`).
- **HITL-056 (opcional, sim/não):** o vínculo antigo do WIF removido. Runbook `secret-manager-wif.md` (§B3 e a nota do §B6).
- **HITL-059:** o §2 dos alertas, destravado desde o deploy de 2026-12-16. Runbook `alertas-observabilidade.md` §2.
- **HITL-046 (E1):** os demais itens do bloco E. Runbook `spike-s3.md`.
- **HITL-054:** o rascunho da Chrome Web Store (a taxa), quando você sair do modo portfólio. Runbook `loja-extensao.md` §1.
- **HITL-058:** as variáveis do contato no portal e o D-B0a-1 depois da revisão jurídica. Runbook `privacidade-provedores.md` §3 e §4.
- **Lembrete 2027-03 (HITL-065 B):** as três taxas de câmbio (números, data e fonte). Runbook `cambio-ao-vivo.md` §6.

Responda só com sim/não, conforme/diverge, números, letras e códigos de achado.

## Próximo prompt

```text
HITL-037 (32º ciclo): <PR aberto e mergeado com os 6 checks verdes | aberto, com falha em: <job> | ainda não aberto>; deploy do master <aprovado | rejeitado | sem merge>.
HITL-066 2ª rodada: painel2 <conforme | diverge: item>, portal2 <conforme | diverge: item | ainda não>.
HITL-067: detalhe <A | B | depois>, identificacao <A-sessao | A-persistente | B | nada | depois>.
HITL-056 vínculo antigo removido: <sim | não | depois>.
HITL-059: linha_alerta <sem_deploy | ok>, metricas <n>, politicas <n>.
HITL-058: contato_configurado <sim | não>.
HITL-054: <pendente | rascunho do Chrome criado>.
Modo portfólio: mantido.
Estação: compartilhada (padrão: Portão Híbrido, AGENTS.md §4.5).
Modo batelada prolongada (Nível Verde/Amarelo): autorizado encadear as Etapas 1 a 4 abaixo em custo zero estrito, sem tocar painéis externos e sem gastar cota de LLM, respeitando o freio de contexto (~75%) para garantir o Portão Final e a Fase 4 completos.
Push do spike/s1-extraction: autorizado no fim de cada etapa (depois de git fetch e do prepush.sh com "PORTAO: ok").

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]), sigam o AGENTS.md (Lean DevSecOps, Portão Híbrido §4.5) com checkpoint no STATE.md e commit atômico + push por etapa. O último bloco do STATE.md (sessão 55) e o cuidado 60 do TRILHAS.md são leitura obrigatória antes da Etapa 1.

ETAPA 0 (curta): sincronização [ORCHESTRATOR] + [SCRIBE]
- Busca de " (" e `.tmp.drive*`, `git fsck`, `git fetch`, `gh pr list --state all --limit 3` e o PR do 32º ciclo, se existir. Pelos logs, com o `ci_counts.py`: o `test` com 9.667 (extensão 2.475, portal 804, ci-policy 563), o `db` com 252, o `e2e-csp` com 10 e o `image` verde com o *lockfile* novo. Se o `deploy` do master rodou: o nome e a conclusão de cada passo, e o número de tentativas (o 1º com o login explícito do ADR-033 §11).
- Registrar no cofre, antes do código, as respostas acima e qualquer divergência entre o prompt e o GitHub (nunca fechar um HITL pela declaração).

ETAPA 1: qualquer queda do CI do 32º ciclo [DEV] + [QA_EVALS]
- Se um job caiu num pacote que a estação rodou, é a 1ª tarefa (o AGENTS.md §1.5). O candidato mais provável é o `image`: é a 1ª imagem com o `@fastify/type-provider-zod` 1.0.4, que trocou o `main` de "./dist/cjs/index.cjs" para "dist/cjs/index.cjs" e passou a empacotar pelo `.npmignore`. Conferir no log do `image` a varredura da imagem e o `check-image.ts`; se algum arquivo novo do pacote entrou na imagem, tratar pelo `ci-policy`, nunca por exceção solta.
- Se tudo passou, a etapa só registra os números e segue.

ETAPA 2: o resto do F1-OPS-02 dentro da quarentena [APPSEC] + [DEV] + [QA_EVALS]
- A regra é a do ADR-001 §10.2 (emendas das sessões 53 e 55): a data de publicação pelo `npm view <pacote> time` (mais de 14 dias), as notas de versão lidas (T40, por um agente de busca web, para receber só a conclusão) e o `npm view` de dependências, peers, scripts de instalação e proveniência de cada versão (o `trustPolicy: no-downgrade` barra a perda de proveniência).
- (a) O `fastify` 5.12.7 → 5.12.9 (publicado em 2026-12-11, elegível depois de 2026-12-25; se ainda não for, conferir a 5.12.8, de 2026-11-02) e o `jose` 6.2.12 → 6.3.1 (de 2026-12-08, elegível depois de 2026-12-22). O `jose` está na API e no portal (o verificador de JWT): ler o changelog da 6.3.x com atenção ao `jwtVerify`, ao JWKS remoto e aos algoritmos aceitos, porque é a borda de autenticação (SR do ADR-013). Rodar a API e o portal inteiros, e a Mutação Direcionada só se o código mudar.
- (b) O `next` 16.4.5 → 16.5.1, só se a etapa (a) couber com folga. O comentário do catálogo explica por que o 16.4.6 ficou de fora (os Route Handlers passaram a comprimir a resposta sozinhos): ler as notas de 16.4.6 a 16.5.1 contra o `proxy.ts`, o `next.config.ts` (os cabeçalhos de segurança, a CSP com nonce), os Route Handlers do login e da conta, o `eslint-config-next` (que tem de acompanhar) e as asserções de cabeçalho da integração. Nunca `next upgrade`. Se houver qualquer mudança de comportamento de segurança, recusar por escrito e manter o 16.4.5.
- Registro no ADR-001 §10.2; o `pnpm audit --prod` antes e depois; o portão: lint dos pacotes, build/typecheck/test da API e do portal, o E2E do portal (1 rodada) e a integração.

ETAPA 3: levar a prova da ociosidade do painel ao CI [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- Hoje o `idle.e2e.test.ts` (o driver por pipe, sem depurador no SW) só roda na estação; o job `e2e-csp` roda só o `csp.e2e.test.ts`. Desenho a decidir pelo [ARCHITECT], com uma emenda curta no ADR-019 antes do código: incluir o caso dos 45 s (e o do SW encerrado pelo navegador) no job `e2e-csp`, que já tem o Edge da imagem do runner, ou um job novo. O job novo exige mudar o ruleset (Nível Vermelho, HITL); por isso a inclusão no `e2e-csp` é o caminho preferido, se a política do `ci-policy` (o `workflow-policy.ts` e o `repo-workflows.test.ts`) aceitar o comando novo sem afrouxar nada.
- Cuidado: o `--remote-debugging-pipe` no runner Linux usa os descritores 3 e 4 do mesmo jeito; conferir que o `pipe-browser.ts` acha o Edge pelo caminho padrão do Linux (`/usr/bin/microsoft-edge`, o `DEFAULT_BROWSERS` do `browser.ts`; o job não define o `TRAMPO_E2E_BROWSER`), que o comando do passo (hoje `xvfb-run … test:e2e test/e2e/csp.e2e.test.ts`) ganha o arquivo novo sem perder o `check-browser.ts` antes, e que o perfil descartável fica no diretório temporário do runner. O job ganha cerca de 1 minuto.
- TDD na política do CI (os testes vermelhos do `ci-policy` primeiro), Mutação Direcionada da política (a regra nova), e a prova real só no PR (`gh pr checks --watch`), registrada no HITL-037 com o número esperado do `e2e-csp`.

ETAPA 4 (só se o contexto estiver < 75% e o HITL-067 tiver resposta): a opção escolhida do HITL-067 [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- Com `identificacao A-sessao`: uma lista "análises desta sessão" no painel, no `storage.session` do SW (nunca `storage.local`, a T22), com o cargo e a empresa lidos pelo extrator e a nota; o painel recebe pelo protocolo `trampo/sidepanel/v1` uma mensagem nova com Zod estrito (muda o protocolo: emenda no ADR-024/ADR-025 antes do código, com as condições do [APPSEC] sobre o teto da lista, o texto livre que vem da página (é dado de página, nunca comando, e passa pelo mesmo saneamento do extrator), a limpeza no fechamento da aba e no "Sair" e a prova B5 de que nada disso sai na rede). TDD, E2E do painel e Mutação Direcionada.
- Com `detalhe A`: só a frase no histórico do portal dizendo que o detalhe fica no painel (catálogo `HISTORY_PAGE_TEXTS`, teste da integração).
- Com B em qualquer um dos dois: NÃO implementar nesta sessão; escrever o ADR (ou a emenda ao ADR-031/ADR-034) com a *migration*, a `/privacidade`, o `listing.json`, a exportação e a ameaça nova, e devolver ao humano como HITL.
- Sem resposta: pular a etapa.

Restrições:
- custo zero estrito; zero cota de LLM; zero acesso a painéis reais;
- zero URLs, IDs, e-mails ou segredos em arquivos rastreados;
- push sempre depois do prepush.sh com PORTAO: ok;
- nunca editar um arquivo do repositório entre o `tree_check save` e o `tree_check check` de uma rodada de mutação;
- um mutante só conta como morto depois do controle do comando na árvore original e do log de um mutante nomeando o teste que caiu (o cuidado 60);
- texto com barra invertida vai pela ferramenta de edição, nunca por heredoc do Bash.

PORTÃO FINAL E FASE 4 [SCRIBE]
- Portão Híbrido nos pacotes alterados + pnpm lint:deps + prepush.sh (PORTAO: ok).
- Atualizar STATE.md, SESSION-LOG.md (só acréscimo, no fim), HITL-QUEUE.md (037 no ciclo seguinte; 066 e 067 com as respostas), BACKLOG.md (F1-OPS-02, F1-UX-02) e TRILHAS.md.
- O espelho `docs/` (`publish_docs.py ../base .`, depois o gitleaks `dir docs` e o `scan_public.py`), o README (os números e o status) e o mapa (`check_map.py`) se algum arquivo de src/ nascer.
- Reescrever o next-step.md no mesmo padrão: detalhado, com as funcionalidades complexas, para um modelo mais forte.
```
