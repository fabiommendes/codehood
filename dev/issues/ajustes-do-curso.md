---
type: issue
status: in-progress
tags: [grading, exam, ui]
kind: feature
priority: medium
created: 2026-12-07
creator: claude
---

# Página de ajustes do curso e selo de sanções no roster

## Problema

Os ajustes de nota (bônus, substituições e sanções) só aparecem por prova, em
`exams/[slug]/adjustments`. Para saber quem foi sancionado no curso, e em quais
provas, o professor abre prova por prova. Um aluno reincidente não aparece de
relance em lugar nenhum.

## Decisões

- D1. Página nova em `/[discipline]/[course]/adjustments`, no card "Students"
  da sidebar (`studentsNav` em `src/ui/course-tabs-nav.ts`), depois de
  Attendance. Só para a equipe do curso (`loadCourse(..., { manage: true })`,
  como `roster.astro`).
- D2. Lista plana, a mais recente primeiro (`createdAt` decrescente). Sem
  agrupar por aluno: o filtro por aluno e o selo do roster cobrem o
  reincidente.
- D3. Sanção é o que `reducesGrade` (`src/services/exam-result.ts`) diz:
  `FACTOR` abaixo de 1. Não inventar outra regra.
- D4. Filtros por query string, com links no padrão de `reports.astro`
  (`group` de links, o ativo marcado):
  - `?kind=sanctions` (padrão) ou `?kind=all`.
  - `?status=active` (padrão), `?status=revoked` ou `?status=all`.
  - `?student=<username>`: só os ajustes desse aluno, com um link para limpar
    o filtro. Um username fora do curso mostra a lista vazia, sem erro.
- D5. Colunas: aluno (link para a tentativa,
  `links.exam(slug).attempt(username)`), prova (link para
  `exams/[slug]/adjustments`), alvo (prova inteira ou título da questão),
  ajuste (`adjustmentLabel`, com o selo Ativo/Revogado como na página da
  prova), mensagens (`AdjustmentMessages.astro`: "Visível ao aluno" e
  "Anotação interna"), quem criou e quando, e as ações (`AdjustmentActions`,
  só nas ativas).
- D6. Selo no roster: ao lado do nome de cada aluno com sanções ativas, um
  selo "N sanções" (`badge-error badge-soft`), link para
  `adjustments?student=<username>`. Alunos sem sanção não têm selo.
- D7. Sem migration. Tudo sai de `db.examAdjustment.findMany({ course,
  revoked: true }, { actor })`, que já devolve `exam`, `author`, `question`,
  `notes`, `createdBy` e `revokedBy` para a equipe.
- D8. Seed: o cs101 2026-2 já tem sanções ativas e revogadas em `quiz-01`,
  `test-01` e `test-02`, com e sem motivo e anotação. Não precisa de dado
  novo; conferir que a página mostra cada estado.

## Critérios de aceitação

- [ ] A página lista as sanções ativas do curso inteiro, de várias provas, a
      mais recente primeiro.
- [ ] `kind=all` mostra também bônus e substituições; `status=revoked` só as
      revogadas, sem ações.
- [ ] `student=` restringe a um aluno; um aluno de outro curso dá lista vazia.
- [ ] Motivo e anotação aparecem separados, com os rótulos de
      `AdjustmentMessages`.
- [ ] Editar e revogar funcionam a partir da página (mesmo `AdjustmentActions`).
- [ ] Um aluno não acessa a página (redireciona como o roster).
- [ ] O roster mostra "N sanções" só para quem tem sanção ativa, com link para
      a página filtrada.
- [ ] A entrada nova da sidebar leva à página; `pnpm run test:tour` a alcança.

## Plano

Tarefas em ordem; cada uma com seus testes antes do código.

- T1. Rota e navegação.
  - `src/urls/routes.ts`: rota `adjustments` no nível do curso, ao lado de
    `roster` e `grades`, e o builder `course.adjustments(query?)`.
  - `studentsNav`: entrada nova com o contador de sanções ativas como `meta`
    (opcional, só se o loader já tiver o número sem consulta extra).
  - i18n (`i18n/messages/{en,pt-BR}/grades.json`): título da página, rótulos
    dos filtros, texto de lista vazia, "N sanções" com plural.
- T2. Loader `src/loaders/course-adjustments.ts`.
  - Lê os ajustes (D7), os títulos das provas (`db.exam.findMany`) e das
    questões citadas (`db.question.findMany` com `public: false` e `slugs`),
    e os nomes dos alunos (`db.enrollment.findMany`).
  - Uma função pura separada aplica os filtros de D4 e a ordem de D2, e
    devolve as linhas prontas. Testes `unit` cobrem essa função: cada filtro,
    a combinação dos três, a ordem e a regra de D3.
  - Outra função pura conta as sanções ativas por aluno, usada pelo roster.
- T3. Página `src/pages/[discipline]/[course]/adjustments.astro`.
  - Reaproveita a marcação da tabela de `exams/[slug]/adjustments.astro`,
    com a coluna Prova a mais e `AdjustmentMessages` no lugar do texto solto.
- T4. Selo no roster.
  - `roster.astro` passa `sanctions: Record<username, number>` para
    `StudentsTable`, que desenha o selo ao lado do nome (D6).
- T5. Testes `e2e`, num spec novo `test/course-adjustments.spec.ts`, com os
  helpers de `test/stories/adjustment-support.ts` (um segundo exame quando
  precisar de ajustes de mais de uma prova):
  - a página lista sanções de duas provas, mais recente primeiro;
  - filtros `kind`, `status` e `student` pelos links;
  - revogar pela página tira a linha da vista padrão;
  - o roster mostra o selo só em quem tem sanção ativa, e o link filtra;
  - um aluno não vê a página.
- T6. Fechamento: `pnpm exec biome check --write .`, `pnpm run lint`
  (exit 0), `pnpm run test:unit`, o spec de T5. A suíte completa e a
  revisão ficam com o coordenador.
