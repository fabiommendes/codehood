---
type: issue
status: backlog
tags: [assignments, cli]
kind: bug
priority: low
created: 2026-11-23
creator: claude
---

# CLI mostra commit em ponto de controle que ainda não chegou

Para um ponto de controle com `at` no futuro, `checkpointDeliveries`
(`src/services/assignment-delivery.ts`) devolve o último push feito até agora,
e a API entrega esse `push` (`test/api-assignment.spec.ts` afirma o caso do
ponto `typer`, daqui a 2 dias). A web filtra por data: `TeamPanel.astro` mostra
"ainda não chegou" e `ManagerView`/`TeamsManager` só mostram pontos passados.

A CLI não filtra:

- `codehood assignment status` (`cli/codehood/cli/assignment.py`,
  `checkpoint_text`) mostra um sha na coluna do ponto futuro, o que se lê como
  "cumprido".
- `codehood assignment clone --checkpoint <futuro>`
  (`cli/codehood/assignments.py`, `target_sha`) faz checkout da ponta atual sem
  aviso.

## Correção proposta

Anular `push` no servidor quando `at > now` (em `listWithDeliveries` e
`findMine`), para web, API e CLI lerem a mesma coisa sem repetir a regra do
relógio. A CLI passa a mostrar "ainda não chegou" e o `clone --checkpoint`
recusa ou avisa. Ajustar o e2e da API e cobrir o caso nos testes da CLI.

Achado na revisão de `pontos-de-controle` (2026-11-23).
