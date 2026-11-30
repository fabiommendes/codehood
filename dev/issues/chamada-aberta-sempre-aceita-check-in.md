---
type: issue
status: review
tags: [roll-call, attendance]
kind: enhancement
priority: medium
created: 2026-11-30
creator: claude
---

# Chamada aberta sempre aceita check-in, e feriado pode ter chamada

Regras decididas pelo humano:

1. **Enquanto a chamada estiver aberta, o aluno sempre vê o botão de
   registrar presença.** Vale em todo lugar onde o app oferece o check-in, e
   vale mesmo quando o aluno já tem falta registrada naquela aula, ou quando a
   aula não é hoje (chamada aberta para uma reposição, ou aberta com atraso).
   O servidor aceita o check-in nesses casos também. Continuam valendo as
   proteções de código, de dispositivo, de matrícula e de `closesAt`. Um
   check-in repetido de quem já está presente não muda nada.
2. **O professor pode abrir chamada numa aula marcada como feriado.** O
   feriado pode estar cadastrado errado, ou a aula pode ter sido remarcada
   para esse dia. O diálogo de abrir chamada avisa que a aula está marcada como
   feriado e deixa o professor confirmar. Aula cancelada continua sem chamada.
3. **O seed sempre deixa uma chamada aberta no dev**, na primeira aula de hoje
   de qualquer tipo, ou na aula passada mais recente quando hoje não tem aula
   (ver `seed-sem-chamada-aberta.md`).

## Implementação

**O que é "falta registrada".** No modelo, falta é a ausência de uma linha de
`Attendance` (`prisma/schema.prisma`: "Absence is the lack of a row"). Toda
linha, `CODE` ou `MANUAL` (com nota, como "atestado"), é presença. A falta
aparece como `absent` no relatório (`courseAttendance`) e como o selo
"Ausente" na agenda, assim que a aula tem chamada e o aluno não tem linha;
desmarcar o aluno na página da chamada apaga a linha.

**Servidor (regra 1).** `checkIn` em `src/db/services/roll-call.service.ts`
já só olhava o código, a janela (`closesAt`), a matrícula e a desistência:
não há checagem de data nem de falta anterior, e `markPresent` cria a linha
que faltava. Nada mudou no caminho, só o comentário, que agora diz isso. Testes
novos em `test/roll-call-check-in.spec.ts`: T4-13b (aluno marcado e depois
desmarcado à mão, com a chamada fechada, aparece `absent`; a chamada reabre e
o check-in é aceito e vira `present`) e T4-13c (chamada aberta de aula de
outro dia aceita o código digitado).

**Interface (regra 1).** O check-in era oferecido só na página da turma
("Check in" com qualquer chamada aberta, o que já valia para outro dia e para
quem tinha falta). Agora também:

- na agenda da turma e na semana atual da página da turma
  (`ScheduleWeek.astro`), a aula com chamada aberta e sem presença do aluno
  mostra o link "Check in" no lugar do selo "Ausente". As chaves vêm de
  `pendingCheckIns` em `src/services/roll-call-window.ts`;
- na home do aluno (`src/pages/home.astro`, dados em
  `src/utils/load-student-home.ts`), uma seção "Chamada aberta" lista cada
  turma com chamada aberta sem presença do aluno, com o link "Check in",
  qualquer que seja o dia da aula.

O banner de `pending-check-in` é o cookie assinado do fluxo de login pelo QR,
não um botão; não precisou mudar.

**Feriado (regra 2).** `create` só recusa `CANCELLED`; a mensagem
`errors_holiday_has_no_roll_call` saiu dos dois idiomas.
`OpenRollCallDialog` ganhou a prop `holiday`, que mostra o aviso
`attendance_open_holiday` (en, pt-BR). A agenda (`ScheduleWeek.astro`) e a
lista "Hoje" da home do professor oferecem abrir a chamada em aula que não seja
cancelada, com o aviso quando é feriado. O banner "acontecendo agora" da página
da turma continua só para aula normal, para não oferecer chamada em todo
feriado.

**Cancelada.** Continua recusada com `InvalidData`: aula cancelada não
acontece, e quem quer dar a aula muda o tipo dela. Não é o mesmo caso do
feriado, que é uma marca do calendário que pode estar errada.

**Contagem de presença.** O relatório (`courseAttendance`), a página de
presença, o CSV (`attendanceCsvRows`), a coluna de presença das notas e a
página da turma contam toda aula que tem chamada, de qualquer tipo. Um feriado
com chamada conta como aula, sem mudança. Só o contador "aulas dadas" no topo
da agenda (`isMeeting`, que conta só `REGULAR`) não inclui esse feriado; é
cosmético e ficou como está.

**Seed (regra 3).** Ver `seed-sem-chamada-aberta.md`.

Testes: `test/roll-call-service.spec.ts` (T3-02 cancelada recusada, T3-02b
feriado aceito e contado no relatório), `test/roll-call-check-in.spec.ts`
(T4-13b, T4-13c), as histórias "student: Check in while the roll call is open,
after an absence and on another day" (`test/stories/student-attendance.test.ts`)
e "instructor: Open the roll call of a meeting marked as a holiday"
(`test/stories/instructor-attendance.test.ts`), e `test/seed-states.spec.ts`.
