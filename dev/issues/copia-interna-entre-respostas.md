---
type: issue
status: review
tags: [exam, integrity, clipboard]
kind: enhancement
priority: medium
created: 2026-11-30
creator: claude
relatedTo: [bloqueio-de-colagem-contornado, copia-fora-das-questoes-sem-regra]
---

# Copiar e colar entre as próprias respostas numa prova que bloqueia colagem

Com `blockPaste`, o estudante não conseguia mover texto dentro das próprias
respostas: Ctrl+X seguido de Ctrl+V (ou copiar e colar um trecho da própria
resposta) era recusado como colagem de fora, e arrastar texto dentro da caixa
de resposta também. São edições legítimas.

## Regra (decidida pelo humano)

- Quando o estudante copia ou recorta texto **de uma caixa de resposta** da
  prova (qualquer campo de resposta da mesma página de tentativa: textarea,
  inputs, CodeMirror), a página guarda essa string numa lista de permitidas.
  A lista é da página: fica só em memória, não é persistida.
- Uma colagem (ou um soltar) depois, cujo texto é **igual** a uma string
  guardada, é aceita como cópia interna. Qualquer outra colagem continua
  bloqueada: conteúdo de fora da página ou do enunciado.
- Copiar e recortar de uma caixa de resposta é permitido mesmo com
  `blockCopy`, que trata do enunciado. A cópia do enunciado continua
  bloqueada.
- Arrastar uma seleção dentro de uma caixa de resposta, ou de uma para outra:
  o texto arrastado saiu de uma resposta, então é aceito. O início do arraste
  (`dragstart`) é guardado do mesmo jeito que a cópia.
- Telemetria: cópias e colagens continuam registradas, e as internas são
  marcadas, para a linha do tempo do professor separar uma das outras.

## Implementação

**Lista de permitidas.** `InternalCopies`
(`src/components/exam/internal-copies.ts`), uma instância por
`ExamAttempt`: guarda as 20 cópias mais recentes; copiar de novo um texto já
guardado o torna o mais recente. Vive enquanto a página está aberta; recarregar
esquece tudo. O texto não sai do navegador.

**Normalização.** Só as quebras de linha: `\r\n` e `\r` viram `\n` dos dois
lados da comparação. A área de transferência do sistema (Windows) devolve
`\r\n` para um texto copiado com `\n`, e o CodeMirror e o textarea
trabalham com `\n`. Nada mais é normalizado: espaços, inclusive no fim, a
área de transferência preserva, e aparar abriria uma folga sem necessidade.
Um pedaço do texto copiado também não conta; o estudante copia de novo o que
quer colar.

**Onde ouve.** `QuestionFrame` ganhou ouvintes de `copy`, `cut` e
`dragstart` na fase de borbulha (`onCopied`), além dos de captura que já
existiam (`copy`, `paste`, `drop`, em `onClipboard`). A borbulha é para o
CodeMirror: o handler dele roda no `contentDOM`, escreve o texto em
`clipboardData` (ou em `dataTransfer` no arraste) e chama
`preventDefault`, mas não interrompe a propagação. Assim `onCopied` lê o que
o editor de fato pôs na área de transferência, inclusive a cópia da linha
inteira com a seleção vazia e o recorte, que já apagou o texto do editor
quando o evento chega ao quadro. Para um textarea, que deixa a cópia para o
navegador, `onCopied` lê a seleção do próprio campo
(`selectionStart`/`selectionEnd`; `window.getSelection()` não enxerga dentro
de um textarea). Uma seleção da página só conta se estiver dentro do campo.

**Colagem.** Em `onClipboard` (`ExamAttempt.tsx`), uma colagem ou um soltar
numa resposta é interna quando o texto está na lista; com `blockPaste`, só a
externa é cancelada e mostra o aviso.

**Cópia.** A cópia de uma resposta saiu da captura e foi para `onCopied`;
continua sem bloqueio com `blockCopy`. A cópia do enunciado segue igual:
bloqueada com `blockCopy`, com injeção de aviso sem ele. Antes, o comprimento
registrado de uma cópia num textarea era 0 (lia `window.getSelection()`);
agora é o do texto copiado. Um recorte é registrado como `copy`.

**Telemetria.** `clipboardEventData` (`src/core/schemas/attempt-event.ts`)
ganhou `internal?: boolean`. Não usei `source`: ele diz onde o evento
aconteceu, e toda colagem já é `source: "answer"`. `internal: true` marca a
cópia ou o recorte de uma resposta e a colagem ou o soltar de um texto
copiado de uma. O campo é opcional; eventos gravados antes não o têm e
contam como não internos. `attemptTelemetry` passa `internal` adiante;
`clipboardSummary` conta os internos; `ClipboardEvents.astro` mostra um
selo "entre respostas" em cada evento interno e a linha "Entre as próprias
respostas do estudante: N"; a linha do tempo do replay acrescenta
"(entre respostas)" ao evento.

**Histórico de edições.** A colagem interna continua com `kind: "paste"` no
histórico: é uma colagem, e o histórico registra como o texto entrou, não de
onde veio. O formato das edições não muda. Quem lê o replay vê o trecho de
colagem e, na mesma linha do tempo, o evento de colagem marcado
"entre respostas".

**Editor de código "travado".** O relato de que a questão de código de
`quiz-02` não recebia digitação coincide, no log do servidor de
desenvolvimento, com `Failed to fetch dynamically imported module
@codemirror_autocomplete.js` logo antes de "dependencies optimized ...
reloading": o Vite reotimizou dependências encontradas tarde e a página
aberta perdeu o import dinâmico do editor. O teste e2e digita no editor de
código numa prova com `blockPaste` e `blockCopy` sem problema. Para o
servidor de desenvolvimento, `astro.config.mjs` agora lista em
`optimizeDeps.include` os módulos que ele achava tarde (CodeMirror,
gramáticas do Shiki, dependências do `mdq`, cliente das actions).

Testes:

- `test/stories/student-exams.test.ts`, "student: move my own text between
  the answers of an exam that blocks copying and pasting" (e2e, essay
  `plain` e código Python): recortar de uma resposta e colar nela e em outra
  (aceito, sem aviso, salvo); digitar no editor de código; copiar do editor e
  colar nele (aceito); colar texto de outra janela e colar depois de copiar o
  enunciado (recusado, com aviso); arrastar de uma resposta para outra
  (aceito) e do enunciado (recusado); a telemetria marca as colagens internas
  e não marca as recusadas. Com `internal` sempre falso, o primeiro passo
  falha.
- `test/stories/instructor-grading.test.ts`: a lista de cópias e colagens
  da correção mostra o selo e a contagem das internas.
- `test/internal-copies.spec.ts`, `test/attempt-telemetry.spec.ts`,
  `test/attempt-events-collector.spec.ts` (unidade).
