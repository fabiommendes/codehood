---
type: issue
status: review
tags: [db, deploy, validation, ops]
kind: feature
priority: high
created: 2026-11-05
creator: claude
---

# Validar as colunas JSON do banco antes do deploy

Pedido do humano depois do deploy da 0.3.0.

## Problema

A 0.3.0 mudou o formato de `QuestionData.privatePayload` e `publicPayload`
sem converter os dados. O ensaio do deploy (`pnpm run package --rehearse`)
aplica só as migrações SQL, que não tocam o conteúdo JSON, e passou limpo. As
páginas do instrutor deram 500 em produção até rodar
`codehood-manage upgrade-questions`.

## Proposta

- Comando `codehood-manage check-json`: percorre toda coluna `Json` do
  schema Prisma e valida cada linha contra o schema Zod da sua forma
  armazenada; lista as linhas que falham, por tabela, coluna e id, e sai com
  1 quando há falha.
- Uma tabela declara o schema de cada coluna; uma coluna `Json` sem entrada
  faz o comando (e um teste) falhar, para que uma coluna nova não fique de
  fora.
- O `--rehearse` do `pnpm run package` roda o comando na cópia migrada do
  banco de produção, então o `deploy.yml` para antes de publicar.

## Critérios de aceitação

- [ ] O comando acusa as 105 questões de um banco da 0.2 (o backup
      `codehood-0.3.0-20261104T160417Z.db` serve de caso real).
- [x] Toda coluna `Json` do schema tem schema declarado, verificado por teste.
- [x] Um deploy sobre dados inválidos falha no ensaio.

## Implementação

- `src/db/json-columns.ts`: a tabela `JSON_COLUMNS` (`Record` por
  `Modelo.campo`) com o schema Zod de cada coluna e `jsonColumnIssue`, que
  devolve o primeiro problema como `caminho: mensagem`.
- `src/db/services/json-column.service.ts` (`db.jsonColumn.check`): percorre
  as colunas da tabela, lê em lotes de 500 por id (só `id` e a coluna, fora de
  transação), conta linhas e falhas por coluna e lista até 50 falhas por
  coluna. Exige `system.manage`.
- `src/commands/check-json.ts` (`manage check-json`), registrado em
  `index.ts` e documentado no README: imprime uma linha por coluna e uma por
  linha inválida (`QuestionData.privatePayload #12: type: ...`) e sai com 1
  quando alguma falha.
- `scripts/package.ts`: no `--rehearse`, depois do `prisma migrate deploy`
  na cópia, roda `node dist/manage.mjs check-json` com
  `DATABASE_URL=file:<cópia>`; se falhar, o empacotamento para antes de
  escrever o tarball. Tags anteriores ao comando pulam a etapa.
- `editTuple` passou a ser exportado de
  `src/services/answer-edits/checkpoint.ts` (era o `tuple` privado).

| Coluna | Schema | Por quê |
| :-- | :-- | :-- |
| `Assignment.restrictions` | `assignmentRestrictions.nullable()` | o mesmo que `assignment-access.ts` usa ao ler |
| `Assignment.checkpoints` | `z.array(assignmentCheckpoint).nullable()` | idem |
| `QuestionData.publicPayload` | `publicQuestionSchema` (`src/mdq/public-schema.ts`) | `publicForm` do documento |
| `QuestionData.privatePayload` | `questionDocument` do mdq, aceitando ao lado a chave `rubric` (rubrica inicial) em tipos que não são `code` | o seed grava `privatePayload.rubric` e `parseInitialRubric` lê qualquer valor; nenhuma outra chave extra passa |
| `QuestionData.files` | `questionFiles.nullable()` | |
| `Submission.payload` | `submissionPayload` | a forma depende do tipo da questão e é checada contra ela na criação; o schema por onde toda escrita passa admite qualquer JSON, então a coluna não tem garantia mais forte que JSON válido |
| `Submission.runnerReport` | `RunnerReport.nullable()` do mdq | só é gravado depois de `checkReport` aceitar |
| `Feedback.blanks` | `z.record(slug, blankGrade).nullable()` | como em `core/schemas/feedback.ts` |
| `Exam.attachments` | `z.array(Attachment).nullable()` do mdq | a lista do documento, com `origin` |
| `Exam.files` | `examFiles.nullable()` | |
| `AnswerEditBatch.edits` | `z.array(editTuple).min(1)` | guardado como recebido, depois de `decodeEdits` aceitar e o replay bater; `editTuple` tem as mesmas checagens |
| `AttemptEventBatch.events` | `z.array(attemptEventTuple).min(1)` | como `attemptEventBatchInput` validou |

Testes: `test/json-columns.spec.ts` lê `prisma/schema.prisma` e falha se uma
coluna `Json` não tiver entrada ou se uma entrada não for `Json`; confere que
as colunas opcionais aceitam `null`. `test/check-json-command.spec.ts`: o
banco do seed passa; versões no formato da 0.2 (`test/legacy-questions.ts`)
são listadas por coluna e id e o comando sai com 1; depois de
`upgradeLegacyVersions` passa; leitura em lotes e limite da lista; só o
sistema roda.

Não verificado: o primeiro critério (as 105 questões do backup de produção)
não foi rodado, por decisão de não usar o banco de produção nem cópia dele; o
caso é coberto pelos dados da 0.2 montados no teste. O `pnpm run package
--rehearse` não foi rodado; a etapa foi conferida com o `manage.mjs`
construído contra um banco descartável (sai 0 vazio, 1 com uma versão da 0.2).

Achado à parte: `upgrade-questions` acusa como falha ("Both halves define
\"$.type\"") uma versão atual que guarda `rubric` ao lado do documento, como
a questão de Prolog do seed, porque `upgradeLegacyQuestion` só reconhece um
documento atual pelo `questionDocument` estrito.

Corrigido: a regra de `QuestionData.privatePayload` (`questionDocument`
aceitando `rubric` ao lado em tipos que não são `code`) virou
`storedQuestionDocument` em `src/mdq/index.ts`, usada pela tabela de
`json-columns.ts` e por `upgradeLegacyQuestion` para decidir que uma versão
já é atual. Uma versão atual com `rubric` conta como atual e não é tocada;
uma metade privada da 0.2 continua sem `type` e segue para a conversão.
Testes em `test/mdq-legacy.spec.ts` e `test/question-legacy-upgrade.spec.ts`
(ensaio atual com `rubric`: `{ upgraded: 0, current: 1, failed: [] }` e a
linha intacta); sem a correção os dois falham com "Both halves define".
