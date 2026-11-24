---
type: issue
status: backlog
tags: [exams, clipboard, grading]
kind: bug
priority: low
created: 2026-11-23
creator: claude
---

# Alerta de marcador de cópia em PRACTICE e com colisão em texto comum

`CopyAlert.astro` procura o marcador de cópia em qualquer tipo de prova, mas
`copyMarkersOf` (`src/services/copy-marker.ts`) não injeta marcador em
`PRACTICE`.

O marcador tem 4 dígitos hex e colide com texto comum: cerca de 15% dos
valores são só dígitos (`1000`, `2024`) e alguns são palavras (`cada`,
`face`, `dead`). O alerta afirma "resposta contém o marcador de cópia", o que
acusa o aluno sem prova.

## A decidir

- Não avaliar em `PRACTICE` (correção simples).
- Para a colisão: marcador maior, ou só alertar quando houver evento `copy`
  na questão.

Achado na revisão de `telemetria-e-copiar-colar` (2026-11-23).

## Implementação parcial

Decidido: não avaliar em `PRACTICE` e só alertar o marcador quando houver
evento `copy` na questão.

Feito: `answerCopyFinding` (`src/services/copy-marker.ts`) devolve `null` em
`PRACTICE`, e `CopyAlert.astro` passa a receber a prova inteira
(`exam={exam}`) para decidir. Testes em `test/clipboard.spec.ts`; a história
`instructor: find answers that came from a copied question` continua verde.

Falta a colisão. A página da tentativa (`attempts/[username].astro`) tem os
eventos de cópia à mão (`telemetry.clipboard`), mas a correção por questão
(`grading/[question].astro`, as duas chamadas de `CopyAlert`) não: os eventos
só saem de `db.answerEdit.events`, uma tentativa por chamada, com leitura de
blob. Filtrar só na página da tentativa faria as duas telas discordarem sobre a
mesma resposta. Para fechar: uma operação que leia, para uma questão, se cada
tentativa tem evento `copy` (ou a contagem), e passar isso a `CopyAlert` nas
três chamadas.
