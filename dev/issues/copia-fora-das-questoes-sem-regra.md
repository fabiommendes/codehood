---
type: issue
status: backlog
tags: [exams, clipboard, telemetry]
kind: bug
priority: low
created: 2026-11-24
creator: claude
---

# Cópia fora das questões escapa do bloqueio, da injeção e da telemetria

Separado de `bloqueio-de-colagem-contornado.md`.

Na página da prova, o listener de `copy` fica no corpo de cada
`QuestionFrame` (`src/components/exam/QuestionFrame.tsx`). O texto que está
fora de um quadro de questão (o preâmbulo e a descrição da prova, os anexos da
prova) não passa por `onClipboard` em `ExamAttempt.tsx`:

- com `blockCopy`, a cópia não é barrada nem mostra o aviso;
- sem bloqueio, o texto vai para a área de transferência sem as frases de
  aviso;
- nenhum evento entra na telemetria. O schema já aceita `source: "other"`
  (`src/core/schemas/attempt-event.ts`), mas nada o emite.

## Direção

Um listener de `copy` na raiz da ilha (ou no `document`, enquanto a tentativa
estiver em andamento) para o que não veio de um quadro de questão. Ele aplica
`blockCopy` e registra `source: "other"` sem questão. Falta decidir:

- se a injeção vale para esse texto, e com qual marcador, já que o marcador
  é por questão;
- se a descrição da prova (renderizada fora da ilha, em
  `ExamStudentView.astro`) entra no mesmo listener;
- como o evento sem questão aparece na correção (`ClipboardEvents.astro` lista
  por questão).
