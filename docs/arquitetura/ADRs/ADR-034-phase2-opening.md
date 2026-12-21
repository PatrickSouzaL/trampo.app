---
tipo: adr
id: ADR-034
titulo: "A abertura da Fase 2 (beta público e expansão): o escopo, a ordem das trilhas atrás do portão do threat model §8, as quatro tensões que pedem decisão do humano antes de código, e o que muda na hospedagem e nos custos"
status: aceito
aprovacao: "O humano abriu a Fase 2 no prompt da sessão 45 ('abrir a Fase 2: sim') e deu o aval no prompt da sessão 46 (HITL-057: aval_adr034 sim, aval_tm_v3 sim; D-F2-1 C, D-F2-2 depois, D-F2-3 A, D-F2-4 A, D-F2-5 A, D-F2-6 A, D-F2-7 A, D-F2-8 C; todas as recomendações da equipe). A §6 registra o aceite e o que cada escolha fixa."
data: 2026-12-08
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)", "[ORCHESTRATOR]", "humano (HITL-057)"]
escopo: "Fase 2 inteira: o portão de segurança e privacidade, a cobrança, a publicação nas lojas, o deploy sem chave guardada, a observabilidade de custo e falha, e os épicos de expansão do roadmap (coleta local, carta, currículo)"
substitui: null
relacionados: ["[roadmap-fase2-expansao](../roadmap-fase2-expansao.md)", "[threat-model](../threat-model.md)", "[ADR-030-hosting](ADR-030-hosting.md)", "[ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md)", "[ADR-014-rate-limit-and-quota](ADR-014-rate-limit-and-quota.md)", "[ADR-026-custom-access-token-hook](ADR-026-custom-access-token-hook.md)", "[ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md)", "[ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md)", "[ADR-004-extension-auth](ADR-004-extension-auth.md)", "*ideia_projeto*"]
---

# ADR-034: a abertura da Fase 2

## 1. Contexto
- **O que os requisitos chamam de Fase 2** (*ideia_projeto* §roadmap): o **beta público**: planos e cobrança, a política de privacidade e os termos revisados juridicamente, a publicação na Chrome Web Store e o monitoramento da falha de extração e do custo por análise. A Fase 3 traz Firefox, plataformas novas e comparação de vagas. O próprio requisito deixa em aberto o **modelo de monetização** ("freemium com limite diário? assinatura única?"), que define os tetos.
- **O que a sessão 37 acrescentou** ([roadmap-fase2-expansao](../roadmap-fase2-expansao.md), só planejamento): três épicos de expansão (a coleta local de vagas, a carta de apresentação e o currículo `.tex`) e três tensões com o desenho atual (minimização × desduplicação; o perfil nunca vai ao LLM × geração; T32 × coleta automática).
- **Onde a Fase 1 está (sessão 45):** o MVP funciona de ponta a ponta no projeto real (API no Cloud Run, portal no Vercel, extensão em modo de desenvolvedor; [ADR-030-hosting](ADR-030-hosting.md) §8.8); os HITL pendentes da Fase 1 são o E1 e a 1ª análise real (HITL-052), o rascunho das lojas (HITL-054) e o diagnóstico da Workers AI (HITL-055); o deploy sem chave guardada está desenhado ([ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md)).
- **O portão** ([threat-model](../threat-model.md) §8): nenhum usuário além do humano antes de cada item marcado.

## 2. Decisões

### D1. O escopo da Fase 2, em dois blocos
- **Bloco B (beta público), o que os requisitos pedem:** B0 o portão §8 inteiro; B1 a cobrança e os planos; B2 a publicação nas lojas (Chrome Web Store e Edge Add-ons, o mesmo pacote MV3); B3 o deploy sem chave guardada ([ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md)); B4 a observabilidade de custo por análise e de falha de extração com alerta.
- **Bloco E (expansão), o que a sessão 37 propôs:** os épicos F2-COL (coleta local), F2-GEN (carta e currículo). **Só depois do Bloco B** e só pelas decisões do D3; nenhum deles é pré-requisito do beta.
- **Fora da Fase 2:** Firefox e outros navegadores além do Chrome e do Edge (Fase 3, pelos requisitos; o [threat-model](../threat-model.md) v3 já mapeia a fronteira, TB21, para o desenho não fechar portas); plataformas novas; comparação entre vagas.

### D2. A ordem das trilhas (cada uma com ADR ou emenda própria antes do código)
1. **B0a, os itens do portão que não dependem de dinheiro:** o aviso de transferência internacional e a página de privacidade em português (a `/privacidade` da sessão 43 cresce), a declaração *Limited Use* da loja, a justificativa por permissão; o ZDR e o "sem treino" conferidos por provedor na fonte (o Groq com ZDR desde o HITL-002; a Workers AI e o Upstash a conferir).
2. **B3, o deploy sem chave guardada** (já desenhado; o HITL-056).
3. **B2, as lojas:** o HITL-054 (o rascunho), a Parte 2 (a troca do ID, *loja-extensao* §2) e a publicação **com o pacote reprodutível do CI** (o `build:loja`) e a revisão do humano; a decisão de publicar pelo CI ou pela estação é do ADR da trilha (o T68 do v3 pesa: a conta da loja é o ponto mais valioso do projeto).
4. **B1, a cobrança:** depois do D-F2-1 e do D-F2-2; um ADR próprio (ADR-035) com o gateway, o webhook e o direito ao plano no servidor (as condições mínimas estão no D4).
5. **B4, a observabilidade de custo e falha:** o custo estimado por análise (os tokens e os neurônios já contados pelo ledger, [ADR-014-rate-limit-and-quota](ADR-014-rate-limit-and-quota.md)) e a taxa de falha por extrator no resumo de telemetria, com um alerta simples (log-based alert do Cloud Logging, sem terceiro novo).
6. **B0b, o portão final:** a revisão jurídica dos termos e da política (o T32 incluído), o Supabase Pro ou a sua justificativa (D-F2-3), e a marcação de cada item do §8 com a evidência.
7. **Só então o Bloco E**, pelo F2-EXP-00 revisto: as tensões do D3 já decididas, cada épico com ADR próprio.

### D3. As quatro tensões que pedem o humano (HITL-057), com a recomendação da equipe
- **D-F2-4, minimização × desduplicação (Bloco E):** recomendado **a desduplicação e os metadados da vaga no worker local**; o servidor continua sem URL, título, empresa nem `textHash` (A9, T19, T38). O painel unificado com título e empresa no servidor só por ADR próprio, com base legal, retenção e entrada na exportação e na exclusão.
- **D-F2-5, o perfil nunca vai ao LLM × carta e currículo (Bloco E):** recomendado **a geração com PII no worker local, com LLM local**; o caminho hospedado só por emenda da regra do AGENTS §1.3 (Nível Vermelho), com consentimento próprio, provedor sem treino e nada no cache compartilhado.
- **D-F2-6, T32 × coleta automática (Bloco E):** recomendado **a revisão jurídica antes do 1º conector**, execução só local e iniciada pelo usuário, sem sessão, com ritmo fixo no código e parada no 1º CAPTCHA; o conector que exige login fica fora; a 2B (conectores BR) fora deste repositório público.
- **D-F2-7, o escritor da cobrança sem `service_role` (Bloco B, a decidir no ADR-035):** a API nunca usa a chave *secret* nem a `service_role` (AGENTS §1.3; [ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md) D1), mas o webhook do gateway não tem JWT de usuário. Recomendado para o ADR-035: **a assinatura do gateway conferida dentro do banco**: a API repassa o corpo cru e o cabeçalho da assinatura a uma função `SECURITY DEFINER` sem outro privilégio, que confere o HMAC com o segredo do webhook guardado no Supabase Vault (a conferir: o `pgcrypto` e o Vault no plano escolhido) e grava o evento com idempotência pelo id do evento. Alternativa: um papel do Postgres com `grant` só na tabela de assinaturas e a senha dele no Secret Manager (mais um segredo de alto valor na API; recomendado só se a primeira não for viável).

### D4. As condições mínimas da cobrança (o esqueleto do ADR-035)
- **Checkout hospedado pelo gateway**: nenhum dado de cartão passa pela API, pelo portal ou pela extensão (o escopo PCI fica no gateway); o projeto guarda só o id do cliente no gateway, o plano, o estado e as datas.
- **Webhook:** assinatura conferida antes de qualquer leitura do conteúdo, janela de tempo, idempotência por id de evento, falha fechada; o webhook nunca concede plano por dado do pedido do usuário.
- **O direito ao plano só no servidor:** o plano vem do banco (a tabela da assinatura com RLS forçada; o usuário lê a própria linha e não escreve), entra no JWT pelo Custom Access Token Hook ([ADR-026-custom-access-token-hook](ADR-026-custom-access-token-hook.md)) e chega à cota pelo principal verificado, **nunca** pelo corpo nem por um cabeçalho do cliente (o T16 aplicado). Uma mudança de plano vale na próxima renovação do access (até 15 minutos).
- **Cotas por plano:** as classes do [ADR-014-rate-limit-and-quota](ADR-014-rate-limit-and-quota.md) ganham o teto diário por plano (a `cota_diaria` de 50 vira a do plano gratuito, se houver), dentro do teto global de chamadas de LLM, que continua a proteger o nível gratuito dos provedores.
- **LGPD:** a assinatura entra na exportação e na exclusão ([ADR-029-account-export-and-delete](ADR-029-account-export-and-delete.md)), com a ressalva da retenção por obrigação legal ou fiscal (LGPD art. 16, I), que guarda só o mínimo exigido.

### D5. O que muda na hospedagem
- **Cloud Run:** continua com o máximo de 1 instância no beta fechado. Subir o máximo exige antes mover para o Redis o estado que hoje é por processo (o *single-flight* do R1 e o resumo de telemetria) e refazer a medida do §4.2 do *deploy-real*; isso vira emenda do [ADR-030-hosting](ADR-030-hosting.md) quando a carga medida pedir, nunca antes.
- **Segredos e deploy:** o [ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md).
- **Supabase:** o portão pede o Pro (sem pausa por inatividade, *backup* diário, limites maiores) ou um ADR que justifique ficar no Free (D-F2-3). Recomendado: o Free durante o beta fechado (poucos usuários convidados), o Pro antes do beta aberto.
- **Upstash e LLM:** os níveis gratuitos continuam; o custo por análise medido pelo B4 decide se um plano pago do provedor de LLM entra (o portão também pede provedor sem treino para todo o tráfego).
- **Vercel:** o Hobby proíbe uso comercial nos termos (a conferir na fonte): com cobrança ligada, o portal precisa do plano Pro do Vercel ou de outra hospedagem. **Isto vira o D-F2-8 do HITL-057** (antes do B1 ir ao ar).

### D6. Os custos que a Fase 2 cria (ordem de grandeza; cada valor a conferir na fonte antes da trilha)
| Item | Quando | Ordem de grandeza |
|---|---|---|
| Registro de desenvolvedor da Chrome Web Store | B2 | taxa única (o valor no painel, HITL-054) |
| Edge Add-ons | B2 | sem taxa |
| Secret Manager e WIF | B3 | dentro do nível gratuito (6 versões; o WIF não cobra) |
| Gateway de pagamento | B1 | percentual por transação, sem mensalidade nos três candidatos dos requisitos (a conferir) |
| Vercel Pro (se o D-F2-8 pedir) | antes do B1 no ar | mensalidade por membro |
| Supabase Pro (D-F2-3) | antes do beta aberto | mensalidade fixa por projeto |
| Revisão jurídica | B0b | serviço profissional, fora da infraestrutura |
| LLM sem treino para todo o tráfego | B0a ou B0b | depende do provedor; o B4 mede o custo por análise antes |

### D7. O que NÃO muda agora
Nenhum código, contrato, migration, prompt, peça versionada ou política do CI muda por este ADR. Os três "não faça" do [roadmap-fase2-expansao](../roadmap-fase2-expansao.md) §5 continuam valendo. A Fase 1 segue fechando os HITL dela em paralelo (052, 054, 055), sem bloquear.

## 3. Auditoria do `[APPSEC]` (sem veto, 10 condições)
1. Nenhum usuário além do humano antes do portão §8 marcado item a item, com evidência.
2. Nenhuma trilha da Fase 2 começa a codar sem o seu ADR ou emenda aprovado.
3. A regra do AGENTS §1.3 (o perfil nunca vai ao LLM) só muda por emenda com HITL; o Bloco E recomendado não a muda.
4. Nenhuma chave *secret* do Supabase nem `service_role` em lugar nenhum, também na cobrança (D-F2-7).
5. Nenhum dado de cartão no projeto; o plano só do banco, pelo JWT.
6. O webhook falha fechado: sem assinatura válida, nada é lido nem gravado.
7. A publicação na loja só com o pacote reprodutível conferido e com a conta da loja em 2FA com chave física (o item do §8).
8. Nenhum conector de coleta antes da revisão jurídica; nenhum conector com login.
9. O [threat-model](../threat-model.md) v3 (TB19 a TB22, T60 a T71) aprovado junto deste ADR.
10. Cada custo novo com o alerta de orçamento correspondente antes de ligar.

## 4. Alternativas consideradas
- **Começar pelo Bloco E (a expansão):** recusado: os requisitos põem o beta antes, e o Bloco E depende das mesmas fundações (o portão, a LGPD, o provedor sem treino).
- **Cobrança antes das lojas:** recusado: sem a extensão publicada não há usuário a cobrar, e a conta da loja é o risco mais alto do beta (T68).
- **Um único ADR com a cobrança junto:** recusado: a cobrança tem decisões do humano (o modelo, o gateway) e um desenho de banco próprio (D-F2-7); mistura atrasaria o resto.

## 5. Emendas a outros documentos
- [roadmap-fase2-expansao](../roadmap-fase2-expansao.md): deixa de ser a única referência da Fase 2; as ameaças provisórias T56 a T63 passam a ser **T60 a T67** no [threat-model](../threat-model.md) v3 (a T56 virou a do gate de evals e as T57 a T59 as do [ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md)).
- [threat-model](../threat-model.md): a versão 3 (proposta): TB19 a TB22 e T60 a T71.
- *BACKLOG*: o F2-EXP-00 revisto e as trilhas B0 a B4.
- **Numeração (sessão 47, 2026-12-11):** o "ADR-035" do D4 era um nome provisório. O número 035 foi para a correção da Workers AI ([ADR-035-workers-ai-json-object](ADR-035-workers-ai-json-object.md)); o ADR da cobrança (B1) e o da publicação nas lojas (B2) levam os próximos números livres, na ordem em que forem escritos, e este parágrafo registra cada um.

## 6. Aceite (sessão 46, 2026-12-08, *HITL-QUEUE §HITL-057*)
**Aceito pelo humano**, com o [threat-model](../threat-model.md) v3 (a §10 passa a valer; os SR-29 a SR-33 viram requisitos da §7). As escolhas, todas pela recomendação da equipe, e o que cada uma fixa:
- **D-F2-1 = C (gratuito no beta fechado, a cobrança depois):** o B1 fica para depois; a trilha **B4** (o custo por análise e a falha por extrator no resumo de telemetria, com o alerta do Cloud Logging) vem **antes** do B1, para o preço sair do custo medido. A ordem do D2 passa a ser **B0a → B3 → B2 → B4 → B1 → B0b → Bloco E**. Sem cobrança no ar, o beta fechado não tem plano: a `cota_diaria` de 50 do [ADR-014-rate-limit-and-quota](ADR-014-rate-limit-and-quota.md) continua a única.
- **D-F2-2 = depois:** o gateway se decide quando o B1 abrir (o ADR-035 nasce com essa escolha). Nenhuma conta de gateway antes.
- **D-F2-3 = A:** o Supabase Free no beta fechado e o **Pro antes do beta aberto** (o item do §8 do [threat-model](../threat-model.md) se marca com a troca de plano, um HITL próprio no B0b).
- **D-F2-4 = A:** a desduplicação e os metadados da vaga **no worker local**; o servidor continua sem URL, título, empresa nem `textHash` (A9, T19, T38).
- **D-F2-5 = A:** a geração com PII **no worker local, com LLM local**; a regra do AGENTS §1.3 não muda.
- **D-F2-6 = A:** a coleta automática só depois da revisão jurídica, só local, iniciada pelo usuário e sem login; a 2B fora deste repositório público.
- **D-F2-7 = A:** o escritor da cobrança é a assinatura do gateway conferida **dentro do banco** (função `SECURITY DEFINER` com o segredo do webhook no Vault), sem chave privilegiada na API; o ADR-035 confirma a viabilidade no plano escolhido.
- **D-F2-8 = C:** o portal com cobrança se decide depois de conferir os termos do Vercel Hobby na fonte (o B0a confere e registra no [threat-model](../threat-model.md) §8); a escolha vira emenda do [ADR-030-hosting](ADR-030-hosting.md) antes do B1 ir ao ar.

**O que abre:** o código da trilha **B0a** (a política de privacidade completa, a declaração *Limited Use* com a justificativa por permissão conferida pelo `build:loja`, o ZDR e o "sem treino" conferidos na fonte), com a emenda do [ADR-031-analysis-history-and-feedback](ADR-031-analysis-history-and-feedback.md) §7 antes do código; o **B3** pelo [ADR-033-secret-manager-and-wif](ADR-033-secret-manager-and-wif.md) (aceito na mesma sessão, *HITL-QUEUE §HITL-056*). O Bloco E continua fechado até o Bloco B.

**Sessão 48 (2026-12-11):** **D-F2-2 = depois** (de novo; o B1 não abre) e **B0b = depois**, com uma declaração nova do humano: o projeto fica em **modo portfólio**, com **custo zero estrito** no Supabase Free, **sem migração para o Pro e sem monetização por enquanto**. O que isso fixa, sem mudar as escolhas do aceite: (1) o D-F2-3 A continua a regra (o Pro antes do beta aberto), mas o beta aberto não começa enquanto o modo portfólio valer, e o item "Supabase Pro ou ADR justificando ficar no Free" do portão do [threat-model](../threat-model.md) §8 segue aberto; (2) o B1 (a cobrança) e o B0b (a revisão jurídica e o Pro) não abrem nem no papel até o humano dizer "iniciar o papel" ou decidir o gateway; (3) a B2 (as lojas) e a B4 (os alertas) seguem pelos seus HITL (054 e 059), dentro do custo zero (a taxa única do registro da Chrome Web Store é decisão do humano no HITL-054); (4) nenhuma trilha da equipe cria custo recorrente.

**Sessão 49 (2026-12-14):** o **modo portfólio mantido** (custo zero estrito; sem Supabase Pro, sem cobrança e sem taxa de loja por enquanto). O B1 e o B0b continuam parados; a B2 espera o *HITL-QUEUE §HITL-054*.

**Sessão 50 (2026-12-14):** o **modo portfólio mantido** de novo. O B1 e o B0b continuam parados; a B2 espera o *HITL-QUEUE §HITL-054*.

**Sessão 51 (2026-12-15):** o **modo portfólio mantido** de novo. O B1 e o B0b continuam parados; a B2 espera o *HITL-QUEUE §HITL-054*.

**Sessão 52 (2026-12-16):** o **modo portfólio mantido** de novo. O B1 e o B0b continuam parados; a B2 espera o *HITL-QUEUE §HITL-054*.

## Emenda da sessão 56 (2026-12-21): o D-F2-4 e o ADR-037 proposto

O humano escolheu `identificacao B` no *HITL-QUEUE §HITL-067*. O [ADR-037-history-score-detail-and-job-identity](ADR-037-history-score-detail-and-job-identity.md) (**proposto**, aval no *HITL-QUEUE §HITL-068*) é o "ADR próprio" que o D-F2-4 exigia para a URL, o título e a empresa no servidor, com a base legal (o consentimento versionado do histórico), a retenção (90 dias) e a entrada na exportação e na exclusão. Com o aval, ele substitui o D-F2-4 A **só** nessa parte; a desduplicação e o `textHash` seguem fora do servidor. Até lá, o D-F2-4 A vale inteiro.
