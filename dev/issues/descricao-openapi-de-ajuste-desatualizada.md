---
type: issue
status: review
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

## Implementação

- `src/api/index.ts`: a descrição agora diz que o aluno sem tentativa ganha
  uma tentativa vazia quando a prova já está fechada para ele, e lista os 400
  por campo: `usernames` (prova ainda aberta para o aluno, sem matrícula
  ativa, aluno repetido, `SET` ativo ou ajuste ativo na mesma questão),
  `exam` (prova `PRACTICE`), `question` (questão fora da prova), `op`
  (operação diferente de `FACTOR` numa questão) e `value`.
- `test/exam-adjustment-service.spec.ts`: o teste virou "while the exam is
  open, a student without an attempt refuses the whole batch and writes
  nothing". Teste novo confere que a descrição gerada fala da tentativa vazia
  e não diz mais "without a real attempt".
- Snapshot da CLI regerado com `pnpm run openapi:cli`.
- Testado com `test/exam-adjustment-service.spec.ts` e
  `test/openapi-snapshot.spec.ts` (unit).

**Revisão.** A revisão achou que a descrição prometia 400 para qualquer aluno
com `SET` ativo, mas `attemptsOf` (`exam-adjustment.service.ts`) só recusa outro
`SET` no total (um `OFFSET`/`FACTOR` ao lado do `SET` é criado); e que "não
matriculado" e "prova ainda aberta" só valem para aluno sem tentativa, com
`draft` e `upcoming` também recusados. Corrigido o texto em `src/api/index.ts`
(e o snapshot `cli/resources/openapi/codehood.json`, regerado; só a descrição
mudou): sem tentativa, não matriculado ou prova não encerrada (rascunho, por
abrir ou aberta) dá 400; `SET` ativo só quando `op` é `SET`; ajuste ativo na
questão só quando `question` vem. Teste novo em
`test/exam-adjustment-service.spec.ts` confere a frase condicionada; o
comportamento já é coberto por "any number of FACTOR and OFFSET on the exam
total, next to one SET".
