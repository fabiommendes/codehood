---
type: issue
status: backlog
tags: [lint, tests, urls]
kind: task
priority: low
created: 2026-11-30
creator: claude
---

# Pendências pequenas de guardas de lint e de URLs nos specs

Sobras de duas issues fechadas em 2026-11-30.

## `courseHref` nos specs (de `curso-passado-duas-vezes-as-ilhas`, commit 9652ba51)

A segunda parte da issue não foi feita: `courseHref(ref)` (`src/urls/index.ts`)
pode dar lugar a `urls.course(ref).index()` em ~20 specs de `test/` (inclusive
`test/course-url.spec.ts`). `ExamStudentView.astro` ainda recebe `discipline`,
`course` e `courseRef` e só usa os dois primeiros em `examAttachmentUrl`.

## Guardas de leitura de questão (de `guardas-de-leitura-de-questao-textuais`, commit 24b33d8b)

- K1 (`tools/lint/question-content.grit`, `latest: $_`) não pega a propriedade
  abreviada (`select: { latest }`) nem a chave entre aspas (`"latest": true`),
  e esse limite não está escrito no plugin.
- K1 também casa anotações de tipo: `interface T { latest: string }` fora dos
  arquivos isentos falha o lint com uma mensagem sobre conteúdo de questão.
- K3 (`tools/lint/exam-questions-import.grit`) não pega `require(...)` nem
  `import()` com template literal.
- A exceção de `src/db/services/attachment.service.ts` no `biome.json` desliga o
  plugin inteiro para o arquivo, não só `latest:`.
