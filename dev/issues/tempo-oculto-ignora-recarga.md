---
type: issue
status: review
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

## Implementação

`attemptTelemetry` guarda o `pageId` do `hidden` aberto, e um `load` de outro
`pageId` fecha o intervalo no instante da carga. Um `load` do mesmo `pageId`
não muda nada. O caso da issue (carga em `a`, `hidden` em 60 s, carga em `b`
em 90 s) dá 30 s.

`ClipboardEvents.astro` mostra a contagem de cópias e colagens e lista só as 10
primeiras, com "e mais N" no fim. A conta sai de `clipboardSummary`
(`src/services/attempt-telemetry.ts`); as mensagens novas estão em
`i18n/messages/<locale>/grades.json`.

Testes: `test/attempt-telemetry.spec.ts` ganhou o caso das duas cargas, o da
recarga do mesmo `pageId` e dois de `clipboardSummary`. O passo de cópias e
colagens em `test/stories/instructor-grading.test.ts` confere a contagem.

**Revisão.** A revisão achou que o `load` fechava o intervalo oculto mesmo
quando a página nova já carregava oculta (prova aberta numa aba em segundo
plano): o coletor só grava `hidden` em `visibilitychange`, que não dispara na
carga, e o tempo fora caía para ~1 s, a favor do aluno. Corrigido em dois
pontos: `AttemptEventCollector.start` grava `hidden` logo depois do `load`
quando `document.visibilityState` é `hidden`, o que reabre o intervalo a partir
da carga; e `attemptTelemetry` põe o `load` antes dos outros eventos do mesmo
instante, para esse `hidden` nunca ficar antes da carga a que pertence. Testes
novos em `test/attempt-events-collector.spec.ts` e
`test/attempt-telemetry.spec.ts`; ambos falhavam antes.
