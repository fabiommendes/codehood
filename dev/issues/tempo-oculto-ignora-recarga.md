---
type: issue
status: backlog
tags: [exams, telemetry]
kind: bug
priority: high
created: 2026-11-23
creator: claude
---

# Tempo com a página oculta ignora recarga: `hidden` de uma carga só fecha com `visible`

`attemptTelemetry` (`src/services/attempt-telemetry.ts`) soma o tempo com a
página oculta fechando cada `hidden` com o `visible` seguinte. Ignora `load`
e `pageId`.

Reproduzido com `tsx -e`: `load(0, a)`, `hidden(60 s, a)`, `load(90 s, b)`,
fim da tentativa em 1 h. Resultado: `hiddenMs = 3540000` (59 min). O correto
é cerca de 30 s.

Cenário real: o aluno troca de aba, o navegador descarta ou fecha a aba
(comum em celular) e ele reabre a prova. A carga nova não emite `visible`, e
o intervalo corre até o próximo `visible` ou até o fim da tentativa. É dado de
integridade mostrado ao professor: o erro vira acusação falsa.

## Correção

Fechar o intervalo aberto no `load` de outro `pageId`, ou contar por
`pageId`. Teste com duas cargas em `test/attempt-telemetry.spec.ts`.

## Junto

`ClipboardEvents.astro` lista todos os eventos de cópia e colagem da questão,
sem total e sem teto (até 20.000 itens). A spec pedia quantidade e lista
curta.

Achado na revisão de `telemetria-e-copiar-colar` (2026-11-23).
