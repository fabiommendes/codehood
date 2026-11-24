---
type: issue
status: review
tags: [exams, grading]
kind: bug
priority: low
created: 2026-11-17
---

# Contadores de tentativas contam a tentativa vazia

A [tentativa vazia](../../GLOSSARY.md) (criada pelo professor ao ajustar a nota
ou dar nota a uma questão em branco de quem não fez a prova) é uma `Response`
fechada, sem envios e com `createdBy`. Os contadores que não passam por
`question-stats.ts` a contam como entrega real.

## Onde

- `src/services/instructor-home.ts`: `submitted` (provas em andamento) e
  `attempts` em `toRelease` contam a tentativa vazia, porque ela está
  "finalizada" para `isFinished`.
- Outros contadores de "N tentativas" nas listas de provas que somem
  `Response` sem olhar `createdBy`.

`questionStats` e os grupos da correção já filtram (achado 12 da spec
`dev/specs/to-review/correcao-objetivas-e-ajustes-de-nota.md`).

## Efeito

O painel do professor mostra uma entrega a mais que o número de alunos que
fizeram a prova. Só aparece depois que o professor cria a tentativa vazia.

## Correção sugerida

Excluir `createdBy` não nulo sem submissão do aluno nesses contadores, com o
mesmo critério de `question-stats.ts`.

## Implementação

`isEmptyAttempt` (`src/services/exam-state.ts`) reconhece a tentativa vazia:
`createdBy` preenchido e nenhuma submissão do aluno (as que o professor criou,
como a nota numa questão em branco, não contam). É o critério de
`attemptRoster` em `grading.ts`, olhando o autor de cada submissão em vez da
contagem de questões respondidas.

`instructorHome` deixa a tentativa vazia fora de `submitted` em
`inProgress` e de `attempts` em `toRelease`. Uma prova cujas únicas
tentativas são vazias continua em `toRelease` (há nota a liberar), com 0
tentativas. A busca por outros contadores de "N tentativas" nas listas de provas
não achou nenhum além desses dois.

Testes em `test/instructor-home.spec.ts`: a tentativa vazia fica fora dos
dois contadores, e uma tentativa criada pelo professor com submissão do aluno
continua contando.
