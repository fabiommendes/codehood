---
type: issue
status: review
tags: [assignments, git]
kind: bug
priority: low
created: 2026-11-24
creator: claude
---

# Teto de operações git por token deixa um aluno ocupar os 4 slots do servidor

O teto é de 4 operações git simultâneas no servidor e 1 por chave, e a chave
é o token (`src/services/git/bare.ts`, `src/pages/git/[token]/[...rest].ts`).
Um aluno tem um token por trabalho, mais o temporário de cada um. Com dois
trabalhos ele ocupa os 4 slots com `upload-pack` de corpo que não termina,
60 s por vez, repetindo, e clone e push da instância inteira respondem 429,
inclusive perto do prazo. O ADR 0021 aceita o teto, mas não considera a
multiplicação de tokens por usuário.

## Correção

Chave por usuário em vez de token, ou reservar slots por origem.

Achado na revisão de `trabalhos-com-repositorio` (2026-11-23).

## Implementação

A chave do teto na rota `/git/<token>/...` passou a ser `user:<username>` do
membro dono do token (`src/pages/git/[token]/[...rest].ts`), então o token de
cada trabalho e o temporário dividem uma única vaga por aluno. A rota do
professor continua com a chave da API. O ADR 0021 foi atualizado.

Teste: `test/git-team.spec.ts` › "the temporary token shares the student's
slot, and another student's token passes" segura um `upload-pack` com o token
do trabalho e espera 429 no token temporário do mesmo aluno e 200 no de outro
aluno. Falha com a chave antiga (token) e passa com a nova.
