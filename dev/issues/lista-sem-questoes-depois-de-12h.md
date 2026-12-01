---
type: issue
status: backlog
tags: [exams, practice]
kind: bug
priority: high
created: 2026-11-23
creator: claude
---

# Lista (PRACTICE) fica sem questões 12 h depois da última sessão

O grant de uma prova `PRACTICE` só enxerga a tentativa aberta dentro de
`PRACTICE_SESSION_WINDOW_MS` (12 h; `pickAttempt` em
`src/db/services/exam-questions.ts`). A página
(`src/loaders/load-student-exam.ts`) lê a tentativa mais recente de qualquer
idade e calcula o estado por ela. Essa tentativa segue `in-progress`, porque
lista não tem prazo.

Doze horas depois de abrir a sessão, o estado é `in-progress`,
`db.examQuestion.forAttempt` devolve `null` e `ExamAttempt` renderiza zero
questões. Sem questão na tela não há envio, e a sessão nova (que nasce no
envio, em `response.service.ts`) nunca é criada: a lista fica inutilizável
para o aluno. Antes do grant as questões apareciam porque a prova estava
aberta, e o envio abria a sessão nova.

Sonda no `dev.db` (`student` em `practice`): agora `grant=answer`, 7
questões; com `now + 13h`, `grant=null`, `pageState=in-progress`.

`studentViews` (`src/db/services/grading-job.service.ts`) tem a mesma causa:
o relatório de envios de uma sessão antiga some.

## Correção

A página e o grant precisam escolher a mesma tentativa. Ou a página trata a
sessão vencida como "sem tentativa" (e o grant de `can-start` mostra as
questões), ou o grant aceita a sessão mais recente. Cobrir com um teste da
página, não só do grant (G12(c) da spec cobre só o grant).

Vizinha de `nova-tentativa-apos-entregar-lista.md`, que não cobre este caso.
Achado na revisão de `grant-de-leitura-de-questoes` (2026-11-23).
