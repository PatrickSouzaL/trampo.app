# Próximo passo: fechar o 33º ciclo pelo CI (a 1ª ociosidade no `e2e-csp`), o `jose` 6.3.1 e o `next` 16.5.x se a data deixar, e o HITL-068 (o histórico com o cargo, a empresa e o link) se você aprovar

> **Última entrega, sessão 56 (2026-12-21):** o 32º ciclo fechado pelo GitHub (o PR #50 e o 1º deploy com o login explícito, verde na 1ª tentativa); a queda do painel sem aviso, com a religação silenciosa (`5ab96ea`); o `fastify` 5.12.9 pela correção de um aviso alcançável, com o `next` e o `jose` triados e mantidos (`0d4683f`); a ociosidade do painel no job `e2e-csp` (`fd79aaa`); o desenho do HITL-067 B no papel (ADR-037). O detalhe está no `SESSION-LOG.md`.

## Pendências do humano

- **HITL-037, 33º ciclo:** abra o PR do `spike/s1-extraction` (runbook `publicar-branch-pr.md`). Confira os **6** checks: o `test` com **9.689** (contratos 820, sonda 30, ci-policy 563, API 4.864, evals 111, extensão **2.497**, portal 804), o `db` com **252**, o `e2e-csp` com **12 passed** (a CSP 10 e, pela 1ª vez no CI, a ociosidade 2) e o `image` com o `fastify` 5.12.9. No run do `master`, o `deploy` fica em *Waiting*: aprovado, leva a API com o `fastify` 5.12.9; rejeitado, nada muda. Sugestão no mesmo item: `agents_fastify sim` para a equipe trocar "Fastify 5.12.7" por "5.12.9" no `AGENTS.md` §0.
- **HITL-068 (decisão, sem pressa):** o aval do ADR-037 (o resumo da nota, o cargo, a empresa e o link saneado no histórico) e as escolhas `cargo`, `url` e `consentimento`. Runbook: o próprio item na `HITL-QUEUE.md`. A equipe recomenda `A` nas três e pede o `residual_T73` explícito.
- **HITL-066, 3ª rodada (depois do merge e do deploy):** a queda sem aviso no painel e o "Alterar avaliação" numa análise já avaliada. Runbook `validacao-visual-mvp.md` §8.
- **HITL-056 (opcional, sim/não):** o vínculo antigo do WIF removido. Runbook `secret-manager-wif.md` (§B3 e a nota do §B6).
- **HITL-059:** o §2 dos alertas, destravado desde o deploy de 2026-12-16 (há também o de 2026-12-21). Runbook `alertas-observabilidade.md` §2.
- **HITL-046 (E1):** os demais itens do bloco E. Runbook `spike-s3.md`.
- **HITL-054:** o rascunho da Chrome Web Store (a taxa), quando você sair do modo portfólio. Runbook `loja-extensao.md` §1.
- **HITL-058:** as variáveis do contato no portal e o D-B0a-1 depois da revisão jurídica. Runbook `privacidade-provedores.md` §3 e §4.
- **Lembrete 2027-03 (HITL-065 B):** as três taxas de câmbio (números, data e fonte). Runbook `cambio-ao-vivo.md` §6.

Responda só com sim/não, conforme/diverge, números, letras e códigos de achado.

## Próximo prompt

```text
HITL-037 (33º ciclo): <PR aberto e mergeado com os 6 checks verdes | PR aberto, check X caiu | PR não aberto>; deploy do master <aprovado | rejeitado | não rodou>.
agents_fastify: <sim | não>.
HITL-068: aval_adr037 <sim | não | ajustar: item>, cargo <A | B>, url <A | B>, consentimento <A | B>, residual_T73 <sim | não>.
HITL-066 3ª rodada: painel3 <conforme | diverge: item>, alterar <visto | não visto>.
HITL-056 vínculo antigo removido: <sim | depois>.
HITL-059: linha_alerta <sim | sem_deploy>, metricas <0/1/2>, politicas <0/1/2>.
HITL-058: contato_configurado <sim | não>.
HITL-054: <rascunho do Chrome criado | pendente>.
Modo portfólio: <mantido | encerrado>.
Estação: compartilhada (padrão: Portão Híbrido, AGENTS.md §4.5).
Modo batelada prolongada (Nível Verde/Amarelo): autorizado encadear as Etapas 1 a 4 abaixo em custo zero estrito, sem tocar painéis externos e sem gastar cota de LLM, respeitando o freio de contexto (~75%) para garantir o Portão Final e a Fase 4 completos.
Push do spike/s1-extraction: autorizado no fim de cada etapa (depois de git fetch e do prepush.sh com "PORTAO: ok").

Equipe ([ORCHESTRATOR], [ARCHITECT], [APPSEC], [DEV], [QA_EVALS], [SCRIBE]), sigam o AGENTS.md (Lean DevSecOps, Portão Híbrido §4.5) com checkpoint no STATE.md e commit atômico + push por etapa. O último bloco do STATE.md (sessão 56) e os cuidados 60 e 61 do TRILHAS.md são leitura obrigatória antes da Etapa 1.

ETAPA 0 (curta): sincronização [ORCHESTRATOR] + [SCRIBE]
- Busca de " (" e `.tmp.drive*`, `git fsck`, `git fetch`, `gh pr list --state all --limit 3` e o PR do 33º ciclo. Pelos logs, com o `ci_counts.py`: o `test` com 9.689 (extensão 2.497), o `db` com 252, o `e2e-csp` com 12 (a CSP 10 e a ociosidade 2; a linha do navegador e a linha do tempo do `idle`, se cair) e o `image` verde com o `fastify` 5.12.9. Se o `deploy` do master rodou: o nome e a conclusão de cada passo e o número de tentativas.
- Registrar no cofre, antes do código, as respostas acima e qualquer divergência entre o prompt e o GitHub (nunca fechar um HITL pela declaração). Com `agents_fastify sim`, trocar só a versão do Fastify no `AGENTS.md` §0 (o aval explícito é a própria resposta).

ETAPA 1: qualquer queda do CI do 33º ciclo + a 3ª rodada do HITL-066 [DEV] + [QA_EVALS] + [APPSEC]
- Se um job caiu, é a 1ª tarefa (AGENTS §1.5). O candidato mais provável é o `idle.e2e.test.ts` no `e2e-csp` (o 1º run no Linux: o `pipe-browser.ts` com `--headless --no-sandbox`, o perfil no `os.tmpdir()`, o relógio de ociosidade do Edge da imagem). Ler a linha do tempo da asserção antes de qualquer mudança; se o ambiente do runner não suspender o SW aos ~30 s, a prova do 1º caso continua valendo (o SW vivo), e o 2º caso (o `Target.closeTarget`) prova a religação silenciosa; nunca afrouxar a política do `ci-policy` sem emenda no ADR-019.
- Os ajustes do `painel3` e do `alterar`, se divergirem (Nível Verde, sem mudar o protocolo `trampo/sidepanel/v1`, o `manifest.json` nem o `panel-csp.ts`; o redutor com TDD e a busca de estados com as invariantes novas junto dos campos, cuidado 61).

ETAPA 2: o resto do F1-OPS-02 dentro da regra [APPSEC] + [DEV] + [QA_EVALS]
- A regra do ADR-001 §10.2 (emendas das sessões 53, 55 e 56): a data pelo `npm view <pacote> time`; as notas **e as páginas dos avisos** lidas por um agente de busca web (só a conclusão volta); a triagem pelo alcance no código; o `npm view` de dependências, *peers*, *scripts* e proveniência (`trustPolicy: no-downgrade`).
- (a) `jose` 6.2.12 → 6.3.1 (de 2026-12-08, elegível desde 2026-12-22): a função que resolve a chave passa a receber cópias por `structuredClone`; conferir o `createRemoteJWKSet` e o verificador da API e do portal; rodar a API e o portal inteiros; Mutação Direcionada só se o código mudar.
- (b) `next` 16.4.5 → **16.5.2 ou mais nova**, só se a data da sessão for depois de 2026-12-29 (a quarentena da 16.5.2) e a etapa (a) couber com folga: ler as notas da 16.5.0 a 16.5.x contra o `proxy.ts` (sem `matcher`), o `next.config.ts`, os Route Handlers (a compressão automática da 16.4.6), a propagação do *nonce* da CSP, o `eslint-config-next` e as asserções de *header* da integração; nunca `next upgrade`; com mudança de comportamento de segurança que o portal sinta, recusar por escrito.
- (c) o `semver` 7.8.6/6.3.2 por `overrides` exatos (a regra do `trustPolicyExclude` do `semver@6.3.1` revista), só se (a) couber.
- Registro no ADR-001 §10.2; `pnpm audit --prod` antes e depois; portão nos pacotes afetados.

ETAPA 3: o HITL-068, se aprovado [ARCHITECT] + [APPSEC] + [DEV] + [QA_EVALS]
- Com `aval_adr037 sim`: as escolhas no ADR-037 (status `aceito`, a §6 de aceite), a T73 e o SR-35 no `threat-model.md` (com o `residual_T73` da resposta) e as **fatias 1 e 2** do §5: o contrato (`ScoreDetailSchema`, a `identificacao` do `AnalyzeRequestSchema` com os tetos, o item do histórico; o `regen_contratos.py`) e a migration nova com os `check` e as funções `immutable` (o `score_detail` só com enums e no máximo 8 itens; a empresa até 120 sem controle; o cargo até 160; a URL só `https` na lista fechada e canônica), com os testes do job `db` (dois usuários, o dono gravando fora da forma pelo PostgREST, a exportação e a exclusão com as colunas novas) delegados ao PR (`gh pr checks --watch`, o número esperado no HITL-037). TDD; Mutação Direcionada nos `check` e no saneador; nada de extensão, API nem portal nesta sessão (fatias 3 a 5 depois).
- Com `não` ou `ajustar`: só o registro e o ajuste no papel.

ETAPA 4 (só se o contexto estiver < 75%): os de dev do F1-OPS-02 [APPSEC] + [DEV]
- `vitest`, `vite`, `turbo`, `wxt`, `playwright-core` e `tailwindcss`, cada um com mais de 2 semanas e as notas lidas; o portão completo no CI do PR (os números esperados no HITL-037).

Restrições:
- custo zero estrito; zero cota de LLM; zero acesso a painéis reais (nenhuma migration no Supabase real);
- zero URLs, IDs, e-mails ou segredos em arquivos rastreados;
- push sempre depois do prepush.sh com PORTAO: ok;
- nunca editar um arquivo do repositório entre o `tree_check save` e o `tree_check check` de uma rodada de mutação;
- um mutante só conta como morto depois do controle do comando na árvore original e do log de um mutante nomeando o teste que caiu (cuidado 60); o sobrevivente por redundância sai do código e vira invariante (cuidado 61);
- texto com barra invertida vai pela ferramenta de edição, nunca por heredoc do Bash.

PORTÃO FINAL E FASE 4 [SCRIBE]
- Portão Híbrido nos pacotes alterados + pnpm lint:deps + prepush.sh (PORTAO: ok).
- Atualizar STATE.md, SESSION-LOG.md (só acréscimo, no fim), HITL-QUEUE.md (037 no ciclo seguinte; 066 e 068 com as respostas), BACKLOG.md (F1-OPS-02, F1-UX-02) e TRILHAS.md.
- O espelho `docs/` (`publish_docs.py ../base .`, depois o gitleaks `dir docs` e o `scan_public.py`), o README e o mapa (`check_map.py`) se algum arquivo de src/ ou de supabase/ nascer.
- Reescrever o next-step.md no mesmo padrão.
```
