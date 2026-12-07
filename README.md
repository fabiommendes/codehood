# Codehood [![codecov](https://codecov.io/gh/fabiommendes/codehood/graph/badge.svg?token=glsmeycRAV)](https://codecov.io/gh/fabiommendes/codehood)


Codehood is a simple Learning Management System (LMS) optimized for programmers
and geeky types. As an instructor, you should consider it if you like the idea
of storing your course in plain text files under version control and if you and
your students are comfortable with using it from the command line.

In Codehood, most course material is stored and crafted locally in a Git
repository. The instructor uses a CLI tool to synchronize with the remote server
and make updates and new content available to students. This includes questions,
exams, calendar, downloadable resources, and more.

Students mostly use Codehood as a regular web-based LMS. The CLI is available,
and might be the preferred way for some students, but it is not necessary.

This repository holds the server and, in [`cli/`](cli/), the CLI.


## How does it work?

If you are an instructor, start a new course by running `codehood init`. This
creates the scaffolding that the CLI uses to manage the course and synchronize
with the remote server. See [cli/README.md](cli/README.md) for the layout of a
course repository.

You can edit this content adding or modifying any resource. After the work is
done, run `codehood push` to synchronize the changes with the remote server.
The server never modifies the content, hence there is no `codehood pull`
command.

Once you update a resource, your students will see the changes immediately in their web browser. 


## Preparing the dev environment

You need pnpm and playwright pre-installed. Then, from a fresh clone:

```sh
pnpm run init
```

That installs the dependencies, writes a `.env`, creates and seeds the local
SQLite database and runs the code generators. It is idempotent, so you can
re-run it any time.

Then use one of the following, depending on what you want to do:

| Command              | Action                                      |
| :------------------- | :------------------------------------------ |
| `pnpm run init`      | Set the project up from scratch             |
| `pnpm run dev`       | Start local dev server at `localhost:4321`  |
| `pnpm run build`     | Build your production site to `./dist/`     |
| `pnpm run test:unit` | Run the tests that need no server           |
| `pnpm run test:e2e`  | Run the tests that drive the server         |
| `pnpm run test`      | Run both test scopes                        |
| `pnpm run lint`      | Run linter, typecheck, and story coverage   |
| `pnpm run manage`    | Run management CLI commands                 |
| `pnpm run db:reset`  | Reset the dev database and re-seed          |
| `pnpm run db:seed:cli` | Push the `pyxel101` course with `ch push` |
| `pnpm run clear`     | Reset the project to a freshly-cloned state |

### Configuration

An instance is described by `codehood.config.ts` at the root, validated by
`defineConfig` from `src/config/`. A deployment keeps its own file and points
`CODEHOOD_CONFIG` at it instead of editing this one.

| Key                           | Default               | Meaning                                                                 |
| :---------------------------- | :-------------------- | :---------------------------------------------------------------------- |
| `instance.publicUrl`          | `http://localhost:4321` | Build-time constant. Address of the instance, see [Deploying](#deploying). |
| `instance.locale`             | `en`                  | Build-time constant. One of the `locales` of `i18n/project.inlang/settings.json`. |
| `instance.timeZone`           | `America/Sao_Paulo`   | Build-time constant. Zone every instant is rendered in.                  |
| `instance.schoolIdPattern`    | empty (any id)        | Regex over the whole school id, e.g. `[0-9]{9}`.                         |
| `storage.resourceRoot`        | `./storage/resources` | Where resource blobs are written.                                        |
| `storage.attachmentLinkMode`  | `symlink`             | `symlink`, `hardlink` or `copy`.                                         |
| `storage.quota.instructor`    | `1gb`                 | Upload quota per instructor.                                             |
| `storage.quota.student`       | `200mb`               | Upload quota per student.                                                |
| `storage.repositoryRoot`      | `./storage/repos`     | Where the git repositories of teams are kept. Never served by the proxy. |
| `storage.autosaveRoot`        | `./storage/autosaves` | Where the autosave log of each exam is appended. Private, never served by the proxy; may not sit inside `resourceRoot`. |
| `storage.assignment.maxRepoBytes` | `50mb`            | Most a team repository may hold. An assignment may lower it.             |
| `storage.assignment.maxFileBytes` | `10mb`            | Largest file a push to a team repository may add.                        |
| `exam.autosaveIntervalMs`     | `30000`               | Longest a typed exam answer waits to be saved while the student keeps typing. Leaving the field, hiding the tab, the deadline and the submit save at once. |
| `runner.origin`               | null                  | Build-time constant. Origin of the code runner, see [Code runner origin](#code-runner-origin). |
| `runner.languages`            | `defaultRunners()`    | Build-time constant. Languages the runner runs, see [Runner languages](#runner-languages). |

Build-time constants are baked into the build: a changed value takes effect
with the next `pnpm run build`, and the dev server restarts by itself when the
file changes. The default file writes them as literals. The other keys are
read again at every boot, so the default file takes them from the
environment with `env("NAME", fallback)`, which treats a blank variable as
unset (`SCHOOL_ID_PATTERN`, `RESOURCE_ROOT`, `ATTACHMENT_LINK_MODE`,
`BLOB_QUOTA_INSTRUCTOR`, `BLOB_QUOTA_STUDENT`, `REPOSITORY_ROOT`,
`AUTOSAVE_ROOT`, `ASSIGNMENT_MAX_REPO`, `ASSIGNMENT_MAX_FILE`).

The time zone is not read from `TZ`: that variable also changes the Node
process's own default zone, for anything that skips an explicit `timeZone`.

A dev server on another port needs its own address. Write a file that
extends the default, and point `CODEHOOD_CONFIG` at it:

```ts
// tmp/codehood.4331.config.ts
import { defineConfig } from "@/config";
import base from "../codehood.config";

export default defineConfig({
	...base,
	instance: { ...base.instance, publicUrl: "http://localhost:4331" },
});
```

### Environment variables

Only process settings and secrets stay in the environment.

| Variable          | Required | Default              | Meaning                                                       |
| :---------------- | :------- | :------------------- | :------------------------------------------------------------ |
| `ENVIRONMENT`     | yes      | none                 | `dev`/`development` or `prod`/`production`. The server refuses to boot without it. |
| `DATABASE_URL`    | yes      | `file:./dev.db`      | SQLite database to open.                                       |
| `DATABASE_JOURNAL_MODE` | no | `wal`                | `wal` or `delete`, see below.                                  |
| `CODEHOOD_CONFIG` | no       | `codehood.config.ts` | Configuration file, relative to the root.                     |
| `DEBUG`           | no       | `false`              | Verbose error output.                                          |
| `LOG_ENV`         | no       | `false`              | Echo the resolved settings at startup. Set by `pnpm run dev`. |

The server opens the database in WAL with `synchronous=NORMAL`: a commit
appends to `<database>-wal` and the fsync is left to the checkpoint, which
takes a commit from milliseconds to a fraction of one. A power loss may drop
the last commits, never corrupt the file; a crash of the process alone loses
nothing. Recent data lives in the `-wal` file, so a backup must use SQLite's
online backup (`sqlite3 <database> ".backup <copy>"`) or `VACUUM INTO`, never
a plain copy of the `.db` file, and deleting a database means deleting its
`-wal` and `-shm` files with it. `DATABASE_JOURNAL_MODE=delete` goes back to
the rollback journal with an fsync per commit; the mode changes at the next
start of the server.

`ENVIRONMENT` deliberately has no default, and an empty value counts as
unset. It decides two things a deployment cannot afford to get wrong by
omission: whether the demo accounts (`admin`/`admin` and friends) may be
seeded at all, and whether the session cookie is sent with `Secure`. A
production deployment sets `ENVIRONMENT=prod` (or `production`); anything
else fails at startup with a message naming the variable.

An `.env` created before this variable existed will not have it. Add
`ENVIRONMENT="dev"` to it, or copy `.env.example` over.

Demo accounts are never created by a request. They come from
`pnpm run db:seed` (and the test runner), and only when `ENVIRONMENT=dev`.

`pnpm run db:seed:cli` adds a full course, `pyxel101/ada_<edition>`, through the
CLI rather than the services: it copies `cli/seed/pyxel101/` to `tmp/pyxel101/`
and runs `ch push` there as `ada`. The dev server must be running. See
`cli/seed/README.md`.

`pnpm run clear` deletes every generated artifact — `node_modules/`, the Prisma
client, the Astro cache, builds, test output, `dev.db` and the `storage/`
resource blobs — leaving only what git tracks. It keeps `.env` unless you pass
`--all`, and `--dry-run` lists what it would delete. `pnpm run init` brings the
project back afterwards.


## Deploying

A release is a git tag cut from `main`, built on any machine into a tarball
that a server runs with Node and a production `pnpm install`. Nothing is
built on the server, so a small one (1 vCPU, 1 GB) is enough.

```
pnpm run release minor                         # migrations, gate, bump, tag
git push origin main v0.2.0
pnpm run package v0.2.0 --out build/ --config deploy/codehood.config.ts \
  [--rehearse prod-copy.db]
```

- `pnpm run release <patch|minor|major|x.y.z>` writes the migration for the
  schema changes since the last release (`pnpm run db:migrate`), runs the
  gate (`pnpm run lint`, `pnpm test`, the CLI's tests), bumps `package.json`,
  `cli/pyproject.toml` and `workers/chalk-worker/pyproject.toml` to the same
  version, dates the "Unreleased" section of `CHANGELOG.md` and
  `cli/CHANGELOG.md`, then commits and tags `vX.Y.Z`, with the mdq commit in
  the tag message. Before the gate it requires `../mdq` to be the commit in
  `tools/config/mdq-ref`, clean and pushed (`pnpm run mdq:bump` adopts a new one), and the
  `mdq` release the CLI needs to be on PyPI. Pushing the tag publishes the CLI
  and then the worker to PyPI. It stops
  when a migration drops tables or columns; edit the migration to keep the
  data, or pass `--allow-data-loss`.
- `pnpm run package <tag>` builds the tag from a clean export, with the
  instance's configuration file (`--config`) in place of the tag's own. `--rehearse`
  applies the migrations to a copy of a database first, so a migration that
  breaks on real data fails here instead of on the server.
- On the server: unpack, `pnpm install --prod --frozen-lockfile`,
  `pnpm exec prisma migrate deploy`, then run `node dist/server/entry.mjs`
  (`HOST`/`PORT` pick the address) behind an HTTPS reverse proxy that sets
  `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-For`. Management
  commands run as `node dist/manage.mjs <command>`.

`pnpm run package` checks `instance.locale` before building and records the
address, locale and time zone in `RELEASE`. Tags older than
`codehood.config.ts` still read `PUBLIC_URL`, `CODEHOOD_LOCALE` and
`SERVER_TZ` from the environment; for newer tags those variables make it
fail. The server trusts the proxy's `X-Forwarded-*` headers only for the
`instance.publicUrl` host; with a wrong one, form posts fail Astro's origin
check and every client has the proxy's IP.

The proxy serves `storage.resourceRoot` as `/files/` straight from disk
(ADR 0010). Files there come from users, so that location must send
`X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox` for
anything but a PDF (the sandbox stops Chrome's PDF viewer), and
`Content-Disposition: attachment` for anything that is not an image or a PDF.
Otherwise an uploaded `.html` or `.svg` runs as a page on the app's origin.
With Caddy:

```caddy
handle_path /files/* {
	root * /srv/codehood/storage/resources
	header X-Content-Type-Options nosniff
	@notpdf not path *.pdf
	header @notpdf Content-Security-Policy "sandbox"
	@download not path *.png *.jpg *.jpeg *.gif *.webp *.pdf
	header @download Content-Disposition attachment
	file_server
}
```

Assignments keep one bare git repository per team in
`storage.repositoryRoot`, and the server runs the `git` binary on them
(ADR 0021):

- The server needs git 2.30 or newer on its `PATH`, and refuses to start
  without it.
- `storage.repositoryRoot` must sit on a volume mounted without `noexec`:
  the push rules live in a `pre-receive` hook under `<root>/_hooks/`, and
  git skips a hook it cannot execute and accepts the push. The server runs the
  hook once at start and refuses to start when it does not run; each push
  checks again that it is still executable and fails otherwise.
- Back up `storage.repositoryRoot` together with the database: either one
  alone loses the deliveries. The proxy must never serve that folder, unlike
  `storage.resourceRoot`.
- Students push to `/git/<token>/<slug>.git` and instructors clone from
  `/api/course/.../assignment/<slug>/team/<team>/git/`. On both paths the
  proxy must pass `POST` through without buffering the request or the
  response (nginx: `proxy_request_buffering off`, `proxy_buffering off`),
  allow a body as large as `storage.assignment.maxRepoBytes`
  (`client_max_body_size`), wait at least 60 s, and add no
  `WWW-Authenticate` header.
- `node dist/manage.mjs prune-team-repositories [--dry-run]` removes
  repository folders whose team is gone from the database.

Back up `storage.autosaveRoot` too: once `manage export-autosaves` moves the
old autosaves out of the database, the log there is their only copy.

### Interactive components

The server compiles the Elm components that instructors embed in course text
(ADR 0025). The build runs on the server, so the host needs:

- `elm` 0.19.2 in the `PATH`, or its path in `components.elm`.
- `bwrap` (bubblewrap), which hides the server's files from the build.
  Ubuntu 24.04 refuses user namespaces to programs without an AppArmor profile
  that allows them, and the apt package ships none: add one for
  `/usr/bin/bwrap` with `userns,`. Without a working `bwrap`, builds are
  unavailable unless `components.sandbox` is false, which is for development
  only.
- Outbound access to `package.elm-lang.org` and `github.com`, where the
  compiler downloads packages. The package `fabiommendes/codehood-component` is
  not downloaded: the CLI carries it.
- A writable `components.elmHome` (default `./storage/elm-home`), outside
  `storage.resourceRoot`, which the proxy serves.
- Optional: a delegated cgroup v2 (`systemd-run --user` able to set
  `MemoryMax`), which enforces `components.memory`. Without it the build
  runs with no memory limit, and the startup log says so.

The `components` block of `codehood.config.ts` has `enabled`, `elm`, `elmHome`,
`timeoutMs`, `memory`, `concurrency` and `sandbox`. At start the server logs
whether builds are available and whether they have a memory limit.

The compiler of components is the `codehood-components` npm package, pinned to
an exact version in `package.json` and installed by `pnpm install --prod`.
Failed builds are queued again with `node dist/manage.mjs components rebuild
[--course <course>]`; the same command is how a build is retried after a
network failure.

To update the CLI: publish the new version of `codehood-components` (every
change raises the version, which keys the build cache), put that exact version
in `package.json`, run `pnpm install` and `pnpm run components:fixtures`, and
commit both. A test fails while the seeded fixture was built by another
version. After the deploy, the queue builds again the components that were
built by the old version.

### Performance log

In production the server writes its performance to stdout as JSON lines, next
to its other events, so `journalctl -u codehood -o cat | jq` reads them. The
code is `src/instrumentation/perf/`.

| `event`        | When                                             | Main fields |
| :------------- | :----------------------------------------------- | :---------- |
| `request`      | Every request that reaches Astro                 | `id`, `route` (method and route pattern, never the URL), `status`, `ms`, `db` and `queries` (SQLite time and statements), `txWait`, `services`, `slowest`/`slowestMs`, `auth` (`session`, `cli`, `bot`, `anon`), `user`, `inFlight` |
| `slow-query`   | A SQL statement at or above `PERF_SLOW_QUERY_MS` | `ms`, `sql` (placeholders, no values), `op`, `id`, `route` |
| `slow-service` | A service call at or above `PERF_SLOW_SERVICE_MS`| `op` (`course.findMany`), `ms`, `nested`, `actor`, `id`, `route` |
| `stall`        | The event loop was held for `PERF_STALL_MS`      | `ms`, and the `op`, `id` and `route` last seen at work |
| `process`      | Every `PERF_INTERVAL_S`                          | `rssMb`, `heapMb`, `cpu`, `loopBusy`, `loopP50`/`loopP99`/`loopMax`, the interval's `requests`, `errors`, `queries`, `db`, `slowestQuery`, `txWaitMax`, `commits`/`commitP99`/`commitMax`, `dbBytes`, `walBytes`, `submissions`, `jobs` by state, `leases` |

The `op` of a `slow-query` is the service call that ran the statement, the
innermost when calls nest, also when a page calls services in parallel. One
exception: outside a transaction Prisma runs the `findUnique` of one tick as a
batch, and each statement of the batch carries the `op` of the call that asked
first.

| Variable               | Default               | Meaning                                  |
| :--------------------- | :-------------------- | :--------------------------------------- |
| `PERF_LOG`             | on when `ENVIRONMENT=prod` | `1` or `0` turns the whole log on or off |
| `PERF_SLOW_QUERY_MS`   | 100                   | Threshold of `slow-query`                |
| `PERF_SLOW_SERVICE_MS` | 100                   | Threshold of `slow-service`              |
| `PERF_STALL_MS`        | 200                   | Threshold of `stall`                     |
| `PERF_INTERVAL_S`      | 60                    | Seconds between two `process` lines      |

How to read it:

- SQLite runs synchronously, so `db` is time the event loop was held, and one
  slow statement makes every request in flight slow. Start from `slow-query`,
  `stall` and `loopMax`, and only then look at the `ms` of each route.
- `ms` is wall time: it includes waiting for a busy loop. `slowestMs` includes
  the nested calls and the wait for the transaction mutex (`txWait`).
- `commitP99` is the cost of the disk's `fsync`.
- Static files are served before Astro and have no line.

```sh
# The slowest routes between 15:20 and 15:40.
journalctl -u codehood -o cat --since 15:20 --until 15:40 \
  | jq -sc 'map(select(.event == "request")) | group_by(.route)
      | map({route: .[0].route, n: length, max: (map(.ms) | max),
             db: (map(.db) | add)}) | sort_by(-.max) | .[:10][]'
```

`pnpm exec tsx test/perf/routes.ts <file or dir>` ranks the routes of a log by
mean time per request, with the largest time, the time in SQLite and the
number of statements; `--sort max|db|queries|total` changes the order and
`--user` keeps one user's requests. A route with hundreds of statements, or
whose largest time is far above its mean, loads more as the data grows.

Every response carries its `id` in `X-Request-Id`, and a request that arrives
with that header keeps the id. Let the proxy mint it and log its own view, to
tell a 502 of the proxy from a slow answer of the app. With Caddy:

```
codehood.example {
	log {
		output file /var/log/caddy/codehood.log
		format json
	}
	reverse_proxy 127.0.0.1:4321 {
		header_up X-Request-Id {http.request.uuid}
	}
}
```

The access log has `duration` and the upstream's status; add
`{http.request.uuid}` to it with a `log_append request_id {http.request.uuid}`
directive.

### Runner languages

Each language of the code runner is a plugin, listed in `runner.languages`.
Without that key an instance runs `defaultRunners()`: Python, JavaScript and
TypeScript. The others ship in `src/runner/plugins/` and are added by name:

```ts
import { defaultRunners, elm, lua, prolog } from "@/runner/plugins";

export default defineConfig({
	runner: { languages: [...defaultRunners(), lua(), prolog(), elm()] },
});
```

A plugin is a `defineRunner({...})` object that points at its driver,
editor support and optional build step; the build bundles only the listed
ones. The contract lives in `packages/runner-api` (`@codehood/runner-api`):
plugins import the descriptor from its root, drivers import
`@codehood/runner-api/driver` and nothing else from Codehood. The runner
itself (sandbox, protocol, host, bundle build) is `packages/runner`
(`@codehood/runner`); the plugins that ship with Codehood, each with its
descriptor, driver, editor support and runtime, are in `src/runner/plugins/`. The design is in
`dev/rfc/runners-como-plugins.md`.

### Code runner origin

The browser runs student code in a frame served from its own origin, so that
code never shares cookies or storage with the app. The same Node process
serves it, under `/runner/`, at the host given by `runner.origin`
(e.g. `https://runner.example.net`).

- A separate registrable domain is the recommended default. A subdomain of the
  app's domain also works, but only with the `__Host-session` cookie, which
  production already uses.
- `runner.origin` must be https and differ from `instance.publicUrl`. Null
  in production, code execution is off: `/runner/` answers 404.
- The reverse proxy **must** restrict the runner host to `/runner/`. Files of
  `public/` and `/_astro/` are answered before the middleware, on any host, so
  only the proxy can keep the runner origin from serving the app's assets.
- The proxy must pass `Host` or `X-Forwarded-Host` with the runner's host;
  without it the server cannot tell the two origins apart.

```nginx
server {
    server_name runner.example.net;
    # TLS as for the app
    location /runner/ {
        proxy_pass http://127.0.0.1:4321;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location / { return 404; }
}
```

In development and tests the app runs on `localhost` and the runner on
`127.0.0.1`, which are different sites on the same process.

Migrations are written only at release time. Development keeps using
`prisma db push`, so the history holds one migration per release instead of
one per schema edit.

## Architecture and Tech Stack

The Codehood server is built with [Astro](https://astro.build/). It uses the
following tech stack:

| Layer             | Technology                                                                       |
| :---------------- | :------------------------------------------------------------------------------- |
| Frontend          | [Astro](https://astro.build/)                                                    |
| Rest API          | In-house Astro dynamic endpoints                                                 |
| Database          | [Prisma](https://www.prisma.io/) ORM with SQLite                                 |
| Validation        | [Zod](https://zod.dev/)                                                          |
| Auth              | In-house: Argon2id + session cookies + API keys |
| CSS               | [DaisyUI](https://daisyui.com/) and TailwindCSS                                  |
| Components        | [SolidJS](https://www.solidjs.com/)                                              |
| Integration Tests | [Playwright](https://playwright.dev/)                                            |
| Linter and QA     | [Biome](https://biomejs.dev/)                                                    |


## Project Structure

See the "Project layout" table in `AGENTS.md` for a complete breakdown of directories and their purpose.


## Contributing

See [CONTRIBUTING.md](.github/CONTRIBUTING.md). Report security problems as described in
[SECURITY.md](.github/SECURITY.md).


## License

The server is licensed under the [GNU Affero General Public License v3.0 or
later](LICENSE). The CLI in `cli/` is licensed under the [MIT License](cli/LICENSE).
