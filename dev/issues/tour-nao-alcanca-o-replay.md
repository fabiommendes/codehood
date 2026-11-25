---
type: issue
status: review
tags: [tour, replay, seed]
kind: bug
priority: low
created: 2026-11-24
creator: claude
---

# O tour não alcança a página de replay

`pnpm run test:tour` sai com 1 na main porque nenhum papel alcança a rota
`/[discipline]/[course]/exams/[slug]/replay/[attempt]/[question]` (página de
replay, commits f809b8b6 e d877e853).

A página da tentativa já liga para o replay: `AnswerEditSummary` mostra o botão
"replay" em cada resposta que tem histórico de edição, e o seed tem histórico em
`test-02` (hopper, hamilton, liskov) e em `test-03` (hopper). O que falta é
orçamento: o tour abre até 2 URLs por rota e papel, e as duas primeiras páginas
de tentativa que o professor encontra, pelo boletim, são
`quiz-01/attempts/liskov` e `test-01/attempts/liskov`, que não têm histórico.
Então o link para o replay nunca aparece numa página visitada.

## O que fazer

- Fazer o professor começar o tour numa tentativa com histórico de edição.

## Implementação

`test/tour/starts.ts` ganhou `attemptWithHistoryUrl()`: a página de tentativa
da primeira resposta de um exame não-PRACTICE do curso da `ada` que tem histórico
gravado (hoje `test-02/attempts/hopper`). Ela entra nas URLs iniciais do
professor. Como a URL inicial gasta uma vaga da rota, `TOUR_ROUTE_LIMITS` em
`test/tour/config.ts` sobe a rota `attempts/[username]` para 3, e o tour segue
abrindo outras duas tentativas. Nenhuma rota foi para `TOUR_SKIPPED`.

Teste de regressão: `test/tour-starts.spec.ts` (unit) confere que as URLs
iniciais do professor têm uma página de tentativa e que o resumo do histórico
dessa tentativa tem uma resposta com edições, que é o que faz a página mostrar o
link para o replay.

Testado também: `pnpm run test:tour` sai com 0, com 250 páginas, "0 components
never rendered", e o professor abre `test-02/attempts/hopper` e quatro URLs de
replay (`prolog-caso-base` e `js-double-it`, com e sem `?present=1`), todas 200.
