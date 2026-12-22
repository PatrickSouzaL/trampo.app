---
tipo: adr
id: ADR-039
titulo: "A detecção automática da vaga com freio de cota: permissão opcional por plataforma, o radar de zero token no ícone e, só se o dono quiser, a análise automática com teto diário próprio"
status: aceito
aprovacao: "Aprovado pelo humano no *HITL-QUEUE §HITL-070* em 2026-12-22 (sim, A, A, A) e implementado na sessão 59 (§9)."
data: 2026-12-22
decisores: ["[ARCHITECT]", "[APPSEC] (poder de veto)", "[SCRIBE]", "humano (HITL-070)"]
escopo: "Como a extensão percebe, sem clique, que a aba mostra uma vaga; o que ela lê e o que sai do navegador; os freios que impedem gasto de cota gratuita; o efeito nas permissões, na loja e na /privacidade. O prompt, o funil, a nota, o banco e a API não mudam."
relacionados: ["[ADR-001-hybrid-engine-and-monorepo](ADR-001-hybrid-engine-and-monorepo.md)", "[ADR-004-extension-auth](ADR-004-extension-auth.md)", "[ADR-023-generic-dom-extractor](ADR-023-generic-dom-extractor.md)", "*ADR-024-extension-capture*", "[ADR-025-side-panel-ui](ADR-025-side-panel-ui.md)", "[ADR-037-history-score-detail-and-job-identity](ADR-037-history-score-detail-and-job-identity.md)", "[threat-model](../threat-model.md)", "*loja-extensao*"]
---

# ADR-039: a detecção automática da vaga com freio de cota

> **Numeração:** o número veio do pedido do humano na sessão 58. O ADR-038 não existe e fica livre.

## 1. Contexto

- **O pedido:** ao abrir a página de uma vaga, o Trampo avisar sozinho, sem gastar a cota gratuita do LLM à toa e sem custo.
- **O que existe hoje:** a extensão só enxerga a aba no clique do ícone (o `activeTab`, [ADR-001-hybrid-engine-and-monorepo](ADR-001-hybrid-engine-and-monorepo.md) §5.0 e §5.0.1). Ela tem 5 permissões, **zero `host_permissions`**, e a página da loja promete que nada é lido sem o clique.
- **A tensão:** perceber a vaga sem clique exige acesso permanente ao site. É a mudança de maior alcance na superfície da extensão desde a M5, por isso vem como proposta, e desligada por padrão.
- **O custo escondido:** quem procura emprego abre dezenas de vagas por dia. Analisar todas sozinho gastaria a cota diária antes de a pessoa pedir a primeira análise que importa.

## 2. Decisão (proposta)

### D1. A permissão é opcional, por plataforma, e só depois de um clique da pessoa
- O manifesto ganha `optional_host_permissions` com a lista fechada: `https://www.linkedin.com/*`, `https://*.gupy.io/*` e `https://*.solides.com.br/*`. O `host_permissions` **continua ausente**: a instalação não pede nada a mais.
- A pessoa liga cada plataforma num botão do painel lateral. O `permissions.request` exige gesto, e o navegador mostra o aviso dele. Desligar chama o `permissions.remove` na hora.
- O extrator genérico fica fora: site desconhecido só com o clique, como hoje.
- Nenhuma permissão `tabs`, `webNavigation`, `alarms` nem `notifications`. Com o acesso ao site concedido, o `tabs.onUpdated` já entrega a URL daquele site, inclusive na navegação de SPA.

### D2. O radar: zero token, zero rede
- O Service Worker ouve o `tabs.onUpdated` e passa a URL pelo `canonicalJobUrl` do [ADR-037-history-score-detail-and-job-identity](ADR-037-history-score-detail-and-job-identity.md). Só a página de **uma** vaga conta; busca, feed e perfil não.
- O ícone ganha um *badge*: um ponto quando há vaga pronta para um clique, ou a **nota** quando aquela vaga já foi analisada nesta sessão do navegador.
- O radar **não lê o texto da página** e **não fala com a API**. A leitura continua no clique.

### D3. Os quatro freios, na ordem
1. **Espera de 3,5 s na mesma vaga.** Trocar de vaga antes disso zera a espera: rolar uma lista não dispara nada. O Service Worker pode dormir nesse intervalo; se dormir, o efeito é não disparar, nunca disparar em dobro.
2. **Uma vez por vaga na sessão.** A chave é a URL canônica; uma segunda chave, o *hash* do texto lido, pega a mesma vaga em outro endereço. As duas ficam só no `storage.session`, com teto de 200 entradas.
3. **O radar é o padrão.** Ligar uma plataforma liga só o D2.
4. **Teto diário próprio, só se a análise automática for aprovada (D-39-1 B).** Conta apenas as automáticas, separado do uso manual. Ao chegar no teto, ou em qualquer 429 ou `SERVICO_INDISPONIVEL`, a automática **pausa até o dia seguinte** e o radar continua. O clique manual nunca é bloqueado por esse teto.

### D4. Onde o teto vale
- O contador no navegador é conveniência: reiniciar o navegador o zera, porque o `storage.local` segue proibido. **O freio que protege a cota é o do servidor.**
- Por isso a opção B exige um campo fechado no pedido (`origem: manual | automatica`) e um contador diário por usuário na API, no mesmo Redis e com a mesma falha fechada do limitador atual. Um cliente alterado que mente a origem só gasta a própria cota manual, que já tem teto.

### D5. O consentimento
- O aviso de envio atual fala de uma ação da pessoa. A análise automática precisa de aceite **próprio e versionado**, com o teto escrito nele. O radar não envia nada, então basta o aviso do navegador e o texto do botão.

## 3. O que muda fora do código

| Onde | Efeito |
|---|---|
| P3 do [ADR-004-extension-auth](ADR-004-extension-auth.md) | O login continua provado **sem** nenhuma permissão de site. A prova passa a rodar também com a opcional concedida, para mostrar que ela não alarga o login. |
| T20 e T21 do [threat-model](../threat-model.md) | A T20 não muda: nenhum canal novo com a página. A T21 muda: passa a existir acesso sem clique, limitado às plataformas ligadas. Uma ameaça nova entra no aceite: **a leitura sem intenção** (a extensão vê quais vagas a pessoa abre). |
| `/privacidade` | A frase "só quando você clica" ganha a exceção, com o nome das plataformas. Muda **antes** da publicação. |
| `listing.json` | Versão nova, com a justificativa das permissões opcionais; o `build:loja` passa a conferi-las. A revisão da loja pode demorar mais. |
| `manifest.test.ts` | O pino "sem `host_permissions`" fica, e nasce o da lista exata das opcionais. |

## 4. `[APPSEC]`: sem veto ao desenho, com condições

1. O `host_permissions` continua ausente, provado no artefato final.
2. A lista das opcionais é fechada e igual à dos extratores dedicados; curinga amplo derruba o build.
3. Permissão de site dá ao Service Worker leitura entre origens naquele site. A CSP (`connect-src` só com a API) tem de continuar a barrar esse `fetch`, com caso próprio no `csp.e2e.test.ts`.
4. O radar não grava título, texto nem empresa: só a URL canônica e a nota, na memória de sessão, apagadas ao sair da conta, no login novo e ao desligar a plataforma.
5. Revogar a permissão pelo navegador (`permissions.onRemoved`) tem o mesmo efeito do botão.
6. Nenhum log leva a URL (T23).
7. Com a opção B, **veto** a publicar sem o contador do servidor (D4).

## 5. As escolhas do humano (*HITL-QUEUE §HITL-070*)

- **D-39-1, o alcance:** **A (recomendada)** só o radar, com 1 clique para analisar; **B** o radar mais a análise automática, desligada por padrão.
- **D-39-2, as plataformas:** **A (recomendada)** LinkedIn, Gupy e Sólides; **B** só Gupy e Sólides primeiro. O LinkedIn tem o aviso de permissão que mais assusta e termos de uso mais restritivos com automação.
- **D-39-3, o teto da automática (só vale com D-39-1 B):** **A (recomendada)** 5 por dia; **B** 10 por dia.

**Por que recomendar o radar:** entrega o que se sente no uso, que é ver que há vaga pronta e rever a nota sem reabrir nada, com zero token, sem mudar a API e sem novo consentimento de envio. A automática pode vir depois, com dados de uso, sem refazer nada.

## 6. Fatias (depois do aval)

1. **Sondagem no navegador, antes de qualquer código de produto:** o `tabs.onUpdated` entrega a URL só com a permissão opcional? O aviso do navegador aparece como previsto? O popup continua a conceder o `activeTab`? O desenho se apoia nesses três pontos e **eles ainda não foram medidos**.
2. O detector puro (a espera, a dedupe e o badge), com TDD e Mutação Direcionada.
3. O botão por plataforma no painel, a permissão opcional e os pinos do manifesto.
4. A `/privacidade`, o `listing.json` e o [threat-model](../threat-model.md).
5. Só com D-39-1 B: o campo `origem`, o contador na API e o aceite próprio.

## 7. Alternativas recusadas

- **`host_permissions` fixo:** pede tudo na instalação e quebra a promessa da loja.
- **Content script declarado no manifesto:** código permanente dentro da página, com canal a defender (T20), para obter o que a URL já diz.
- **Pré-analisar a lista de resultados:** multiplica o gasto de cota por vaga que ninguém abriu.
- **Notificação do sistema:** permissão a mais e ruído; o badge basta.

## 8. Custo

Zero nas duas opções: nenhum serviço novo. A opção A não gasta token. A B gasta no máximo o teto diário por usuário, dentro da cota gratuita atual.

## 9. Emenda da sessão 59 (2026-12-22): aprovado (`sim, A, A, A`), sondado e implementado

**A sondagem da §6, medida no Edge 158 com uma extensão mínima:**
- **A URL no `tabs.onUpdated`:** sem a permissão, nenhum evento traz URL. Com ela, a navegação e o `pushState` trazem. Num site não concedido, continua sem URL.
- **O aviso do navegador:** título "solicitou permissões adicionais", texto "Ler e alterar seus dados em todos os sites de gupy.io, todos os sites de solides.com.br e www.linkedin.com", botões Permitir e Negar. É mais assustador do que o que a extensão faz, então o painel e a `/privacidade` explicam isso antes.
- **O `activeTab` pelo popup:** continua concedido numa aba sem a permissão de site.
- **Depois de desligar, ligar de novo abre o diálogo outra vez.**

**O que a implementação fixou:**
- **D6 (o ponto é um estado, não uma notificação):** a espera de 3,5 s acontece uma vez por vaga na sessão. A vaga já vista volta com o ponto, ou com a nota, na hora. Sem isso, recarregar a página apagaria o ponto sem devolvê-lo.
- **D7 (não gastar duas vezes):** com a vaga já analisada nesta sessão, o popup e o painel dizem a nota e que analisar de novo usa a cota, e o botão vira "Analisar de novo". A mesma vaga em outro endereço é achada pelo SHA-256 do texto lido no clique. Só vale nos sites ligados: com o radar desligado, nada é guardado.
- **D8 (os botões ficam no painel lateral):** o popup fecha quando o diálogo do navegador abre. O estado na tela vem do navegador, pelo Service Worker, então recusar ou revogar aparece certo.
- **D9 (um arquivo por capacidade):** o `permissions` só no `Radar.tsx` e no `background.ts`, pelo lint. O título do ícone acompanha o ponto, para quem usa leitor de tela.
- **Achado e fechado na sessão:** uma análise pedida por uma conta que terminasse **depois** do login de outra gravaria o relatório para a segunda. O D43 do [ADR-025-side-panel-ui](ADR-025-side-panel-ui.md) só cobria até o login. Agora a análise leva a conta que a pediu, e o resultado de outra não é guardado.

**As 7 condições da §4:** (1) e (2) no `manifest.test.ts` e no `build:loja`, lista exata; (3) no `csp.e2e.test.ts`, com os três sites concedidos e zero pedidos no servidor deles, com controle positivo; (4) no schema estrito da memória e no E2E; (5) no E2E, pelo `permissions.remove` fora do botão; (6) o log só tem um texto fixo; (7) não se aplica, porque a análise automática não foi aprovada.

**O que o E2E não alcança:** aceitar o diálogo do navegador. O teste começa com a concessão já feita e prova, no botão, o pedido exato dentro do gesto. O primeiro "Permitir" de verdade é da validação visual do humano.

**Provas:** extensão com 2.668 testes e 100% de cobertura; 95 casos no navegador; Mutação Direcionada sem sobrevivente aberto (três condições redundantes saíram do código).
