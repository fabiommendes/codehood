# Ciclo de vida de uma prova

Modelo TLA+ de uma prova do tipo `EXAM`, agendada e com duração, vista por um
aluno que pode ganhar segunda chamada. Segue `src/services/exam-state.ts`
(`examPhase`, `personalTiming`, `attemptState`, `resultsReleased`) e as
transições de `src/db/services/exam.service.ts` e `response.service.ts`. O
diagrama é desenhado pela skill `statechart` (`.claude/skills/statechart/`).

## Regra

`NobodyAnswersAfterRelease`: depois que as notas saem, ninguém mais pode
começar nem responder a prova.

A primeira versão do modelo quebrou essa regra: publica → encerra → libera as
notas → volta o status para `ONGOING` (ou dá tempo extra à turma). O bug foi
corrigido em `refuseReopeningReleased` (`exam.service.ts`), coberto por
`test/exam-release-grades.spec.ts`, e o modelo agora tem a mesma guarda em
`ReopenExam` e `ExtraTime`.

## Rodar

```sh
dev/models/exam-lifecycle/statechart [pasta-de-saida]
```

A saída padrão é `tmp/statechart/exam-lifecycle/`, com uma pasta por visão
(`prova`, `aluno`), cada uma com `chart.mmd` e `report.md`.

O TLC vem do `mise` na primeira execução. Sem o `mise`, aponte para um
`tla2tools.jar` (v1.7.4) e um Java 11 ou mais novo:

```sh
TLA2TOOLS=~/.local/share/tla/tla2tools.jar JAVA=/usr/bin/java dev/models/exam-lifecycle/statechart
```

## Arquivos

| Arquivo              | Conteúdo                                                       |
| :------------------- | :------------------------------------------------------------- |
| `ExamLifecycle.tla`  | O modelo: variáveis, ações e a regra.                          |
| `ExamLifecycle.cfg`  | A configuração do TLC.                                         |
| `common.mjs`         | Rótulos em português dos estados e das ações, comuns às visões. |
| `view-prova.mjs`     | Visão da turma: a fase da prova e se as notas saíram.          |
| `view-aluno.mjs`     | Visão do aluno: o que ele pode fazer agora.                    |
| `statechart`         | Roda as duas visões.                                           |
| `ExamLifecycle.qnt`  | O mesmo modelo em Quint, ação por ação.                        |
| `quint-adapter.mjs`  | Traduz os nomes do TLA+ que o Quint gera para os das visões.   |
| `view-quint-*.mjs`   | As visões, sobre o modelo Quint compilado.                     |
| `statechart-quint`   | Compila o Quint para TLA+ e roda as duas visões.               |

## Quint

`ExamLifecycle.qnt` repete o modelo em Quint, para comparar as duas linguagens.
O TLC chega aos mesmos 132 estados e 424 passos nos dois, e os diagramas saem
iguais.

```sh
quint typecheck dev/models/exam-lifecycle/ExamLifecycle.qnt
quint run --invariant nobodyAnswersAfterRelease --max-steps 12 dev/models/exam-lifecycle/ExamLifecycle.qnt
quint verify --backend=tlc --invariant nobodyAnswersAfterRelease dev/models/exam-lifecycle/ExamLifecycle.qnt
dev/models/exam-lifecycle/statechart-quint     # diagramas, em tmp/statechart/exam-lifecycle-quint/
```

`quint run` sorteia caminhos e acha bugs em menos de um segundo, mas não prova
que a regra vale. `quint verify` prova: com `--backend=tlc` explora todos os
estados, e com o Apalache (padrão) explora até `--max-steps` passos. Os dois
precisam do Apalache, que o `quint verify` baixa na primeira vez para
`~/.quint/`.

Ao mudar o modelo, mude os dois arquivos.

## Visão da prova, depois da correção

```mermaid
stateDiagram-v2
  s0: Rascunho
  s1: Agendada
  s2: Encerrada
  s3: Aberta
  s4: Encerrada, notas liberadas
  [*] --> s0
  s0 --> s1: o professor publica
  s1 --> s2: o professor encerra
  s1 --> s3: o professor inicia à mão ou o relógio avança
  s2 --> s3: o professor volta o status para ONGOING ou dá tempo extra à turma
  s2 --> s4: o professor libera as notas
  s3 --> s2: o professor encerra ou o relógio avança
```

## O que o modelo deixa de fora

- `QUIZ` e `PRACTICE`. Um `QUIZ` libera as notas ao fechar e as esconde se
  reabrir, então a mesma pergunta para ele é outra: o aluno que já viu a nota
  pode voltar a responder?
- Provas sem data ou sem duração, e tempo extra individual.
- Mais de um aluno.
- Correções pendentes, que também bloqueiam a liberação.
- Arquivar e restaurar. A guarda do código cobre os dois (há teste), mas eles
  saem de todo estado e poluem o diagrama.
- O relógio andando com a prova ainda em rascunho.

Ao mudar uma dessas regras no código, atualize a ação correspondente no
modelo e rode de novo.

## Sincronia com o código

Cada ação do modelo tem uma âncora `@model ExamLifecycle.<Ação>` no código
que a implementa, e `Statuses` é comparado com o enum `ExamStatus` do Prisma
(`\* @enum ExamStatus`). `pnpm run check:models`, parte do `pnpm run lint`,
falha quando uma ação fica sem âncora, uma âncora aponta para uma ação que não
existe ou o enum muda. `TimePasses` e `MakeupTimePasses` são do ambiente
(`\* @env`) e não têm âncora. Veja "Models" em `AGENTS.md`.
