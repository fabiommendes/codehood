---
type: issue
status: backlog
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
