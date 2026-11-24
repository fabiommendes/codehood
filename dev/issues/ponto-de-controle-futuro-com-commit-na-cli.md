---
type: issue
status: review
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

## Implementação

- Servidor: `checkpointDeliveries` (`src/services/assignment-delivery.ts`)
  recebe `now` e devolve `push: null` para um ponto com `at > now`. Os três
  chamadores em `team.service.ts` (`listWithDeliveries`, `summary` e
  `toMine`, que serve o `findMine`) passam o relógio. Web, API e CLI leem a
  mesma coisa; a web já filtrava por data e não mudou.
- CLI (`cli/codehood/cli/assignment.py`): `clone --checkpoint <futuro>` sai
  com erro ("no commit is fixed yet") antes de baixar qualquer coisa, e
  `status` mostra "not yet" na coluna de um ponto que ainda não chegou.

Testes: dois casos novos em `test/assignment-delivery.spec.ts` (unit), o caso
`typer` de `test/api-assignment.spec.ts` agora espera `push: null` (e2e), e
`test_a_checkpoint_still_to_come_is_an_error` e
`test_status_says_not_yet_for_a_checkpoint_still_to_come` em
`cli/tests/test_cli_assignment.py`. As datas dos pontos de controle dos testes
da CLI que existiam (dezembro de 2026, ainda no futuro) foram para 2025.
Também rodei `test/stories/student-assignments.test.ts` e
`instructor-assignments.test.ts` (e2e), verdes.
