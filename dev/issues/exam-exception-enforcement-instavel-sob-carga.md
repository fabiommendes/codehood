---
type: issue
status: review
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

## Implementação

A causa não era o disco nem o relógio. `setup()` criava a questão com
`persistedQuestionFactory` sem fixar o tipo, e o tipo sai de um ciclo
(`TYPES[sequence % 10]` em `src/mdq/factory.ts`) compartilhado por todos os
specs do mesmo worker. Rodando sozinho, o arquivo sempre pegava o mesmo tipo;
na suíte, o tipo dependia de quantas questões os specs anteriores do worker
tinham criado. Com uma questão objetiva, fechar a tentativa corrige a resposta
(`gradeOnClose`, e resposta em branco vale 0 em qualquer tipo menos `code`),
a submissão vira `GRADED_AUTOMATICALLY` e o save seguinte cria uma segunda
linha em vez de reescrever: os "2 itens em vez de 1" da linha 342. Com
`upload`, o autosave nunca é reescrito: a falha da linha 167.

Reproduzido avançando o ciclo antes do arquivo (`questionFactory.buildList(n)`):
9 de 10 deslocamentos falhavam, sempre com `GRADED_AUTOMATICALLY` na primeira
submissão.

O `EISDIR` era do próprio teste de `test/response-service.spec.ts` que cria
um diretório no caminho do log de propósito. `AUTOSAVE_ROOT` é separado por
worker e o `id` do exame é `AUTOINCREMENT`, então o diretório não colide com
outro exame do worker; mesmo assim o teste agora o remove no `finally`.

Mudanças:

- `test/exam-exception-enforcement.spec.ts`: a questão é `essay` fixo e as
  respostas mandam texto (não `null`), que só o professor corrige.
- Teste de regressão no mesmo arquivo: dá uma volta no ciclo do factory e,
  para cada tipo que viria a seguir, confere que a tentativa fechada guarda uma
  só submissão `PENDING_GRADE`. Sem o tipo fixo, falha.
- `test/response-service.spec.ts`: remove o diretório que bloqueia o log.

Testado: o arquivo com o ciclo deslocado em 0, 1, 3, 4 e 7 (14/14 em todos);
sem o tipo fixo, 6 falhas; `exam-exception-enforcement` e `response-service`
juntos, 51/51.
