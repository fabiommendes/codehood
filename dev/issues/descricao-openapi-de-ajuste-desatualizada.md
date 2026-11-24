---
type: issue
status: backlog
tags: [api, grading, docs]
kind: bug
priority: low
created: 2026-11-23
creator: claude
---

# Descrição OpenAPI de `examAdjustmentCreate` diz que aluno sem tentativa é recusado

A descrição do `POST .../adjustment` (`src/api/index.ts`) diz que "a student
without a real attempt" é um 400 em `usernames`. Desde a tentativa vazia,
`attemptOrEmpty` (`src/db/empty-attempt.ts`) cria uma tentativa para esse
aluno; o 400 só vale para aluno não matriculado ou prova aberta ou por abrir.
O texto errado está também no snapshot da CLI
(`cli/resources/openapi/codehood.json`), e o título do teste em
`test/exam-adjustment-service.spec.ts` tem a mesma imprecisão.

## Correção

Corrigir o texto, renomear o teste e rodar `pnpm run openapi:cli`.

Achado na revisão de `sancao-de-nota` (2026-11-23).
