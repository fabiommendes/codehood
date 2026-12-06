# Glossary

Be extremely succint when adding entries to the glossary. If a new term is
defined in a conversation, ask human if it should be added to the glossary.
Add in alphabetical order.

---


## Action

Also: Astro Action
Type: platform 

The typed RPC entry point the web app calls for anything that writes. Actions
validate input with Zod and delegate to a [Service](#service); business rules do
not live here. The browser's counterpart to the [REST API](#rest-api), which
serves the [CLI](#cli).

## Actor

Type: platform

The identity a [Service](#service) call is made on behalf of: either a user,
carrying their username, role and name, or a system sentinel for calls with no
person behind them. Services decide visibility from the actor themselves rather
than trusting callers to filter afterwards.

## Admin

Type: domain

The [Role](#role) that sees and manages everything. Admins invite instructors,
and the first one is created outside the app by a management command or dev seed,
since nothing exists yet to invite them.

## Ajuste de nota

Type: domain

The instructor's change to a student's grade, on the whole [Exam](#exam) or on
one [Question](#question): `SET` replaces it, `FACTOR` multiplies it, `OFFSET`
adds to it. A question takes only a `FACTOR` below 1. Applied on top of every
grade, revocable. Stored as an `ExamAdjustment`.

## API key

Type: domain

A long-lived bearer token for non-browser clients, of kind `CLI` or `BOT`. Shown
once at creation and stored only as a SHA-256 hash, revocable individually, and
sent as `Authorization: Bearer <key>`. A request authenticated by one acts as
the key's owner.

## Artefato do componente

Also: component build
Type: domain

What building a componente interativo produces: the generated script, its CSS
and its assets, served under `/components/<hash>/`. Shared by every course
with the same source.

## Assignment

Type: domain

pt-BR "trabalho". A long-running piece of work of a [Course](#course),
delivered by pushing to a git repository the server hosts for each
[Team](#team). It is not an [Exam](#exam) and is never graded automatically.

## Attachment

Type: domain

One use of a [Blob](#blob) by one owner — a [Resource](#resource),
[Question](#question), [Exam](#exam), [Report](#report) or
[Repository](#repository) — carrying the filename and MIME type that use is
served under, and the [User](#user) charged for the bytes. The owner is
polymorphic, so a new kind of owner needs no change to blob storage. The last
attachment leaving a blob makes it collectable.

In MDQ, an attachment is a file that a question or an exam gives to the
student, declared in its `## [attachments]` section. A linked one is stored as
an Attachment of the question or exam; a fenced one lives in the document.

## Attendance

Type: domain

One student's presence in a [Roll call](#roll-call). Absence is the lack of one.

## Autosave log

Type: domain

pt-BR "registro de autosaves". A JSONL file per exam, outside the database,
with every save received. Only whoever grades the exam reads it.

## Blob

Also: file, bytes
Type: domain

Anonymous file content, addressed by its lowercase-hex SHA-256 hash of its own
bytes. The hash doubles as the URL token and on-disk directory name.
Content-addressed and deduplicated, so identical uploads share one row; it
carries no filename or MIME type, since those belong to each
[Attachment](#attachment). Served with no authentication check on the
understanding that knowing the hash grants access.

## Calendar feed

Type: domain

A secret, read-only URL (`/calendar/<token>.ics`) that serves in iCal the
meetings and exams its owner sees on `/calendar`, for calendar apps to
subscribe to. One per user; regenerating it kills the previous URL. Not an
[API key](#api-key): it opens the feed and nothing else.

## Checkpoint

Type: domain

pt-BR "ponto de controle". An intermediate date of an
[Assignment](#assignment). The commit that counts for it is the tip of `main`
of the [Team](#team) at that instant.

## Classroom invite

Type: domain

A reusable join code for one course, redeemable by anyone holding the link.
The role is fixed to student, and max uses caps enrollment or is unlimited.
Contrast [Personal invite](#personal-invite).

## CLI

Also: `codehood` 
Type: domain

The command-line tool instructors use to author a course locally and push it to
the server. It is the reason course content is a Git repository of plain text
rather than something typed into web forms. Sync is one-way — there is no
`codehood pull`, because the server never modifies content.

## Clone token

Type: domain

Unguessable secret in a [Repository](#repository)'s clone URL. Knowing it
grants `git clone` and `git pull` without logging in, like a [Blob](#blob)
hash. One per repository, so it can be rotated alone. A team member also has
one of their own, which pushes too, and may add a temporary one that expires
after 2 hours, for a shared computer.

## Componente interativo

Also: component
Type: domain

A visual program written in Elm with the `fabiommendes/codehood-component` package and
embedded in course text as `![text](name.component)`. Instructors push its
source; the server builds it and never accepts JavaScript.

## Counting answer

Type: domain

The newest [Submission](#submission) to a question within a
[Response](#response); older ones are history. It is the one that gets graded.

## Course

Also: course edition 
Type: domain

One offering of a [Discipline](#discipline) by one instructor in one
[Edition](#edition). Those three fields are its unique key and also its
[Course URL](#course-url). It owns everything that varies between runs:
schedule, questions, exams, enrollments, and passphrases.

## Course URL

Type: platform

The address `/<discipline-slug>/<username>_<edition>`, e.g. `/cs101/ada_2026-1`.
Built from the columns of the course's unique key, so no extra id is stored and
the [CLI](#cli) can construct it offline. There is no `/courses/` prefix, which
is why [Reserved slug](#reserved-slug) exists. Everything about the course hangs
off it: `/exams`, `/resources`, `/schedule`, and for instructors, `/questions`
and `/roster` — one tab strip on every page. The [REST API](#rest-api)
takes the same address under `/api/course/`, so the CLI builds one string for
both.

## Course-scoped endpoint

Type: platform

A [REST API](#rest-api) endpoint nested under a course's
[Course URL](#course-url), e.g. `/api/course/cs101/ada_2026-1/resource/syllabus`.
The path names the course, so the body and query never carry it. A course the
actor may not see returns 403, including in list operations.

## Delivery

Type: domain

pt-BR "entrega". The commit of a [Team](#team) that counts for an
[Assignment](#assignment). The on-time delivery is the tip of `main` at the
team's deadline; the late delivery is the tip of `main` after it.

## Discipline

Also: subject 
Type: domain

The stable subject a course teaches, identified by a slug such as `cs101`.
A discipline outlives the [Courses](#course) that instantiate it.

## Discrimination

Type: domain

How well a [Question](#question) separates students: the correlation between
their score on it and their mean on the rest of the [Exam](#exam). Near 1 it
separates well; near 0 or negative the question needs rework. Shown only with
at least 5 fully graded attempts.

## Edition

Type: domain

An academic term, created by an admin, that separates repeated runs of the same
discipline by the same instructor. Its slug is a four-digit year with an optional
term number (e.g., `2026`, `2026-1`) and appears in every course URL, so it
never changes. Its window says when new courses may be created for it; closing
that window leaves existing courses alone.

## Enrollment

Type: domain

A student's membership in a [Course](#course), with an ACTIVE or DROPPED status.
Only active enrollments grant access to course contents.

## Envio

Also: send
Type: domain

A [Submission](#submission) of kind `SUBMIT` or `FINAL` to a code question,
which goes to a [Worker](#worker). An autosave is not an envio.

## Event

Type: domain

One dated occurrence of a [Time slot](#time-slot) — a single class meeting in a
given week, with its own title, description, and kind (regular, holiday, or
cancelled). The calendar renders events and dated [Exams](#exam) side by side;
an event holds no link to an exam.

## Event resource

Type: domain

A [Resource](#resource) that belongs to one [Event](#event). It shows under
that meeting on the schedule instead of on the Resources tab.

## Exam

Type: domain

A set of [Questions](#question) assigned to a course, of type PRACTICE, QUIZ,
or EXAM, written in the course repository and pushed by the [CLI](#cli). Its
stored status is DRAFT, SCHEDULED, ONGOING, COMPLETED, or ARCHIVED, and the
clock decides the rest: an ONGOING exam, or a SCHEDULED one inside its window,
is open and accepts submissions. Each question is pinned to a
[Question version](#question-version) when the first attempt opens, the exam
closes or grades are released ([Version freeze](#version-freeze)); until then
it follows the latest.

## Exam exception

Type: domain

One student's adjustment to an [Exam](#exam)'s timing: extra time, a makeup
start date, or both. Every "may this student answer now?" check uses the
student's personal window, the exam's window with the exception applied. Grades
of an exam are not released while a personal window is still open or upcoming.

## Exam grant

Type: domain

Proof, issued by the server from a student's attempt, that the student may read
the questions of one [Exam](#exam) at their frozen versions. Short-lived; every
student read of a question goes through one.

## Grade column

Type: domain

A column of a course's grades table that the instructor computed locally and
pushed with the [CLI](#cli), holding at most one number or label per
[Student](#student). Hidden from students until the instructor releases it on
the web.

## Grader

Type: domain

The folder `graders/<path>/` of a course repository with the chalk
autograder settings (`grader.yaml`), tests (`template/`) and reference
solution (`solution/`) of one code [Question](#question), mirroring the
question's path under `questions/`. Run by the [Runner](#runner).

## Grading bot

Also: bot 
Type: domain

An automated client that grades submissions through the
[REST API](#rest-api) using an [API key](#api-key). A bot authenticates with a `BOT` key, acts as the instructor who issued it
and therefore sees everything that instructor sees, but its grades are
recorded under the key's name instead of the instructor's.

## Histórico de edição

Also: answer edit history
Type: domain

How a student's open answer was typed in an exam, recorded by the browser and
sent in batches. Read only by whoever grades the exam; not the answer itself,
and not proof of authorship.

## Instructions

Type: domain

What a student reads before answering. For an [Exam](#exam), its preamble. For
a [Question](#question), its preamble plus its stem.

## Instructor

Type: domain

The [Role](#role) that owns courses: authors content locally, pushes it with the
[CLI](#cli), and invites students. An instructor sees only the courses they
teach plus any they are enrolled in.

## Invite

Type: domain

How an account comes into existence, since there is no public sign-up; an
admin can also create one directly, from `/admin/users` or `manage create-user`.
An invite fixes the [Role](#role) it grants and expires. Redeeming it creates
the [User](#user). Comes in two kinds: [Personal](#personal-invite) and
[Classroom](#classroom-invite).

## Janela do editor

Type: domain

The frame of a code editor in a page: a title bar with the file name and three
dots that put it inline, collapsed to the title bar, or maximized over the
content. Call it the editor window, not "runner": the [Runner](#runner) is the
sandbox that executes the code.

## Lacuna de edição

Also: edit gap
Type: domain

A stretch of a [Histórico de edição](#histórico-de-edição) that cannot be
replayed, because the browser stopped recording or its history was rebased.
Only the text before and after it is known.

## Management command

Also: manage
Type: platform

A script for operator tasks that have no UI, such as creating users and
resetting passwords. Commands go through the [Service](#service) layer like
everything else, never straight to the database.

## Marcador de cópia

Also: copy marker
Type: domain

Four hex digits derived from exam, question and student, placed in the text a
student copies from a question so an answer written by an LLM tends to carry it.

## Missed

Type: domain

The state of a [Student](#student) whose [Exam](#exam) has closed for them with
no attempt of their own. Once grades are released they read the questions'
statements, without a review.

## OpenRPC

Type: platform

The schema specification for JSON-RPC, analogous to OpenAPI for REST.
Generated from the same Zod schemas the [RPC API](#rpc-api) validates against.
Served and rendered through Swagger UI.

## Passphrase

Type: domain

A short expiring secret scoped to one [Course](#course), unique across the
system. A student types it at `/courses/join` to enroll in that course.

## Pending answer

Type: domain

A [Counting answer](#counting-answer) in a closed attempt with no
[Verdict](#verdict) and not marked [Will-not-grade](#will-not-grade). Never
shown as zero.

## Permission pair

Type: platform

The two encodings every visibility rule needs: a predicate for deciding whether
to show a loaded row or render a button, and a SQL fragment for filtering at
query time rather than in memory. Written adjacent to keep them in sync, since
drifted pairs let the list page and detail page disagree about a row.

## Personal invite

Type: domain

A single-use invite addressed to one email, which the invitee must match,
ignoring case.
Used from instructor to student or admin to instructor. Contrast
[Classroom invite](#classroom-invite).

## Practice session

Type: domain

One attempt at a [Practice](#exam)-type [Exam](#exam). A student may take as
many as they like, so each gets its own [Response](#response), told apart by
the session's start time. A graded exam has no practice session and exactly one
response.

## Pré-teste

Also: pretest
Type: domain

A test case of a public region worth `[0]` in a code question. Failing one
returns the [Envio](#envio) to the student at no cost.

## Public id

Type: platform

A random ten-character URL-safe string on rows whose identifier appears in a URL
but should not be guessable. Primary keys stay auto-incrementing integers,
while the public id is generated in the service layer.

## Question

Also: question ref 
Type: domain

The stable identity of a question: its [Course](#course), slug, type
(multiple-choice, multiple-selection, true-false, essay, numeric, short-answer,
fill-in, or ordering), status (draft, published, hidden, or archived), and tags. It
has no author field. The text lives in its [versions](#question-version)
instead, so the reference stays lightweight and editing never rewrites history.

## Question version

Type: domain

One immutable revision of a question's content — title, stem, and a
type-specific JSON payload — identified by a hash. Editing appends a version;
an exam may pin an older one.

## Regrade request

Type: domain

A student's challenge to the grade of one answer in a released exam, with a
justification. The course's instructor accepts it, writing a new grading pass,
or rejects it with a reply. One per answer, open for 14 days after release.

## Report

Type: domain

A user's message about a problem with Codehood or with a course's material,
with optional images. No replies: the author sees only its status. The admin
triages every report, a course's instructor only its `CONTENT` reports.

## Repository

Type: domain

A versioned file tree a [Course](#course) shares with its students, served as
a read-only git repository and as a zip. Pushed by the [CLI](#cli) from
`repositories/`; each push that changes the tree becomes a commit. Lessons
that link to it list it, and one repository may serve many lessons.

## Reserved slug

Type: platform

A top-level name a [Discipline](#discipline) may not take, because
[Course URLs](#course-url) live in the root namespace. A discipline named
`login` would conflict with top-level routes and make its courses unreachable.

## Resource

Type: domain

One of the four things a [Course](#course) gives its students — a file to
download, a link to follow, a markdown note, or a code snippet — grouped by
type in a fixed order. Pushed by the [CLI](#cli) only, never authored in the
web app; visible to everyone who may see the course's contents. A file resource
points at a [Blob](#blob) it does not own, through an [Attachment](#attachment)
it does — the same bytes may back resources in more than one course.

## Resource tombstone

Also: blob tombstone
Type: domain

What a [Blob](#blob)'s row becomes once its bytes are removed and no
[Attachment](#attachment) points at it. The row and its hash survive with
a deleted timestamp, so the blob route can answer 410 Gone and explain what
happened instead of 404.

## Response

Type: domain

One student's attempt at one [Exam](#exam). It collects the
[Submissions](#submission) they make for each question in it, and decides
whether more may arrive.

## REST API

Type: platform

The HTTP surface the [CLI](#cli) and [Grading bots](#grading-bot) use,
authenticated by [API key](#api-key) rather than session cookie. Its handlers
are thin wrappers over [Services](#service).

## Rev

Type: platform

Optional revision marker the [CLI](#cli) writes on the entities it syncs
([Course](#course), [Event](#event), [Exam](#exam),
[Grade column](#grade-column), [Question](#question), [Resource](#resource)).
Opaque to the server. The CLI compares it with its local
copy to detect changes and conflicts. Not an identifier.

## Role

Type: domain

The account-wide permission level — [Admin](#admin), [Instructor](#instructor),
or [Student](#student) — fixed when the account is created, by its
[Invite](#invite) or by the admin who created it. Per-course authority is
decided by ownership and [Enrollment](#enrollment).

## Roll call

Type: domain

The attendance check of one [Event](#event), opened by the instructor during
class, with a rotating code students enter to be marked present.

## RPC API

Also: JSON-RPC 
Type: platform

The [JSON-RPC 2.0](https://www.jsonrpc.org/specification) surface for verb-shaped
operations the [REST API](#rest-api) would have to invent a resource for. Methods
are authenticated the same way as everything else and are thin wrappers over
[Services](#service). Described by [OpenRPC](#openrpc).

## Rubric

Type: domain

Grading criteria of one [Question](#question) in one [Exam](#exam), made of
[Rubric items](#rubric-item). Copied from the question's initial rubric when
grading starts; later pushes do not change it. A grade is the rubric's base
plus the values of the applied items, clamped to [0, 1].

## Rubric item

Type: domain

One criterion of a [Rubric](#rubric): text, signed value, a private comment
and feedback for the student. Items under a group exclude each other.

## Runner

Type: platform

The `chalk codehood autograde` command, run on the instructor's machine. It
grades each answer to a question with a [Grader](#grader) in chalk's sandbox
and writes the score through the [REST API](#rest-api) as a
[Grading bot](#grading-bot).

## Sanção

Type: domain

An [Ajuste de nota](#ajuste-de-nota) that lowers a grade: a `FACTOR` below 1,
such as zeroing a question or halving the exam. The only adjustment that blocks
a [Regrade request](#regrade-request).

## Service

Also: service class, db service 
Type: platform

The layer wrapping the database for one model, exposing CRUD operations and
holding every business rule and access check for it. Services do not leak
database types upward, and every other layer — [Actions](#action),
[REST API](#rest-api), [Management commands](#management-command) — is a thin
wrapper over them. A method that returns different results to different people
takes an [Actor](#actor) and applies the rule itself.

## Session

Type: domain

A browser login, represented by a 256-bit opaque token in an httpOnly cookie and
stored only as a SHA-256 hash. Not a JWT, so it can be revoked by deleting the
row. Expiry slides over 30 days, refreshed after halfway to avoid writing on
every request.

## Simulation

Also: exam simulation, preview
Type: domain

The instructor's attempt at their own [Exam](#exam): a [Response](#response)
flagged `preview`, opened from the exam's "Preview" tab. Never graded, counted
or queued for review, which is why an instructor is never enrolled in their own
course.

## Spec

Type: process

The document a feature is designed in before it is built, stating requirements
and naming the design decisions taken. Specs move to review when work lands.
Longer-lived conventions live in the README of the directory they govern
instead; bugs go to a separate issues folder.

## Student

Type: domain

The [Role](#role) that consumes a course through the web app: sees courses they
have an active [Enrollment](#enrollment) in and answers questions. The
[CLI](#cli) works for students too, but is not required.

## Submission

Type: domain

One attempt at a single question inside a [Response](#response), carrying the
answer payload plus grade, feedback, and status. An autosave rewrites the
student's newest autosave of the question while it has no grade; sends and
graded rows stay. Every save received also goes to the
[Autosave log](#autosave-log).

## Suspeita

Also: suspicion
Type: domain

A record that a [Response](#response), or one of its questions, needs human
review: a code from the analysis that raised it, a time range, a private
description and the instructor's decision. Created by the CLI or by hand;
confirming it does not change the grade.

## Team

Type: domain

pt-BR "equipe". The students who deliver an [Assignment](#assignment)
together, owners of one repository. An individual assignment has teams of one.

## Team push

Type: domain

One push accepted on the `main` of a [Team](#team), with who made it and when.

## Telemetria da tentativa

Also: attempt telemetry
Type: domain

Events of a [Response](#response) outside the answer fields (focus, page
visibility, copy, paste), recorded with the [Histórico de edição](#histórico-de-edição).

## Tentativa vazia

Type: domain

A [Response](#response) the instructor created for a student who did not take
the exam, with no [Submission](#submission), so a grade can be given to them
(an [Ajuste de nota](#ajuste-de-nota) or a grade on an unanswered question).

## Time slot

Type: domain

A course's recurring weekly meeting — a weekday and a start and end time. Carries
an authored slug (stable when the hour moves) and an optional title for the
syllabus line. Concrete dated meetings are its [Events](#event). A slot may
have none: office hours are a titled slot with no events.

## Tour

Type: tooling

Run of `pnpm run test:tour`: crawls every screen as each role and saves
screenshots and ARIA snapshots in `tmp/tour/<time>/`.

## Trabalho de correção

Also: grading job
Type: domain

One [Envio](#envio) in the queue of a [Worker](#worker), a `GradingJob`. Held
under a lease while a worker grades it.

## Trecho de edição

Also: edit stretch
Type: domain

Consecutive edits of a [Histórico de edição](#histórico-de-edição) grouped as
one item of the replay timeline (typing, paste, full delete), or a
[Lacuna de edição](#lacuna-de-edição).

## User

Type: domain

An account, holding a [Role](#role), a unique username, and external handles
(github id, school id) collected at invite acceptance. The username is immutable
because it is the foreign key courses reference for the instructor and a path
segment of every [Course URL](#course-url) that instructor owns.

## Verdict

Type: domain

The score of the newest grading pass (`Feedback`) on a
[Counting answer](#counting-answer). Regrades and rubric edits add passes; the
last one wins.

## Version freeze

Type: domain

Pinning the latest version on every unpinned question of an [Exam](#exam), at
its first attempt, its closing or its grade release. From then on a push keeps
the pins. A PRACTICE exam never freezes.

## Weight

Type: domain

A question's relative weight in an [Exam](#exam), from its mdq frontmatter
(default 1). Students see it as points out of 100 ("25/100"); the instructor's
question table shows the raw weight.

## Will-not-grade

Type: domain

An instructor's decision that an answer gets no grade (`WILL_NOT_GRADE`). It
counts as 0 in the total, shows as "Not graded" and is never pending.

## Worker

Type: platform

A process outside the server that runs the tests of a code question and
returns the runner report. Authenticates with a `BOT` [API key](#api-key).

---

# Translations

Terms the UI shows, one table per locale. Platform terms (Action, Rev, Spec...)
are not translated.

### pt-BR

| Term              | pt-BR                     |
| :---------------- | :------------------------ |
| Admin             | administrador             |
| API key           | chave de API              |
| Attachment        | anexo                     |
| Attendance        | presença                  |
| Classroom invite  | convite da turma          |
| Course            | turma                     |
| Discipline        | disciplina                |
| Edition           | período letivo            |
| Enrollment        | matrícula                 |
| Event             | aula                      |
| Event resource    | material da aula          |
| Exam              | avaliação                 |
| Exam (type EXAM)  | prova                     |
| Exam (type PRACTICE) | exercício              |
| Exam (type QUIZ)  | quiz                      |
| Grade column      | coluna de notas           |
| Grading bot       | corretor automático       |
| Instructions      | instruções                |
| Instructor        | docente                   |
| Invite            | convite                   |
| Passphrase        | frase-senha               |
| Personal invite   | convite individual        |
| Practice session  | sessão de exercício       |
| Question          | questão                   |
| Question version  | versão da questão         |
| Resource          | material                  |
| Response          | resposta                  |
| Role              | perfil                    |
| School id         | matrícula                 |
| Roll call         | chamada                   |
| Session           | sessão                    |
| Student           | estudante                 |
| Submission        | envio                     |
| Time slot         | horário                   |
| User              | usuário                   |
