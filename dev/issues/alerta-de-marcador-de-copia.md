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
