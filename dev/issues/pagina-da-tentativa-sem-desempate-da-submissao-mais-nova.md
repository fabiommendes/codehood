---
type: issue
status: review
tags: [exams, grading]
kind: bug
priority: low
created: 2026-11-23
creator: claude
---

# Página da tentativa escolhe a submissão mais nova sem o desempate por `id`

`src/pages/[discipline]/[course]/exams/[slug]/attempts/[username].astro`
escolhe a submissão que conta de cada questão comparando só `createdAt`
(`submission.createdAt > newest.createdAt`). A regra do projeto para "mais
nova" é `isNewerSubmission` (`src/services/exam-result.ts`), que desempata
pelo maior `id`.

Com duas submissões no mesmo milissegundo (um `SUBMIT` e um autosave, por
exemplo), a listagem chega em ordem crescente e a página fica com a de menor
`id`, enquanto `examResult` e a listagem de respostas usam a de maior. A
página pode então mostrar uma resposta diferente da que foi corrigida.

## Correção

Trocar a comparação por `isNewerSubmission`, com um teste que crie duas
submissões com o mesmo `createdAt`.

Achado na revisão de `listagens-sem-historico-de-autosave` (2026-11-23).

## Implementação

A escolha da submissão que conta saiu de `outcomeOf` para
`countingSubmission` em `src/services/exam-result.ts`, que usa
`isNewerSubmission`. `examResult` e a página da tentativa
(`attempts/[username].astro`) chamam a mesma função, então empatam do mesmo
jeito, pelo maior `id`.

Teste em `test/exam-result.spec.ts`: duas submissões da mesma questão com o
mesmo `createdAt`, em ordem crescente e decrescente de `id`; vence sempre a
de maior `id`.
