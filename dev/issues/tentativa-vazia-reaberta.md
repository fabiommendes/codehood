---
type: issue
status: backlog
tags: [exams, grading]
kind: bug
priority: low
created: 2026-11-23
creator: claude
---

# Tentativa vazia reaberta fica fora das estatísticas e bloqueia a resposta do aluno

A [tentativa vazia](../../GLOSSARY.md) supõe que o aluno nunca responde nela.
`Response.createdById` nunca é limpo, e uma reposição com `ExamException` não
foi prevista:

- `src/services/question-stats.ts` (`measuredAttempts`) descarta toda
  `Response` com `createdBy`, mesmo depois que o aluno responder.
- `src/services/grading.ts` (`attemptRows`) já decide por `answered === 0`,
  então as duas regras divergem.
- `response.create` do aluno (`src/db/services/response.service.ts`) insere
  uma linha nova e colide com a unicidade (autor, prova, slot) enquanto a
  tentativa vazia existir. Ela só pode ser apagada com o ajuste revogado.

Conclusão por leitura do código; não reproduzido.

## A decidir

Se a reposição reaproveita a tentativa vazia (limpando `createdById` no
primeiro envio do aluno) ou se o ajuste precisa ser revogado antes. Em
qualquer caso, as estatísticas devem decidir pela existência de envios, como
`attemptRows`.

Relacionada: `contadores-contam-tentativa-vazia.md`. Achado na revisão de
`correcao-objetivas-e-ajustes-de-nota` (2026-11-23).
