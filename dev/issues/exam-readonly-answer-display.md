---
type: issue
status: review
tags: [exam-page, tests, mdq-js]
relatedTo: [exam-attempt, question-views]
kind: task
priority: low
created: 2026-09-28
creator: Fábio Macêdo Mendes
---

# Salvar e restaurar respostas só é testado para multiple choice e short answer

## Contexto

O passo "answers save as they change and survive a reload" de
`test/stories/student-exams.test.ts:161` responde, recarrega e confere a
resposta restaurada de uma questão multiple-choice e de uma short-answer
(`test/stories/student-exams.test.ts:176-177`). Os outros tipos que as views do
mdq-js renderizam na página da prova não têm esse teste: multiple selection,
true/false, numeric, essay, fill-in e ordering.

## Requisitos

- R1. Cobrir salvar e restaurar para cada tipo que falta.
  Aceitação: para cada tipo, o teste responde, espera a submissão gravada,
  recarrega a página e confere que a view mostra a mesma resposta.

## Implementação

Só teste, nenhum defeito apareceu. `test/exam-attempt-saving.spec.ts` (e2e),
"an answer of every typed and objective kind is saved and comes back after a
reload": uma prova com multiple selection, true/false, fill-in (com lacunas de
escolha, numérica e curta), ordering, essay e numeric. O teste responde cada
uma, espera o payload gravado (comparado com o formato do mdq, por exemplo
`{"tcp-order": true, "udp-guarantee": false}`), recarrega a página e confere o
que cada view mostra: caixas marcadas, `aria-checked` das afirmações, o texto
da lacuna de escolha, os valores das caixas, e a lista de ordenação igual à de
antes da recarga (ordem, recuo e a linha deixada de fora). Multiple choice e
short answer continuam no passo da história em `student-exams.test.ts`.
