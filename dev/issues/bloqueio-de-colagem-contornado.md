---
type: issue
status: backlog
tags: [exams, clipboard]
kind: bug
priority: medium
created: 2026-11-23
creator: claude
---

# Colagem bloqueada é contornada por arrastar e soltar no campo de resposta

Com `blockPaste`, `ExamAttempt.tsx` e `QuestionFrame.tsx` ouvem só `copy` e
`paste`. Não há handler de `drop`: texto arrastado de outra janela para o
textarea ou o CodeMirror entra sem toast e sem evento `paste`. A spec falava
só de `paste`, então a lacuna é dela.

`copiar-e-colar-injecao-no-mdq.md` (item 2) trata do arrastar para fora, não
do soltar para dentro.

## Junto

- Cópia fora das questões (preâmbulo, descrição, anexos da prova) não gera
  evento, não recebe injeção e não é barrada por `blockCopy`. O listener fica
  só no corpo de cada `QuestionFrame`, e `source: "other"` nunca é emitido.
- Cópia com seleção vazia no enunciado sobrescreve a área de transferência
  com `""` (`injectedCopyText("")` mais `preventDefault`).
- A história de bloqueio de colagem (`test/stories/student-exams.test.ts`)
  só cola em resposta curta. Acrescentar um passo com questão de código
  (CodeMirror).

Achado na revisão de `telemetria-e-copiar-colar` (2026-11-23).
