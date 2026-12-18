# Próximo passo: retomar a batelada da sessão 54 na Etapa 2 (o painel que cai ao trocar de vaga), depois os ajustes de UX do HITL-066, a Etapa 4 se couber e a Fase 4 completa

> **Última entrega, sessão 54 (2026-12-18, interrompida pelo humano no diagnóstico da Etapa 2):** o 31º ciclo fechado (PR #49 em `651d6e4`, os 6 checks verdes); o 1º deploy pelo CI conferido no GitHub (verde na 3ª tentativa, depois de refeito o vínculo do WIF; o HITL-056 fechado pela evidência); o hotfix do login do Docker no `deploy` (`a9ab0f2`, ADR-033 §11, 25 de 25 mutantes mortos); a Etapa 2 parou no diagnóstico, sem nenhum código

## Pendências do humano

- **HITL-037, 32º ciclo (opcional antes da próxima sessão):** o `spike/s1-extraction` já tem o `a9ab0f2` e o commit deste `next-step.md`. Se abrir o PR, confira os **6** checks: o `test` com **9.645** (ci-policy **563**, o resto igual), o `db` com **252** e o `e2e-csp` com 10 passed. No run do `master`, o `deploy` fica em *Waiting*. Se você aprovar, sai o 1º deploy com o login explícito (um erro de IAM passa a falhar no passo do `auth`, com a causa); rejeitar também é seguro. Runbook `publicar-branch-pr.md`.
- **HITL-056 (opcional, sim/não):** o vínculo antigo do WIF (o `sub` na forma mutável) removido. Ele não faz mais nada, então não tem pressa. Runbook `secret-manager-wif.md` (§B3 e a nota do §B6).
- **HITL-059 (destravado):** já existe um deploy da API com a B4 desde 2026-12-16 (a 3ª tentativa do `deploy`), então o §2 pode ser feito agora. Runbook `alertas-observabilidade.md` §2.
- **HITL-066 (2ª rodada):** depois do merge do PR que trouxer as Etapas 2 e 3, confira só os itens mudados. Runbook `validacao-visual-mvp.md`.
- **HITL-046 (E1):** os demais itens do bloco E. Runbook `spike-s3.md`.
- **HITL-054:** o rascunho da Chrome Web Store (a taxa), quando você sair do modo portfólio. Runbook `loja-extensao.md` §1.
- **HITL-058:** as variáveis do contato no portal e o D-B0a-1 depois da revisão jurídica. Runbook `privacidade-provedores.md` §3 e §4.
- **Lembrete 2027-03 (HITL-065 B):** as três taxas de câmbio (números, data e fonte). Runbook `cambio-ao-vivo.md` §6.

Responda só com sim/não, conforme/diverge, números, letras e códigos de achado.

## Próximo prompt

```text
HITL-037 (32º ciclo): <PR aberto e mergeado com os 6 checks verdes | ainda não aberto>; deploy do master <aprovado | rejeitado | sem merge>.
HITL-056 vínculo antigo removido: <sim | não | depois>.
HITL-059: linha_alerta <sem_deploy | ok>, metricas <n>, politicas <n>.
HITL-058: contato_configurado <sim | não>.
HITL-054: <pendente | rascunho do Chrome criado>.
Modo portfólio: mantido.
Estação: compartilhada (padrão: Portão Híbrido, AGENTS.md §4.5).
Modo batelada prolongada (Nível Verde/Amarelo): autorizado encadear as Etapas 2 a 4 abaixo em custo zero estrito, sem tocar painéis externos e sem gastar cota de LLM, respeitando o freio de contexto (~75%) para garantir Portão Final e Fase 4 completos.
Push do spike/s1-extraction: autorizado no fim de cada etapa (depois de git fetch e prepush.sh com "PORTAO: ok").

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]), sigam o AGENTS.md (Lean DevSecOps, Portão Híbrido §4.5) com checkpoint no STATE.md e commit atômico + push por etapa. Esta sessão RETOMA a batelada da sessão 54, interrompida pelo humano no diagnóstico da Etapa 2 (as Etapas 0 e 1 estão feitas e publicadas; o detalhe está no último bloco do STATE.md e na entrada da sessão 54 do SESSION-LOG.md):

ETAPA 0 (curta): sincronização [ORCHESTRATOR] + [SCRIBE]
- Busca de " (" e `.tmp.drive*`, `git fsck`, `git fetch`, `gh pr list --state all --limit 3` e o PR do 32º ciclo, se existir (pelos logs, com o `ci_counts.py`: o `test` com 9.645, ci-policy 563; o `db` com 252; o `e2e-csp` com 10). Se o `deploy` do master rodou, ler só o nome e a conclusão de cada passo: é o 1º com o login explícito do ADR-033 §11.
- Ler o último bloco do STATE.md (sessão 54) e os itens F1-EXT-11 e F1-UX-02 do BACKLOG.md. Registrar as respostas acima no cofre antes do código.

ETAPA 2 (retomada): o painel que cai ao trocar de vaga [DEV] + [QA_EVALS] + [APPSEC]
- O diagnóstico parcial (BACKLOG F1-EXT-11): o painel não faz rede nem loga (CSP connect-src 'none'; todo o trabalho fica no Service Worker), então o Console e a Network do painel ficam vazios em qualquer queda. O `analysis.cancel()` da captura nova não manda nada ao painel, e nada mantém o Service Worker vivo nem religa a porta. Hipótese principal: o MV3 encerra o SW ocioso (~30 s sem eventos; desde o Chrome 114 a porta parada não reinicia o relógio) e a porta cai. O redutor vai para `desconectado`/`porta_fechada` e o relatório some (a área da análise exige a conexão pronta). O clique na vaga seguinte acorda o SW e captura, mas o painel não se religa.
- 1º PROVAR no Edge (E2E de 1 rodada, em primeiro plano, com a pilha do Supabase parada): o painel aberto com uma captura pronta, mais de 35 s ocioso, e o `data-connection` do painel. ANTES, conferir em `test/e2e/browser.ts`, `test/e2e/cdp-tap.ts` e `test/e2e/support/` se o harness se anexa ao alvo do SW por CDP: isso o manteria vivo e mascararia a queda. Nesse caso, desanexar no teste ou observar o SW sem se anexar. Se a hipótese cair, voltar ao diagnóstico antes de qualquer código (o 2º clique com o painel aberto, a navegação SPA, o `sidePanel.open` com o painel já aberto).
- Desenho a decidir pelo [ARCHITECT] e auditar pelo [APPSEC], com uma emenda curta no ADR-024 ou no ADR-025 antes do código (Nível Verde se não houver contrato público nem residual novo):
  (a) O SW se mantém vivo só enquanto houver porta de painel CONFIÁVEL (depois do `hello`), por uma chamada leve de API da extensão (ex.: `browser.runtime.getPlatformInfo()`) a cada ~20 s, parada quando a última porta cai. O protocolo `trampo/sidepanel/v1` não muda, nenhum dado sai, nenhum log de conteúdo, nenhuma permissão nova (nada de `alarms`).
  (b) A recuperação no painel para a queda que ainda acontecer (o SW reiniciado pelo navegador, a atualização da extensão): religação automática e limitada no `porta_fechada` (teto de tentativas, intervalo crescente, zerado depois de um handshake completo; nunca no `resposta_invalida`), preservando o "sem laço" da condição 3 do 05b-3.
  (c) Decidir o que acontece com o relatório na tela durante a queda: hoje ele some, porque a área exige a conexão pronta. Mantê-lo visível como "desatualizado", sem reenviar nada, é uma opção de UX a pesar.
  A alternativa a recusar por escrito, se não for usada: um `ping` do painel pela porta (muda o protocolo).
- TDD com os testes vermelhos primeiro:
  - o redutor (o novo estado ou a nova ação);
  - o módulo do keepalive (só portas confiáveis, a parada no último `onDisconnect`, a falha do ping engolida);
  - o `background.ts`/`worker-port.ts` (o keepalive só depois do `hello`).
- Portão da etapa: 100% nas 4 métricas; o `manifest.test.ts` e o `worker-modules-lint.test.ts` verdes; o E2E no Edge com 1 rodada (painel, captura + análise e a prova da ociosidade); a Mutação Direcionada num `mut_panel_idle.py` (um mutante por condição do [APPSEC]).

ETAPA 3: ajustes de UX do HITL-066 compatíveis com D-F2-4 e /privacidade [ARCHITECT] + [DEV] + [QA_EVALS]
- Sem enviar URL, título ou empresa ao servidor (respeitando o D-F2-4 A, o ADR-034, o listing.json e a /privacidade):
  (a) Rótulos de importância do formulário de critérios claros em PT-BR (os mesmos valores internos no backend e nos contratos), com um texto de ajuda curto. Avaliar um valor inicial útil ao ativar um critério: hoje ele fica em "Ignorar" em silêncio, e uma nota chegou a 14/100 assim.
  (b) Simplificar a coluna "Sua avaliação" do histórico: não exibir ao mesmo tempo o status já registrado e os botões/seletor como formulário aberto; manter uma ação clara para alterar o voto.
  (c) No papel, como proposta de HITL, sem migration nem LLM, duas opções para cada pedido: (i) o detalhamento dos critérios que geraram a nota (em memória no painel vs. um resumo sem texto da vaga no histórico); (ii) o cargo, a empresa e o link (só no `storage.local` da extensão vs. uma emenda ao ADR-031/ADR-034, à /privacidade e ao listing.json).
- Ler antes as asserções de HTML e os localizadores dos E2E (cuidado 59). Portão Híbrido nos pacotes alterados + lint:deps + prepush.sh.

ETAPA 4 (só se o contexto estiver < 75%): QA-03 do session.test.ts e F1-OPS-02 [QA_EVALS] + [APPSEC] + [DEV]
- QA-03: 5 rodadas do `session.test.ts` do portal (a queda do caso "cookie do fluxo… vencido" na suíte cheia) com a medida; se reproduzir, a correção pelo padrão QA-03.
- F1-OPS-02: a triagem `pnpm audit`/`outdated` dentro da quarentena de 2 semanas (o `cross-spawn` por `overrides` exato e os patches de produção), com o registro no ADR-001 §10.2.

Restrições:
- custo zero estrito; zero cota de LLM; zero acesso a painéis reais;
- zero URLs, IDs, e-mails ou segredos em arquivos rastreados;
- push sempre depois do prepush.sh com PORTAO: ok;
- nunca editar um arquivo entre o `tree_check save` e o `tree_check check` de uma rodada de mutação: o `check` restaura a cópia-ouro e desfaz a edição (aconteceu na sessão 54).

PORTÃO FINAL E FASE 4 [SCRIBE] (inclui o que a sessão 54 deixou)
- Portão Híbrido nos pacotes alterados + pnpm lint:deps + prepush.sh (PORTAO: ok).
- Atualizar STATE.md, SESSION-LOG.md (append-only), HITL-QUEUE.md (037 no 32º ciclo; 066 para a 2ª rodada), BACKLOG.md (F1-EXT-11 e F1-UX-02) e TRILHAS.md.
- O espelho `docs/` com as emendas da sessão 54 (ADR-033 §11 e ADR-019): `publish_docs.py ../base .`, depois o gitleaks `dir docs` e o `scan_public.py`.
- O README: o `test` com 9.645 ou mais, o login explícito do deploy e o 1º deploy pelo CI feito.
- O mapa (`check_map.py`) se algum arquivo de src/ nascer.
- Reescrever o next-step.md no mesmo padrão: detalhado, com as funcionalidades complexas, para um modelo mais forte.
```
