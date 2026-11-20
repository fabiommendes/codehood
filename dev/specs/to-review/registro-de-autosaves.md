---
type: spec
status: to-review
tags: [performance, exam, sqlite, storage, forensics]
relatedTo: [requisicao-grande-derruba-o-processo, lentidao-na-prova-de-2026-11-18, custo-por-requisicao-na-prova, listagens-sem-historico-de-autosave]
---

# Registro de autosaves: uma linha por questão no banco, o histórico num arquivo por prova

## Contexto

Cada autosave de uma prova cria uma linha em `Submission` com o texto inteiro
da resposta (`appendSubmission`, `src/db/services/response.service.ts`). Na
cópia de produção de 2026-11-19 são 170 907 autosaves de 173 615 submissões
(159 MB de `payload`, quase todo o banco). Ler esses autosaves derrubou o
processo por falta de memória (`dev/issues/requisicao-grande-derruba-o-processo.md`)
e estourou o limite de parâmetros do SQLite (P2029, rubrica e correção das
objetivas, corrigidos na v0.7.1). O histórico de edição não substitui esses
autosaves: o professor pode desligá-lo (a turma das 16h da `prova-final-b`
não o tem), e o replay pode ter bugs que os testes não pegaram.

Esta spec faz o autosave reaproveitar a linha da questão no banco e grava
cada save recebido num arquivo JSONL por prova, fora do banco, que só quem
corrige lê. Um comando migra os autosaves antigos para esses arquivos e os
apaga do banco.

Decidido na conversa: banco único (dividir o SQLite em vários arquivos não
ajuda, porque o `better-sqlite3` é síncrono e o processo é um só); o arquivo
nunca "fecha" com a prova, porque tempo extra, exceções e reabertura ainda
gravam depois do fim.

## Requisitos

### Banco

- **R1.** Um autosave de uma questão que não é de upload reaproveita a linha
  do autosave mais novo do aluno nessa questão e tentativa (`kind =
  AUTOSAVE`, `createdById` nulo, mais novo por `createdAt` e depois `id`)
  quando essa linha está `PENDING_GRADE`, sem `Feedback` e sem
  `RegradeRequest`. Caso contrário, cria uma linha nova, como hoje.
- **R2.** Ao reaproveitar, a linha recebe o `payload` novo, `createdAt = now`,
  um `publicId` novo, `startedAt` e `automaticallyTriggered` do save novo.
  Quem guardava o `publicId` antigo recebe `NotFound`, em vez de agir sobre um
  texto que mudou.
- **R3.** Os envios (`SUBMIT`, `FINAL`), as linhas de nota manual
  (`createdById`), os saves de questão de upload e a criação pela REST
  (`submission.create`) continuam criando linhas, como hoje.
- **R4.** `promoteFinalSends` e `unsentAutosaveSql`
  (`src/db/services/grading-job-queue.ts`) escolhem o autosave mais novo por
  `createdAt` e depois `id`, não por `id`. O mesmo vale para `currentFiles`
  e `release` em `src/db/services/response-files.ts`.
- **R5.** O comentário de `Submission.createdAt` passa a dizer que é a hora do
  último save da linha; o do índice `[responseId, questionId]` deixa de dizer
  que ele dá o mais novo por `id`. Sem mudança de schema.

### Registro em arquivo

- **R6.** Cada save que passa por `appendSubmission` numa tentativa que não é
  preview acrescenta uma linha a `<autosaveRoot>/<examId>.jsonl`:
  `{"at", "response", "author", "question", "kind", "submission", "payload"}`
  (`at` em ISO 8601 UTC, `response` e `submission` são `publicId`, `question`
  é o slug, `kind` é `AUTOSAVE` ou `SUBMIT`). Envios entram, para a linha do
  tempo ficar completa.
- **R7.** A linha é enfileirada sem `await` dentro do serviço: a transação não
  espera o disco. Uma linha cuja transação desfez fica no arquivo; o registro
  é dos saves recebidos, não do estado gravado.
- **R8.** Um stream por prova, aberto na primeira escrita e fechado depois de
  5 minutos sem escrita. As linhas de uma prova saem na ordem em que foram
  enfileiradas, sem se misturar. Falha de escrita registra no log
  (`logEvent("autosave-log.failed", ...)`) e não chega ao aluno.
- **R9.** `storage.autosaveRoot` na configuração (variável `AUTOSAVE_ROOT`),
  um diretório privado, fora de `resourceRoot` (que o proxy serve em
  `/files/`). Os testes usam um diretório por worker, como `REPOSITORY_ROOT`
  (`test/env.ts`).

### Serviço, REST e permissões

- **R10.** `db.response.autosaveLog({ course, exam })` confere
  `response.read-edits` sobre o curso (professor do curso e `SYSTEM`; nem
  aluno nem admin) e devolve o `examId` e o mapa `publicId → autor` das
  tentativas da prova que ainda existem, preview fora.
- **R11.** `GET /api/course/{discipline}/{course}/exam/{exam}/autosaves`
  devolve `200 application/x-ndjson` em stream, com as linhas na ordem do
  arquivo, só as de tentativas que ainda existem (R10), com os filtros
  opcionais `author` e `question`. Arquivo inexistente dá `200` vazio. `404`
  sem a prova, `403` sem permissão. Aceita sessão e chave de API. Entra no
  OpenAPI; o snapshot e o cliente da CLI são regenerados (`pnpm run
  openapi:cli`), sem comando novo na CLI.
- **R12.** Apagar uma tentativa (`response.delete`, `restartPreview`) não
  reescreve o arquivo: o filtro de R11 esconde as linhas dela.

- **R11a.** Um envio repetido (`duplicate: true`, nenhuma linha criada) não
  entra no registro. O leitor pula uma linha que não é JSON válido (escrita
  cortada por queda do processo).
- **R11b.** A configuração recusa `autosaveRoot` dentro de `resourceRoot`.

### Tela

- **R13.** A página de correção da prova
  (`src/pages/[discipline]/[course]/exams/[slug]/grading/index.astro`) ganha
  um botão "Baixar registro de autosaves" que aponta para a rota de R11, só
  para quem tem `response.read-edits`.

### Migração

- **R14.** `manage export-autosaves [--course <c>] [--dry-run] [--vacuum]`,
  prova por prova:
  1. copia para o arquivo da prova (R6) todos os autosaves de tentativas que
     não são preview, em ordem de `createdAt`, inclusive o mais novo de cada
     questão, que um save futuro vai sobrescrever;
  2. faz `fsync` do arquivo;
  3. apaga do banco os autosaves que não são o mais novo do aluno na questão
     e não têm `Feedback` nem `RegradeRequest`, em lotes de até 5000 ids,
     uma transação por lote.

  Os ids a apagar são escolhidos num `SELECT` (pelo índice
  `[responseId, questionId, kind, createdAt]`) e apagados por `id IN (...)`.
  Um `deleteMany`/`updateMany` com filtro de relação vira `EXISTS`
  correlacionado e varre `Submission` inteira segurando a trava de escrita:
  o `settle-cancelled-sends` da v0.7.1 levou 14 s em prod para 59 linhas.
  Sem `--course`, todos os cursos. `--dry-run` só conta (linhas a copiar,
  a apagar, bytes). `--vacuum` roda `VACUUM` no fim. Rodar de novo copia as
  linhas de novo; o `submission` de cada linha permite descartar as
  duplicatas. Documentado em `src/commands/README.md`.
  As tentativas de preview ficam fora da cópia e da limpeza. Linhas de nota
  manual (`createdById`) não são copiadas nem apagadas.
- **R15.** A migração nunca apaga envios, linhas de nota manual, linhas com
  `Feedback` ou `RegradeRequest`, nem o autosave mais novo de cada questão.
  As notas, os resultados e a fila de correção ficam iguais antes e depois.

### Deploy e backup (repositório `deploy/`)

- **R16.** `AUTOSAVE_ROOT` em `/var/lib/codehood/autosaves/`, criado pelo
  `setup.yml` com dono do app.
- **R17.** O backup diário passa a copiar os diretórios de dados além do
  banco: `resources`, `repositories` e `autosaves`, com `rsync` para
  `<backup_dir>/storage/` (incremental, sem apagar no destino).

### Documentação e dados de dev

- **R18.** `GLOSSARY.md`: o verbete `Submission` deixa de dizer que as
  submissões se acumulam; entra **Registro de autosaves** (o arquivo de uma
  prova com todos os saves recebidos, lido só por quem corrige).
- **R19.** O seed grava o registro das provas que já semeia, porque passa por
  `db.response.submit`. Nenhuma prova nova. `pnpm run db:reset` deixa
  arquivos em `AUTOSAVE_ROOT` do dev, e o reset os apaga junto com o banco.

## Fora do escopo

- Comando da CLI para baixar o registro.
- Compactar os arquivos (gzip) ou apagar o registro de cursos antigos.
- Mover o histórico de edição para o arquivo ou para outro banco.
- Reaproveitar a linha nas questões de upload.

## Plano de ação

| Tarefa | Arquivos | Requisitos | Depende de | Modelo | Pronto quando |
| :-- | :-- | :-- | :-- | :-- | :-- |
| **T1** Configuração e escritor/leitor do registro | `src/config/`, `src/core/constants.ts`, `codehood.config.ts`, `test/env.ts`, `test/codehood.config.ts`, `src/services/autosave-log.ts`, `test/autosave-log.spec.ts` | R6 (formato), R7, R8, R9 | — | sonnet | testes unit de ordem, ociosidade e falha passam |
| **T2** Reaproveitar a linha e gravar o registro | `response.service.ts`, `grading-job-queue.ts`, `response-files.ts`, `prisma/schema.prisma` (comentários), testes de response/code-submit/exam-delivery | R1 a R7, R12 | T1 | sonnet | testes novos e `test:unit` passam; e2e de `exam-delivery` e `code-submit` passam |
| **T3** Serviço, rota e permissão | `response.service.ts` (`autosaveLog`), `src/api/index.ts`, schemas, OpenAPI e cliente da CLI | R10, R11 | T1 | sonnet | testes de serviço e e2e da rota passam; `openapi-snapshot` e `test_generated_in_sync` passam |
| **T4** Botão na correção | `grading/index.astro`, mensagens i18n, história em `test/stories/` | R13 | T3 | sonnet | história e2e passa; tour sem erro |
| **T5** Comando de migração | `src/commands/export-autosaves.ts`, `src/commands/index.ts`, `src/commands/README.md`, teste | R14, R15 | T1, T2 | sonnet | teste unit passa; na cópia de prod, notas iguais antes e depois |
| **T6** Deploy e backup | `deploy/setup.yml`, `deploy/group_vars`, `deploy/templates/codehood-backup.j2`, config do app | R16, R17 | T1 | sonnet | `ansible-playbook --check` sem erro; no container de teste (`test/vps.sh`) o backup copia os diretórios |
| **T7** Glossário, seed, changelog | `GLOSSARY.md`, `src/db/bootstrap.ts` (só conferir), `CHANGELOG.md` | R18, R19 | T2 | haiku | `db:reset` grava arquivos; lint passa |

## Critérios de aceite

1. `pnpm run lint` e `pnpm test` passam.
2. Na cópia de prod (a mais nova é `deploy/.cache/prod.db`, baixada pelo
   deploy da v0.7.1 em 2026-11-20; `tmp/rubric-check/copy.db` é de 19/11 e já
   passou pelo `settle-cancelled-sends`): `export-autosaves --dry-run` e depois a migração com
   `--vacuum` mostram as linhas apagadas e o tamanho do banco antes e
   depois; a tabela de notas de cada prova e os pendentes da fila de correção
   ficam iguais (mesma consulta antes e depois).
3. Servidor local na cópia migrada, percorrido por agentes como aluno e como
   professor: nenhum 5xx nem erro no navegador, e o registro baixado pelo
   botão traz os autosaves de um aluno.
4. Uma prova feita no dev server cria uma linha por questão em `Submission`
   e uma linha por save no arquivo.
