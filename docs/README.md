# Documentação do Trampo.app

Esta pasta é o espelho público e sanitizado da documentação viva do projeto. O original fica num cofre Obsidian privado, mantido pela persona `[SCRIBE]` (veja o [`AGENTS.md`](../AGENTS.md)).

| Pasta | O que tem | Por onde começar |
|---|---|---|
| [`guia/`](./guia/) | O guia didático em 5 partes: visão geral, a jornada de uma vaga ponta a ponta, infraestrutura e segurança, o mapa de todos os arquivos e a operação da esteira multiagente | [`00-indice-e-visao-geral.md`](./guia/00-indice-e-visao-geral.md) |
| [`arquitetura/`](./arquitetura/) | <ul><li>O [*threat model*](./arquitetura/threat-model.md), com fronteiras, ameaças, requisitos de segurança e riscos residuais (a versão 3, da Fase 2, aceita na §10; a §11, do câmbio ao vivo, proposta).</li><li>O catálogo dos [contratos Zod](./arquitetura/contratos-zod.md).</li><li>As revisões adversariais ([M1](./arquitetura/revisao-adversarial-M1.md) e [auth](./arquitetura/revisao-adversarial-auth.md)).</li><li>O [roadmap da Fase 2](./arquitetura/roadmap-fase2-expansao.md): o planejamento dos épicos de expansão, que o [ADR-034](./arquitetura/ADRs/ADR-034-phase2-opening.md) põe depois do beta público.</li></ul> | [`threat-model.md`](./arquitetura/threat-model.md) |
| [`arquitetura/ADRs/`](./arquitetura/ADRs/) | As 35 decisões de arquitetura (ADR-001 a ADR-036; não existe ADR-003; 33 aceitas e duas **rejeitadas**: o [ADR-036](./arquitetura/ADRs/ADR-036-live-fx-rates.md), o câmbio do dia opcional, rejeitado pelo humano na sessão 52 (YAGNI: poucas vagas estrangeiras não pagam uma dependência externa nova; a tabela fixa segue, e o §8 mede a sensibilidade da nota ao câmbio no dataset), e o [ADR-035](./arquitetura/ADRs/ADR-035-workers-ai-json-object.md), a correção das omissões da Workers AI, foi aceito na medida em 10 casos e **reprovado nos 83** (sessão 49): o prompt `p4` zerou as omissões, mas teve 6 recusas da guarda e quedas acima de 2 pp na senioridade e nos anos de experiência, pelo critério escrito antes da gravação; na sessão 50, a trilha foi encerrada no `p3`, §11), cada uma com contexto, decisão, auditoria do `[APPSEC]` e emendas datadas | [`ADR-001`](./arquitetura/ADRs/ADR-001-hybrid-engine-and-monorepo.md) |

## Convenções

- **Referências em itálico sem link** (por exemplo, *HITL-QUEUE* ou *BACKLOG*) apontam para notas operacionais do cofre privado: a fila de ações humanas, o backlog, os runbooks de contas e o registro de sessões. Elas não são publicadas.
- **Na dúvida entre o documento e o código, vale o código.** Os números do guia citam o arquivo de origem.
- Os documentos guardam o histórico de decisão com datas e emendas. Um ADR "proposto" ou uma emenda antiga é registro, não estado atual. O estado atual está no [`README`](../README.md) da raiz.
