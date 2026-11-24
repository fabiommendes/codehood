---
type: issue
status: backlog
tags: [exams, performance]
kind: bug
priority: medium
created: 2026-11-23
creator: claude
---

# `db.examQuestion` roda leituras em transação

A spec do grant pedia `forAttempt`, `reviews` e `titles`
(`src/db/services/exam-question.service.ts`) como leituras com
`transaction: false`, como manda a RFC `como-criar-e-escrever-um-service.md`
para toda leitura. Nenhuma das três declara a opção: cada carga da página da
prova e cada `GET .../exam/{slug}/questions` abre uma transação, e
`load-student-home.ts` chama `titles` uma vez por prova com revisão resolvida.

Não basta acrescentar a flag: `issueExamGrant` escreve no congelamento
preguiçoso das versões (R9 da spec do grant), e fora de transação essa escrita
deixa de ser atômica. `exam.questionAttachment` já chama o grant fora de
transação hoje.

## A decidir

Onde fica o congelamento preguiçoso: numa escrita própria, curta, antes da
leitura (e a leitura sai da transação), ou só nos pontos de escrita que já
congelam (`response.create`, `exam.close`, `releaseGrades`).

Relacionada: `custo-por-requisicao-na-prova.md`. Achado na revisão de
`grant-de-leitura-de-questoes` (2026-11-23).
