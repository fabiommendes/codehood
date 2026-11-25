---
type: issue
status: review
tags: [urls, ilhas, limpeza]
---

# Ilhas recebem o curso duas vezes

`ExamAttempt.tsx` e `ExamResults.tsx` recebem os segmentos `discipline` e
`course` (para as actions) e também `courseRef: CourseRef` (para os links).
`GradesTable.astro` separa `course.index()` para obter os segmentos que
`ReleaseGradeColumn` passa às actions.

Uma função em `src/urls/` que vá de `CourseRef` para os segmentos
(`{ discipline, course: "<username>_<edition>" }`) deixa as três receberem só
o `courseRef`.

Na mesma limpeza: `courseHref(ref)` sobrou apenas nos specs e2e e pode dar
lugar a `urls.course(ref).index()`.

## Implementação

`courseSegments(ref)` em `src/urls/routes.ts` (exportada por `@/urls`) vai de
`CourseRef` para `{ discipline, course: "<username>_<edition>" }`.
`urls.course(ref)` passou a usá-la, em vez de montar os segmentos por conta própria.

- `ExamAttempt.tsx` recebe só `courseRef` e `exam`; os segmentos das actions e
  das URLs de arquivo saem de `courseSegments`. `ExamStudentView.astro` e a
  página de design deixaram de passar `discipline` e `course` à ilha. As props
  do `ExamStudentView` não mudaram, então `exams/[slug].astro` fica como está.
- `ExamResults.tsx` recebe só `courseRef` e `exam`; `results.astro` e a
  página de design foram ajustadas.
- `GradesTable.astro` recebe `courseRef` em vez de `CourseUrls`, monta
  `urls.course(courseRef)` e tira de `courseSegments` os segmentos que
  `ReleaseGradeColumn` passa à action. Ninguém mais quebra `course.index()`.

Fica pendente: `courseHref(ref)` continua nos specs e2e, fora desta limpeza.

Testes: `test/course-url.spec.ts` (unit) ganhou "courseSegments gives the two
path segments parseCourseParams reads back" (inclui um username com `_`).
Rodados também, por arquivo, os e2e que passam pelas três ilhas:
`test/exam-attempt-saving.spec.ts`, `test/adjustment-screens.spec.ts`,
`test/exam-instructor-pages.spec.ts` e, de
`test/stories/instructor-grading.test.ts`, "publish the course's final grades",
"see the whole class's results" e "adjust a student's grade".
