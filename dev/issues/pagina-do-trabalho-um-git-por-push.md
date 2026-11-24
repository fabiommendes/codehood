---
type: issue
status: backlog
tags: [assignments, git, performance]
kind: bug
priority: medium
created: 2026-11-24
creator: claude
---

# Página do trabalho dispara um processo git por push, fora do teto e do timeout

A página do aluno (`src/pages/[discipline]/[course]/assignments/[slug].astro`)
chama `pushViews` (`src/utils/assignment-view.ts`), que dispara um
`git log --no-walk` por push em `Promise.all`, via `runGit` (`commitSubjects`
em `src/services/git/bare.ts`). `runGit` não passa pelo teto de 4 operações
nem pelo tempo máximo de 60 s que o ADR 0021 promete para cada chamada do
binário, e `toMine` devolve todos os pushes da equipe, sem limite. Uma equipe
com 1000 pushes (um script faz isso) gera 1000 processos git simultâneos a
cada carga da página, por qualquer membro. `readMain` e `listPaths` também
passam por `runGit` sem teto nem timeout.

O ADR também lista só `rev-parse`, `ls-tree`, `cat-file` e `rev-list` como
leitura, e IO de git em `src/utils/` foge do layout do `AGENTS.md`.

## Correção

- Ler os assuntos num só processo (`git cat-file --batch` ou
  `git log --no-walk --stdin`), dentro de `src/services/git/`.
- Timeout em `runGit`, e as leituras sob o mesmo teto das operações.
- Paginar o histórico de pushes (ver `listas-sem-paginacao.md`).

Achado na revisão de `trabalhos-com-repositorio` (2026-11-23).
