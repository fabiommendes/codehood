# URL structure

How the Codehood server lays out its URLs, and the rules a new route has to
respect. Read it before adding any top-level route: the root namespace is
shared with course content and collisions fail silently.

The grammar itself is not repeated here. `src/urls/constants.ts` holds the
regexes and the reserved-name set; `src/urls/parsing.ts` holds the parsers.
Those are the source of truth.

## Building links: the route registry

Code links to its own pages through `urls` (`src/urls/routes.ts`), one
function per route, instead of writing the path:

```ts
import { urls } from "@/urls";
<a href={urls.admin.users()}>
```

Each function returns an `Href`, a string marked so that a plain string is
not one: a prop typed `Href` only takes a URL built here. Each function also
carries its `pattern`, typed `UrlPattern`: the union of every route under
`src/pages/`, which the `urlPatterns()` integration (`src/urls/integration.ts`)
writes to `src/generated/url-patterns.ts` whenever Astro resolves the routes
(`astro sync`, `astro dev`, `astro build`). A pattern no page serves fails the
typecheck. Routes are declared with `route(pattern, query?)`: the parameters
come from the pattern (`urls.invite({ token })`), the query from
`query<{ next?: string }>()`, and both are encoded there.

The pages of a course hang from `urls.course(ref)`, which takes a `CourseRef`
and the slugs below it:

```ts
const course = urls.course(ref); // also `links`, from loadCourse()
course.roster();
course.repository(slug, ["src", "main.py"]);
course.exam(slug).gradingQuestion(question, { view: "list", names: true });
```

A component that links to several pages of a course takes `course: CourseUrls`
(or `exam: ExamUrls`), never a base `href` to append to. A Solid island takes
`courseRef: CourseRef` instead, since its props must be serializable, and calls
`urls.course()` itself. `withAnchor(href, id)` adds a fragment and
`withSearch(href, search)` a query built by a codec of its own (the question
bank's filters); both keep the `Href`. `currentPage(Astro.url)` is the path
of the page being shown, for links that change only its query (pagination,
sorting). Appending a string to an `Href` gives a plain `string`.

`test/url-registry.spec.ts` covers what types cannot. For each prefix in its
`MIGRATED_PREFIXES`, it checks that every page under the prefix is registered
and that no code outside `src/urls/` writes the path as a string literal
(comments are allowed). Course paths start with parameters, so for them it
rejects any interpolation followed by a static segment of a course page
(`${x}/roster`, `${x}/exams`).

Markup links through `<Link>` (`src/components/ui/Link.astro`, or
`src/components/ui/Link` in an island), the only place that writes `<a>`. Its
`href` is a `LinkTarget`: an `Href`, an `external(url)` for another site or a
`mailto:`, or an `anchor(id)` for a fragment of the same page. A message
rendered with `set:html` takes its links from `linkHtml(href, text)`
(`@/i18n`). The same spec fails on any `<a` in a `.astro` or `.tsx` file
outside the two `Link` components.

Pages under `/design/playground/` come and go, so they are not registered:
`playgroundPage(path)` links to one. The decision and the alternatives left
out are in ADR 0022 (`dev/adr/0022-rotas-tipadas-pelo-registro-urls.md`).

## The root namespace belongs to disciplines

A course is addressed as `/<discipline-slug>/<username>_<edition>`:

```
/cs101/ada_2026-1          Ada's 2026 first-term edition of CS 101
/cs101/turing_2026-1       Turing's parallel section, same term
/algorithms/hopper_2027    an edition identified by year alone
```

Those three parts are exactly the columns in `Course`'s unique constraint,
`@@unique([disciplineSlug, instructorId, edition])`, forming a natural key
relationship. It also means the CLI can build a course URL from local
configuration without asking the server for an id first. `

The discipline slugs compete with every system route for the same first path
segment, hence we reserve certain top-level names. See "Reserved top-level
names" below.

### Parsing the course segment

The course segment splits at its **last** underscore. Editions cannot contain
one, so the tail is always the edition and the head is always the username —
including for the usernames that contain an underscore themselves.

A malformed segment is a 404, not a 400. A well-formed segment naming no
course is also a 404. A course that exists but that you neither take nor teach
is a 403, and the page says so. Course existence is not a secret in an LMS, and
telling a student "you are not enrolled in this course" is more use to them
than pretending the page was never there.

### Sub-routes

Everything belonging to a course hangs off its address:

| Path                                                | Who sees it |
| :-------------------------------------------------- | :---------- |
| `/<course>`                                         | everyone    |
| `/<course>/exams`, `/<course>/exams/<slug>`         | everyone    |
| `/<course>/resources`, `/<course>/resources/<slug>` | everyone    |
| `/<course>/schedule`                                | everyone    |
| `/<course>/questions`, `/<course>/questions/<slug>` | instructor  |
| `/<course>/roster`                                  | instructor  |
| `/<course>/manage`                                  | instructor  |

Every one of these renders the same tab strip (`CourseHeader.astro`,
`courseTabs()` in `src/ui/course-tabs.ts`); which tabs show up is a function
of the course and the viewer, not of which URL they typed. A student never sees
the instructor tabs and gets a 403 if they follow the link anyway.
`/<course>/manage` has no tab and redirects to `/<course>/roster`.

Instructor-only pages live under the course rather than in a separate
`/teaching/` tree. Two reasons. Every course link works the same way regardless
of who is following it, and an instructor can open the plain course URL to see
what their students see. There is no `/invite` route for issuing one —
generating a classroom join code lives on the Students tab.

`/<discipline-slug>` on its own is not routed yet. It is reserved for a future
page listing every edition of a discipline. Do not use it for anything else.

## GrammarThe
- **Discipline slug** — lowercase letters, digits and hyphens. Starts with a
  letter, so a slug can never collide with the numeric error pages; ends with a
  letter or digit, so no trailing hyphen. It must also survive the reserved-name
  check below.
- **Username** — lowercase letters, digits, hyphens and underscores. A username
  is a path segment, so the rule is enforced wherever one enters the system
  (`admin.createUser`, `acceptInvite`), and `userUpdate` does not carry
  `username` at all: an account's name cannot change after it exists.
  `userSchema.username` stays a plain `z.string()` — it is also the `returns:`
  schema on four service methods, and an output validator's job is the shape,
  not re-checking a constraint already enforced on write
  (ADR 0006, `dev/adr/0006-validacao-de-entrada-e-saida-nos-services.md`).
- **Edition** — either a four-digit year, or a year and a term number joined by
  a hyphen: `2026`, `2026-1`, `2026-2`, `2026-0`. No leading zero on the term
  number, so `2026-1` and `2026-01` cannot both exist and point at different
  courses.

## Reserved top-level names

`RESERVED_SLUGS` in `src/urls/constants.ts` lists the names a discipline slug
must not equal. It covers the routes that exist today plus a buffer of names we
have not used yet but will not give away.

Astro resolves static routes before dynamic ones. A discipline slugged `design`
would not throw an error or produce a warning. `/design` would keep serving the
design system showcase, and every course under that discipline would become
quietly unreachable. The failure is invisible until a student reports that
their course link opens somebody's color palette.

So the rule runs in both directions. Adding a discipline checks the reserved
list. **Adding a top-level route means adding its name to `RESERVED_SLUGS` in
the same commit**, and checking that no existing discipline already claims it.

## System routes

| Route                    | Auth   | Purpose                                               |
| :----------------------- | :----- | :---------------------------------------------------- |
| `/`                      | public | landing page                                          |
| `/login`                 | public | sign in                                               |
| `/invite/[token]`        | public | redeem an invite, set a password                      |
| `/c/[rollCallId]/[code]` | public | roll call check-in link (the QR); logs in or signs up |
| `/check-in`              | user   | type a roll call code                                 |
| `/getting-started`       | public | onboarding notes                                      |
| `/courses`               | user   | every course you take or teach                        |
| `/calendar`              | user   | schedule across all your courses                      |
| `/profile`               | user   | your own account, password, API keys                  |
| `/admin`, `/admin/*`     | admin  | administration                                        |
| `/design`, `/design/*`   | public | design system showcase                                |
| `/api/docs`              | public | REST API reference (Swagger UI)                       |
| `/openapi.json`          | public | the OpenAPI document                                  |
| `/rpc/docs`              | public | RPC API reference                                     |
| `/openrpc.json`          | public | the OpenRPC document                                  |
| `/files/<hash>[/<name>]` | none   | resource blobs — no auth check by design (ADR 0010)    |
| `/git/<token>/<slug>.git/...` | token | read-only git protocol of a course repository, and smart git protocol (clone and push) of a team repository; the token is the credential, any failure is 404 |
| `/<course>/repositories/<slug>.zip` | user | zip of a repository head, needs `course.read-contents` |
| `/403`, `/404`, `/500`   | public | error pages                                           |

`/courses` keeps its name even though no course URL contains it. It is a
listing page, and it is on the reserved list, so nothing collides.

## API, RPC and actions

REST endpoints for the UI, CLI and grading bots live under `/api/`, authenticated
with a session cookie OR `Authorization: Bearer <key>`, never both. Unsafe
REST and RPC requests with a foreign Origin require a validated Bearer key;
form-like requests without Bearer require the server's own Origin. JSON without
Origin remains accepted. The live set of paths is
`src/api/registry/route-patterns.json`, generated from the route registry;
`src/api/README.md` covers how they are declared.

A course is addressed in the API by the same natural key it uses on the web, so
the CLI builds one string and uses it for both. There is no `/api/course/<id>`.
Course-scoped endpoints hang off that address the way the web pages do
(`/api/course/<discipline>/<username>_<edition>/{resource,question,exam,time-slot,calendar-event}`)
and never take the course in a body or query string. A resource's slug is
flat, so it is always exactly one segment; the CLI normalizes repository paths
into that form. Everything
else under `/api/` is addressed by a single segment carrying its primary key.

The status codes deliberately differ from the web app, which rounds a malformed
course URL down to a 404:

| Case                                | Web  | API  | Exception   |
| :---------------------------------- | :--- | :--- | :---------- |
| Segment does not match the grammar  | 404  | 400  | InvalidData |
| Grammar matches, no such course     | 404  | 404  | NotFound    |
| Course exists, actor may not see it | 403  | 403  | NotAllowed  |

Course-scoped endpoints use the same table for the course part of the address,
lists included: a client that names a course it may not see gets 403, not an
empty array.

A person typing a URL cannot act on a 400. The CLI can: `ada_not-a-year` is
malformed local configuration, and reporting it as "no such course" sends the
user hunting for the wrong problem.

`POST /rpc` carries the JSON-RPC surface for verb-shaped operations REST would
have to invent a resource for. Methods are named `namespace.verb` and live in
`src/rpc/`. The authenticated `rest.batch` method bridges homogeneous JSON
REST operations through the same route views, without internal HTTP. It runs
sequentially with individual results and partial success; see
`rest.batch` in `src/api/README.md`.

Astro Actions post to `/_actions/<namespace>.<name>` and are called through
`Astro.callAction` or the `actions` client import rather than by URL. Current
namespaces are `auth`, `profile`, `admin`, `course`, `exam`, `gradeColumn`,
`grading`, `question`, `regrade`, `report`, `repository`, `rollCall` and
`checkIn`. The path is Astro's,
not ours, but `_actions` is on the reserved list because it occupies a first
segment.
