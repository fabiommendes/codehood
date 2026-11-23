---
type: issue
status: todo
tags: [tests, flaky]
kind: bug
priority: low
created: 2026-11-23
creator: claude
---

# `exam-exception-enforcement.spec.ts` falha de vez em quando na suíte unit

## Problema

Em 2026-11-23, três rodadas de `pnpm run test:unit` falharam com um único
teste vermelho, cada vez num teste diferente de
`test/exam-exception-enforcement.spec.ts` (linhas 167, 323 e 342). Na 342,
`submissions` tinha 2 itens em vez de 1. O arquivo sozinho passa (13/13)
sempre. Na rodada da 342 o log mostrou `EISDIR` no registro de autosaves
(`AUTOSAVE_ROOT`), o que sugere dois workers escrevendo no mesmo diretório ou
um caminho de registro que colide entre specs.

## Para investigar

- Se `AUTOSAVE_ROOT` é separado por worker na suíte unit.
- Se o teste depende de relógio (janela da exceção) e a carga empurra o
  instante para fora dela.
