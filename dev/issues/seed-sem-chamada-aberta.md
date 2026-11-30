---
type: issue
status: review
tags: [seed, attendance, check-in]
kind: enhancement
priority: low
created: 2026-11-18
creator: claude
---

# O seed não tem chamada aberta, e o check-in com sucesso nunca aparece

O tour das telas (`pnpm run test:tour`) lista dois componentes que nenhuma
página renderiza com os dados do seed:

- `src/components/check-in/AttendanceResult.astro`: a presença registrada,
  depois de um código aceito em `/check-in` ou em `/c/<rollCallId>/<code>`;
- `src/components/check-in/SignUpForm.astro`: o cadastro de quem chega sem
  conta por uma chamada que vale como convite (`actsAsInvite`).

As duas telas só existem enquanto uma chamada está aberta. O seed
(`seedRollCall` em `src/db/bootstrap.ts`) fecha cada chamada 15 minutos depois
do início do encontro (`closesAt: at(15)`), e os encontros semeados são todos
passados, salvo o "Office hours" de hoje às 22h, que ainda não tem chamada.
Então, no dev e no tour, todo código é recusado com "This roll call is closed".

## O que fazer

- Semear uma chamada aberta no momento do seed: a do encontro de hoje, aberta
  e com `closesAt` algumas horas à frente, com `actsAsInvite: true` para que o
  cadastro também apareça.
- Conferir no tour que `AttendanceResult` (aluno com o código certo) e
  `SignUpForm` (visitante com o código certo) passam a ser renderizados. As URLs
  com o código da vez já são geradas em `test/tour/starts.ts` (`rollCallUrl`),
  que escolhe a chamada que fecha por último.

## Implementação

`seedRollCalls` (`src/db/bootstrap.ts`) abre uma chamada no "Office hours"
de hoje, com `actsAsInvite: true` e `closesAt` 6 horas depois do seed. Esse
encontro sai da lista dos encontros passados que recebem chamada fechada, para
que o seed rodado depois das 22h não feche a chamada dele. Se o período do curso
não tiver semana hoje, o encontro não existe e nenhuma chamada é aberta, como
antes.

Como a chamada aberta é a que fecha por último, `rollCallUrl` em
`test/tour/starts.ts` passa a usá-la sem mudança.

Teste de regressão: `test/seed-states.spec.ts` confere que a única chamada
aberta do seed é a do `office-hours`, que ela convida e que é a que fecha por
último. Sem a mudança no seed, o teste falha.

Testado também:

- specs de chamada e presença por arquivo (`roll-call-*`, `api-roll-call`,
  `attendance-csv`, `pending-check-in`, `instructor-home`, `grades-page`,
  `course-schedule*`, `stories/student-attendance`,
  `stories/instructor-attendance`, entre outros): 113 unit e 56 e2e passam. A
  única falha, `url-registry.spec.ts` (um `<a>` em
  `src/components/ui/TitleNav.tsx`), já existe na main e não tem relação.
- `pnpm run test:tour`: "0 components never rendered". O aluno vê
  "present!" em `/c/<id>/<code>` e o visitante vê o cadastro. O tour ainda sai
  com 1 por uma rota que nenhum papel alcança
  (`exams/[slug]/replay/[attempt]/[question]`), que também já está assim na
  main.

### Chamada aberta em qualquer dia (2026-11-30)

A chamada aberta só existia quando o curso tinha "Office hours" no dia do
seed, então em muitos dias o dev ficava sem nenhuma. Agora
`openRollCallMeeting` (`src/db/bootstrap.ts`) escolhe a primeira aula de hoje
de qualquer tipo, menos cancelada (o feriado passou a aceitar chamada, ver
`chamada-aberta-sempre-aceita-check-in.md`); sem aula hoje, a aula passada mais
recente; e, se o período ainda não começou, a próxima. As três aulas com chamada
fechada fixa (semanas 1 a 3) ficam de fora. A chamada continua convidando e
fechando 6 horas depois do seed, então segue sendo a que fecha por último e
`rollCallUrl` em `test/tour/starts.ts` não muda. `test/seed-states.spec.ts`
confere que a única chamada aberta é a da primeira aula de hoje, ou a da aula
passada mais recente.
