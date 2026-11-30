---
type: issue
status: review
tags: [performance, home, grading, db]
kind: enhancement
priority: high
created: 2026-11-30
creator: claude
relatedTo: [lentidao-na-prova-de-2026-11-18, custo-por-requisicao-na-prova, contadores-contam-tentativa-vazia]
---

# Home do professor por agregação

## Problema

A home do professor (`/home` e a página do curso, quando quem abre é o
professor) mostra provas em andamento, respostas a corrigir, provas prontas
para liberar notas, problemas no banco de questões e pedidos de revisão. Para
montar esses contadores, `src/utils/load-instructor-home.ts` carregava, por
curso ensinado:

- cada tentativa com os envios que contam (`countingSubmissions`), **com o
  payload** de cada um;
- **todos os feedbacks** do curso, com comentário, notas privadas, blanks e
  itens de rubrica;
- todas as questões do curso, com os documentos público e privado;
- todos os pedidos de revisão abertos, com mensagem e resposta.

Depois rodava `examResult` por tentativa só para ler `result.pending`. O
custo crescia com o total de respostas do curso, a cada visita. O 24d22b7a já
tinha tirado os autosaves antigos da leitura, mas o payload dos envios que
contam e o texto de todos os feedbacks continuavam a ser lidos (ver
[lentidão na prova de 2026-11-18](lentidao-na-prova-de-2026-11-18.md) e
[custo por requisição na prova](custo-por-requisicao-na-prova.md)).

## Desenho

Uma operação de leitura nova, `db.course.instructorStatistics`, devolve por
curso exatamente o que `instructorHome()` usa:

- `enrolled`: matrículas ativas (`count`);
- `questionsWithProblems`;
- `exams[]`: por prova visível que não é de prática, cada tentativa graded
  (`slotKey = 0`, `preview = false`) com `attempt` (publicId), `author`,
  `createdAt`, `acceptingSubmissions`, `empty` e `pending`;
- `regrades[]`: por prova, quantos pedidos `OPEN` e a data do mais antigo.

Recebe `{ courses?: CourseRef[] }`: sem `courses`, conta todos os cursos que o
ator ensina. Cada curso exige `course.update-contents` (só o professor do
curso; admin que não ensina recebe `NotAllowed`). A saída não tem id
numérico, só chaves naturais, slugs e `publicId`.

**O que vai para o SQL e o que fica em JS.** A regra de `pending` é a de
`examResult` (envio mais novo com desempate por id, envios de código
`SUBMIT`/`FINAL`, `PRETEST_FAILED`, `WILL_NOT_GRADE`, passe mais novo por
`updatedAt`, nota sem veredito, `FACTOR` por questão, `SET`/`FACTOR 0` na
prova). Reescrever isso em SQL criaria uma segunda regra para manter em
sincronia, e a equivalência exata seria difícil de garantir. Então o banco
escolhe as poucas linhas que a regra lê, e a regra pura roda sobre elas:

- SQL (`src/db/instructor-statistics.ts`): os ids dos envios que decidem o
  resultado (o mais novo de cada tipo por questão, mais todos os
  `SUBMIT`/`FINAL`), escolhidos com `json_each` e o índice
  `(responseId, questionId, kind, createdAt)`, sem tocar no payload;
- Prisma com `select` mínimo: desses envios só `id`, `kind`, `status`,
  `createdAt` e o slug da questão; dos feedbacks só `submissionId`, `score`,
  `createdAt` e `updatedAt` (sem `feedback`, `notes`, `blanks`); dos ajustes
  ativos só `op`, `value` e o slug; das provas só o conjunto de slugs das
  questões (peso e ordem não mudam `pending`);
- `empty`: um `groupBy` em `responseId` dos envios do aluno, só para as
  tentativas criadas pelo professor;
- pedidos de revisão: só `createdAt` e o slug da prova dos `OPEN`, contados em
  JS;
- JS: `examResult(...)` por tentativa, recebendo só os passes dos envios
  dessa tentativa. `releaseBlocker` só lê `pending`, então
  `gradeReleaseBlocker` passou a aceitar `Pick<ExamResult, "pending">`.

A política de penalidade de código (`loadResultPolicy`) não entra: ela muda a
nota, nunca o `pending`.

**Questões com problemas.** `questionProblems` precisa do documento inteiro,
e a escrita já recusa documento com problema (`assertWellFormed`): o que a
home conta são documentos antigos ou regras novas do mdq. Um flag gravado na
escrita ficaria velho a cada mudança de regra. Ficou a leitura por curso, mas
só da coluna `privatePayload` da última versão, numa função do próprio
`question.service.ts` (`countQuestionsWithProblems`, dono do conteúdo das
questões pela regra `question-content.grit`). Uma leitura por curso e por
questão, não por resposta.

**Exposição.** Uma Astro Action, `actions.course.instructorStatistics`, para
uso no cliente. Nenhuma rota REST: `CRUD()` só registra as operações CRUD, e a
operação não aparece em `src/api/`. A página chama o service direto no
servidor. A varredura de escrita condicional
(`test/conditional-write-sweep.spec.ts`) lista a operação em `UNGUARDED` como
leitura.

## Implementação

- `src/db/instructor-statistics.ts`: as consultas e o cálculo por curso.
- `src/db/services/course.service.ts`: a operação `instructorStatistics`
  (`transaction: false`, schemas em `src/core/schemas/course.ts`).
- `src/db/services/question.service.ts`: `countQuestionsWithProblems`.
- `src/actions/course.ts`: a action.
- `src/utils/load-instructor-home.ts`: usa a operação; continua carregando as
  provas (`db.exam.findMany`) e as exceções, que a home mostra.
- `src/services/instructor-home.ts`: `TaughtExam` aceita `empty` já calculado e
  `result` só com `pending`; `sortRegradeQueue` ordena a fila já contada.
  `instructorHome()` continua pura e com o mesmo comportamento.

### Testes

- `test/instructor-statistics.spec.ts` (unidade, 5 testes): a home nova é
  igual à do carregador antigo (`test/helpers/legacy-instructor-home.ts`) num
  cenário com dois cursos e provas aberta, fechada, quiz, com reposição
  futura, pronta para liberar, já liberada, de prática e rascunho; respostas
  corrigidas pelo bot, pendentes, autosave mais novo que a nota, empate de
  `createdAt`, `WILL_NOT_GRADE`, envios de código, `PRETEST_FAILED`, `FACTOR`
  0 e 0,5, `SET` ativo e revogado, tentativas vazias e criadas pelo professor
  com resposta do aluno, simulação, pedidos de revisão e uma questão com
  problema; em três instantes e na página de um curso só. Compara também
  `pending` e `empty` por tentativa com `examResult` e `isEmptyAttempt`, e a
  home de cada professor do seed em três instantes. Um cliente Prisma espião
  confere que nenhum SQL lê `Submission.payload`/`runnerReport`,
  `Feedback.feedback`/`notes`/`blanks`, mensagem de revisão ou notas de ajuste,
  e que `privatePayload` aparece uma vez por curso. Testa ainda a permissão.
  Mutações à mão (tirar os envios `SUBMIT`/`FINAL`, ignorar os envios do aluno
  em `empty`, o filtro de revogados, os feedbacks, o desempate por id, as
  questões e o filtro `OPEN`) fazem o teste falhar.
- `test/instructor-statistics-action.spec.ts` (e2e, 3 testes): a action
  responde ao professor sem id numérico, recusa outro professor com 403, e
  não há rota REST nem menção no OpenAPI.
- Seguem passando: `instructor-home`, `regrade-home`, `preview-isolation`,
  `conditional-write-sweep`, `conditional-write-services`,
  `openapi-snapshot` (sem mudança), `openapi`, `bruno-coverage`,
  `define-service`, `course-service`, `empty-attempt`, `question-service`,
  `exam-state`, `exam-release-grades`, `permissions` e as histórias
  `instructor-home` e `instructor-grading`.

### Medidas

`tmp/measure-instructor-home.ts` (fora do git) numa cópia do `dev.db`: um
curso com 100 alunos, 5 provas fechadas de 10 questões dissertativas, 4
autosaves de ~2 KB de código por resposta (20 000 envios) e metade das
respostas que contam corrigida com comentário. Mediana de 5 execuções, depois
de uma de aquecimento; linhas e bytes contados no adaptador SQLite:

| carregador | tempo | comandos SQL | linhas | lido |
| --- | --- | --- | --- | --- |
| antigo | 378 ms | 119 | 19 991 | 11,29 MiB |
| novo | 100 ms | 76 | 13 941 | 0,66 MiB |
| só `instructorStatistics` | 87 ms | 35 | 13 153 | 0,62 MiB |

As duas homes saem iguais. O que sobra no novo é linear em tentativas ×
questões (os ids escolhidos e seus metadados), sem payload nem texto.

A primeira versão passava todos os feedbacks do curso a cada `examResult`,
como o carregador antigo fazia, e gastava ~200 ms nisso (tentativas ×
questões × feedbacks). Passar a cada tentativa só os passes dos seus envios
levou a operação a 87 ms. O carregador antigo tem o mesmo custo quadrático.

### Fica para depois

- `db.exam.findMany` ainda lê o `publicPayload` de cada questão de cada prova
  para o peso (`loadWeights`). Cresce com provas × questões, não com
  respostas, mas a home não usa o peso.
- `questionsWithProblems` ainda lê o documento de cada questão do curso a
  cada visita. Um cache por `QuestionData.id` (as versões quase não mudam:
  só a atualização de questões legadas reescreve uma) ou um contador gravado na escrita e
  invalidado quando o mdq muda tiraria essa leitura.
- Escolher os ids no SQL ainda percorre o índice de todos os envios das
  tentativas (o `DISTINCT` de `pairs`): ~10 ms para 20 000 envios.
