---
type: issue
status: review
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

## Implementação

- `drop`: `QuestionFrame` ouve `drop` na captura, junto de `copy` e
  `paste`. Em `onClipboard` (`ExamAttempt.tsx`), um `drop` num campo de
  resposta é tratado como colagem: com `blockPaste` é cancelado antes de chegar
  ao textarea ou ao CodeMirror, mostra o aviso de colagem e entra na telemetria
  como `paste`. Vale também para texto arrastado do próprio enunciado, que
  seria uma cópia por outro caminho, e para mover texto dentro da resposta.
- Seleção vazia: uma cópia sem texto selecionado no enunciado sai antes de
  mexer no evento, sem `preventDefault`, sem aviso e sem registro. Quando
  `injectedCopyText` devolve `""` (seleção só de espaços), a cópia também fica
  com o navegador.
- A cópia fora das questões (`source: "other"`) virou
  `copia-fora-das-questoes-sem-regra.md`.

Testes, em `test/stories/student-exams.test.ts` (e2e):

- "student: answer an exam that blocks copying and pasting" ganhou uma questão
  de código (CodeMirror) e dois passos: colar no editor é recusado e o editor
  mantém o template; soltar texto (`dropInto`, em `clipboard-support.ts`) no
  textarea e no editor mostra o aviso e não muda nada. Sem o conserto, o passo
  do `drop` falha (nenhum aviso).
- "student: copy a question from an exam" ganhou um passo que dispara `copy`
  com a seleção vazia e confere que o evento não foi cancelado e a área de
  transferência ficou como estava. Sem o conserto: `prevented: true`, texto `""`.
  O Chromium não envia `copy` com a seleção vazia pelo teclado, então o
  passo dispara o evento direto.

**Revisão.** A revisão achou que, com `blockPaste`, arrastar um arquivo para o
seletor (`input type="file"`) de uma questão de upload caía no ramo de colagem:
`ANSWER_CONTROLS` inclui qualquer `input`, o `drop` era cancelado, o arquivo não
entrava, aparecia o aviso de colagem e a telemetria ganhava uma colagem de 0
caracteres. Corrigido em `onClipboard`: só um `drop` que traz texto conta como
colagem; o que cai num `input[type=file]` ou não traz `text/plain` passa
direto. Teste novo em `test/stories/student-exams.test.ts` ("drop a file on an
upload question of an exam that blocks pasting"), que falhava com o `drop`
cancelado.
