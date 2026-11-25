---
type: issue
status: review
tags: [tests, flaky]
kind: bug
priority: low
created: 2026-11-14
creator: claude
---

# `island-conditional-write.spec.ts` falha de vez em quando na suíte completa

## Problema

Em 2026-11-14, duas rodadas de `pnpm test` falharam com um único teste
vermelho, as duas em `test/island-conditional-write.spec.ts`:

- linha 185, "rubric editor: two value changes in a row on one page both go
  through": `expect.poll(stored).toBe("0.4")` recebeu `"0.3"` depois de 5 s.
- linha 123, "rubric grader: revising a saved answer twice in a row works…".

O arquivo sozinho, com `TEST_E2E_WORKERS=1`, passou nas quatro vezes em que
foi rodado. As mudanças em curso nas duas rodadas (contexto do log de
performance, paginação das listas) não tocam rubrica nem escrita condicional.

## Hipótese

Tempo: o segundo clique em "Apply changes" chega antes de a ilha receber o
`updatedAt` da primeira escrita, ou antes de hidratar. Não investigado.

## Critérios de aceitação

- [x] Causa identificada: teste que não espera o que devia, ou a ilha que
  perde a segunda escrita quando o usuário é rápido.
- [ ] O arquivo passa 20 vezes seguidas com a suíte completa em paralelo.

## Implementação

A causa não era o ciclo de tipos de `src/mdq/factory.ts`: as questões do
arquivo já saem com tipo fixo (`essay` em `questionBank()` e em
`createRubricScenario`). Avançar o ciclo antes de cada teste, de 0 a 9
(`--repeat-each=10` com `buildList(repeatEachIndex)` no `beforeEach`), deu
40/40 com a correção.

As duas falhas são a mesma corrida: o teste espera a linha no banco, que é
gravada antes de a ilha terminar de reler o estado (`actions.grading.state`),
e age enquanto essa releitura ainda está a caminho. Sob carga a releitura
demora mais e a janela cresce.

- Linha 185 (editor da rubrica): `commit()` grava, espera `onChanged()`
  (a releitura) e então zera `patches`. O "0.4" digitado durante a releitura
  era apagado junto, o campo voltava a "0.3" e o segundo "Apply changes" não
  tinha nada a enviar. É defeito da ilha: um usuário rápido perde o que digitou.
- Linha 123 (corretor): "Save and next" só vai para a próxima resposta depois
  da releitura. O "j" apertado antes disso ficava na mesma resposta (o índice
  já é o último) e a releitura levava a ilha para a outra resposta; o
  `toBeChecked` passava ainda na resposta certa, e o "Save and next" seguinte
  gravava a outra resposta. Aqui o defeito é do teste.

Reproduzido de forma determinística atrasando `grading.state` em 1,5 s com
`page.route`: os dois testes falham com as mensagens do log original
("0.3" em vez de "0.4"; "0.1" em vez de "0.2"). Com a correção, os 4 passam com
o mesmo atraso. Sem atraso, numa máquina carregada, o arquivo sozinho também
falhou nos dois testes antes da correção.

Mudanças:

- `src/components/grading/RubricEditor.tsx`: `commit()` guarda o que enviou e,
  depois da releitura, descarta só isso; o que foi digitado no meio continua
  pendente e vai no próximo "Apply changes", com a versão nova.
- `test/island-conditional-write.spec.ts`: depois do segundo save, espera a
  ilha sair da resposta salva (`#answer-…` escondida) antes do "j".

Testado: arquivo 4/4 com o atraso; 40/40 com o ciclo deslocado de 0 a 9;
80/80 com `--repeat-each=20` (2 workers e2e). Não rodei a suíte completa 20
vezes.

Outros specs que criam questão sem fixar o tipo e dependem de correção ou
autosave: `regrade`, `exam-release-grades`, `regrade-request-service`,
`load-attempt-view`, `feedback-service`, `feedback-notes`, `code-submit`
("SUBMIT is refused on a question that is not code" quebraria se viesse
`code`, mas nenhum deslocamento a levou a isso) e `api-exam-release` (e2e,
não testado). Com o tipo alinhado de 0 a 9 antes de cada teste, os sete
unitários passaram (1790/1790), então não foram mexidos. Também
`persistedSubmissionFactory` e `persistedFeedbackFactory` criam a questão sem
tipo quando o chamador não passa `question`.
