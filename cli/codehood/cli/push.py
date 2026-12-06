"""
`codehood push`: sync a local course repository to the server. See
`dev/specs/to-do/push.md` and `docs/design/mapping-local-filesystem.md`.
"""

from __future__ import annotations

import sys
from collections.abc import Sequence
from dataclasses import replace
from pathlib import Path
from typing import Annotated, assert_never

import httpx
import typer
from pydantic import ValidationError

from .. import repo
from ..api.base import get_client
from ..models.repo import RepoConfig
from ..push.assignment import scan_assignments
from ..push.base import BaseState, BaseTarget, load_base, save_base
from ..push.calendar import allocate, parse_calendar
from ..push.component import scan_components
from ..push.component_build import BUILD_WAIT_SECONDS
from ..push.errors import (
    CalendarError,
    QuestionSourceError,
    RepositoryError,
    ResourceFileError,
    ResourceLinkError,
    SlugCollisionError,
)
from ..push.exam import ExamFile, inline_questions, scan_exams
from ..push.exclude import scan_excluded
from ..push.grades import GradesError
from ..push.links import (
    attach_repositories,
    attach_resources,
    rewrite_body_links,
    rewrite_event_links,
    rewrite_repository_links,
)
from ..push.ours import ours_warnings, resolve_ours
from ..push.plan import (
    DeleteAssignment,
    DeleteCalendarEvent,
    DeleteComponent,
    DeleteExam,
    DeleteGradeColumn,
    DeleteQuestion,
    DeleteRepository,
    DeleteResource,
    DeleteRollCall,
    DeleteTimeSlot,
    IgnoredExamPolicy,
    KeptAssignment,
    KeptCancelled,
    KeptDraftPublished,
    KeptExamLive,
    KeptForRollCall,
    KeptPinnedSlot,
    KeptRepository,
    LocalState,
    Notice,
    Plan,
    Rejected,
    ServerDrifted,
    UpsertAssignment,
    UpsertCalendarEvent,
    UpsertComponent,
    UpsertCourse,
    UpsertExam,
    UpsertGradeColumn,
    UpsertQuestion,
    UpsertRepository,
    UpsertResource,
    UpsertTimeSlot,
    Write,
    plan_sync,
)
from ..push.question import QuestionFile, scan_questions
from ..push.report import (
    describe_server_drifted,
    sync_exit_code,
    sync_lines,
    sync_summary,
)
from ..push.repository import scan_repositories
from ..push.resource import read_course_readme, scan_resources
from ..push.run import (
    HttpRepositoryApi,
    OpResult,
    apply,
    fetch_server_state,
    run_plan,
)
from ..push.unconsumed import (
    consumed_paths,
    excluded_paths,
    find_unconsumed,
    ignore_patterns,
    list_files,
    read_ignore,
)
from ..repo.file_tracker import scan_files
from .base import app
from .grades import read_grade_sheet, unmatched_warnings

__all__ = ["push"]

#: Ops a `--no-prune` run reports instead of running.
PRUNE_OPS = (
    DeleteResource,
    DeleteQuestion,
    DeleteTimeSlot,
    DeleteCalendarEvent,
    DeleteRollCall,
    DeleteGradeColumn,
    DeleteRepository,
    DeleteAssignment,
    DeleteComponent,
)


@app.command()
def push(
    path: Annotated[
        Path,
        typer.Argument(
            help="Course repository to push. Defaults to the current directory."
        ),
    ] = Path("."),
    dry_run: Annotated[
        bool,
        typer.Option("--dry-run", help="Print the plan; write nothing."),
    ] = False,
    prune: Annotated[
        bool,
        typer.Option(
            "--prune/--no-prune",
            help="Delete server entities whose local source is gone (default: on).",
        ),
    ] = True,
    drop_roll_calls: Annotated[
        bool,
        typer.Option(
            "--drop-roll-calls",
            help="Also delete the roll call of an event removed from the calendar.",
        ),
    ] = False,
    drop_repositories: Annotated[
        bool,
        typer.Option(
            "--drop-repositories",
            help="Delete server repositories whose folder is gone from repositories/.",
        ),
    ] = False,
    drop_assignments: Annotated[
        bool,
        typer.Option(
            "--drop-assignments",
            help=(
                "Delete server assignments whose file is gone from assignments/. "
                "One with teams asks before deleting the teams too."
            ),
        ),
    ] = False,
    no_wait: Annotated[
        bool,
        typer.Option(
            "--no-wait",
            help=(
                "Do not wait for the server to build the components this push "
                "sends; `codehood component status` shows the build later."
            ),
        ),
    ] = False,
    message: Annotated[
        str | None,
        typer.Option(
            "-m",
            "--message",
            help="Commit message for every repository this push changes.",
        ),
    ] = None,
    ours: Annotated[
        list[str] | None,
        typer.Option(
            "--ours",
            help=(
                "Settle the conflicts matching this glob, written <kind>/<key> "
                "(e.g. resource/intro), by sending the local version. "
                "Repeatable."
            ),
        ),
    ] = None,
) -> None:
    """
    Sync the repository's course row, repositories, assignments, components,
    calendar, resources, questions, exams and grade columns.
    """
    try:
        config = RepoConfig.open(repo.config_path(path))
        local = read_local_state(path, config)
    except (
        FileNotFoundError,
        ValidationError,
        CalendarError,
        SlugCollisionError,
        QuestionSourceError,
        ResourceLinkError,
        ResourceFileError,
        RepositoryError,
    ) as exc:
        typer.echo(f"error: {exc}", err=True)
        raise typer.Exit(code=1) from exc

    for warning in local.warnings:
        typer.echo(f"warning  {warning}", err=True)

    try:
        sync(
            path,
            config,
            local,
            dry_run=dry_run,
            prune=prune,
            drop_roll_calls=drop_roll_calls,
            drop_repositories=drop_repositories,
            drop_assignments=drop_assignments,
            message=message,
            ours=ours or [],
            build_wait=0.0 if no_wait else BUILD_WAIT_SECONDS,
        )
    except httpx.TransportError as exc:
        typer.echo(f"error: could not reach {config.server.url}: {exc}", err=True)
        raise typer.Exit(code=1) from exc


def sync(
    path: Path,
    config: RepoConfig,
    local: LocalState,
    *,
    dry_run: bool,
    prune: bool,
    drop_roll_calls: bool,
    drop_repositories: bool = False,
    drop_assignments: bool = False,
    message: str | None = None,
    ours: Sequence[str] = (),
    build_wait: float = BUILD_WAIT_SECONDS,
) -> None:
    """
    Read the server's state, plan the push, and run it or print it.

    Raises:
        typer.Exit: With code 1 when an operation or the grade columns failed.
        httpx.TransportError: When the server cannot be reached.
    """
    client = get_client(config.server.url)
    repositories = HttpRepositoryApi(client, local.discipline, local.course)
    try:
        server = fetch_server_state(
            local.discipline, local.course, client, repositories
        )
    except httpx.HTTPStatusError as exc:
        typer.echo(f"error: could not read the server's current state: {exc}", err=True)
        raise typer.Exit(code=1) from exc

    grades_failed = False
    try:
        sheet = read_grade_sheet(path, config, client=client)
    except GradesError as exc:
        for problem in exc.problems:
            typer.echo(f"error: grades: {problem}", err=True)
        grades_failed = True
        local = replace(local, grade_columns=None)
    except httpx.HTTPStatusError as exc:
        typer.echo(
            f"error: grades: could not read the course's grades: {exc}", err=True
        )
        grades_failed = True
        local = replace(local, grade_columns=None)
    else:
        for warning in unmatched_warnings(sheet.roster):
            typer.echo(f"warning  {warning}", err=True)
        local = replace(local, grade_columns=sheet.columns)

    target = BaseTarget.of(config)
    base = load_base(path, target)
    for warning in base.warnings:
        typer.echo(f"warning  {warning}", err=True)

    plan = plan_sync(
        local,
        base,
        server,
        drop_roll_calls=drop_roll_calls,
        drop_repositories=drop_repositories,
        drop_assignments=drop_assignments,
        message=message,
        ours=ours,
    )
    for warning in ours_warnings(plan, ours):
        typer.echo(f"warning  {warning}", err=True)
    plan = resolve_ours(plan, ours)

    for file in local.excluded:
        typer.echo(f"excluded  {file.path}")
    excluded_note = f", {len(local.excluded)} excluded" if local.excluded else ""
    for unconsumed in local.unconsumed:
        typer.echo(f"not pushed (no handler): {unconsumed}")
    # `sync_lines` renders the drift notices along with the pulls and conflicts.
    for notice in plan.notices:
        if not isinstance(notice, ServerDrifted):
            typer.echo(notice_line(notice))
    for line in sync_lines(plan):
        typer.echo(line)

    if dry_run:
        for op in plan.writes:
            typer.echo(f"planned  {describe(op)}")
        typer.echo(dry_run_summary(plan) + excluded_note)
        _echo_sync_summary(plan)
        if exit_code(plan, (), grades_failed=grades_failed):
            raise typer.Exit(code=1)
        return

    to_run: list[Write] = []
    skipped: list[Write] = []
    for op in plan.writes:
        (skipped if isinstance(op, PRUNE_OPS) and not prune else to_run).append(op)

    for op in skipped:
        typer.echo(f"skipped  {describe(op)} (--no-prune)")

    results: list[OpResult] = []
    try:
        for result in run_plan(
            to_run,
            discipline=local.discipline,
            course=local.course,
            client=client,
            repositories=repositories,
            confirm_force=confirm_force_delete,
            build_wait=build_wait,
        ):
            results.append(result)
            if result.skipped:
                typer.echo(f"skipped  {describe(result.op)} ({result.message})")
                continue
            if result.kept:
                typer.echo(f"warning  {result.message}")
                continue
            status = "ok" if result.ok else "failed"
            typer.echo(f"{status:>6}  {describe(result.op)}: {result.message}")
            for note in result.notes:
                typer.echo(note)
    finally:
        record_base(path, target, base, plan, results)

    failures = [
        result
        for result in results
        if (not result.ok and not result.skipped) or result.build_failed
    ]
    typer.echo(run_summary(plan, results, skipped=len(skipped)) + excluded_note)
    _echo_sync_summary(plan)
    if failures:
        typer.echo("failures:")
        for result in failures:
            typer.echo(f"  {describe(result.op)}: {result.message}")
    if grades_failed:
        typer.echo("grade columns were not pushed, see the errors above")
    if exit_code(plan, results, grades_failed=grades_failed):
        raise typer.Exit(code=1)


def record_base(
    path: Path,
    target: BaseTarget,
    base: BaseState,
    plan: Plan,
    results: list[OpResult],
) -> None:
    """
    Write the base the push leaves behind, and say so when it cannot.

    Runs even when the push stops halfway, so what already went through is
    not forgotten. A base that cannot be written costs the next push its
    memory, not this one its result.
    """
    state = apply(base, plan, results)
    if state == base and not base.warnings:
        return
    try:
        save_base(path, state, target)
    except OSError as exc:
        typer.echo(f"warning  could not record the base: {exc}", err=True)


def exit_code(
    plan: Plan, results: Sequence[OpResult], *, grades_failed: bool = False
) -> int:
    """
    The exit code of a push: failed when a question was rejected, a conflict
    remains, a write failed or the grade columns could not be computed.
    """
    failed = bool(plan.rejected) or grades_failed or bool(sync_exit_code(plan))
    return int(
        failed or any(not result.ok or result.build_failed for result in results)
    )


def _echo_sync_summary(plan: Plan) -> None:
    if summary := sync_summary(plan):
        typer.echo(summary)


def dry_run_summary(plan: Plan) -> str:
    """
    The summary line of a `--dry-run`: planned writes, apart from the
    rejected questions.
    """
    return (
        f"summary: {len(plan.writes)} operation(s) planned, 0 executed (--dry-run)"
        f"{_invalid_note(plan)}"
    )


def run_summary(plan: Plan, results: Sequence[OpResult], *, skipped: int) -> str:
    """
    The summary line of a push that ran: counts only writes, never notices.

    `skipped` is the number of writes `--no-prune` held back; `results` that
    were never attempted are counted apart.
    """
    attempted = [result for result in results if not result.skipped]
    failed = sum(1 for result in attempted if not result.ok)
    not_attempted = len(results) - len(attempted)
    return (
        f"summary: {len(attempted)} operation(s) executed, {failed} failed, "
        f"{skipped} skipped"
        f"{f', {not_attempted} not attempted' if not_attempted else ''}"
        f"{_invalid_note(plan)}"
    )


def _invalid_note(plan: Plan) -> str:
    return f", {len(plan.rejected)} invalid" if plan.rejected else ""


def read_local_state(path: Path, config: RepoConfig) -> LocalState:
    """
    Read a course repository into the value `plan_sync` diffs.

    Every read and every parse happens here, before the first network
    call, so a malformed repository costs nothing and writes nothing.

    Raises:
        FileNotFoundError: `codehood.toml`, `README.md` or `calendar.md` is
            missing. The mapping makes all three mandatory: the last two
            are the only source of the course's description and dates.
        CalendarError: `calendar.md` does not parse.
        SlugCollisionError: Two resources or two questions want one slug.
        QuestionSourceError: A test file or an attachment linked by a question
            or an exam cannot be read or is over the upload limit.
        RepositoryError: A folder under `repositories/` cannot be pushed.
        ResourceLinkError: A lesson links a missing resource or repository,
            or a resource body links a resource or question the push does
            not publish.
        ResourceFileError: An `info.yaml` or a `.url` file is malformed.
    """
    readme_path = path / "README.md"
    if not readme_path.exists():
        raise FileNotFoundError(
            f"no README.md at {path} -- it is the course description"
        )
    description, readme = read_course_readme(
        readme_path.read_text(encoding="utf-8"), config.course.description, readme_path
    )

    calendar_path = path / "calendar.md"
    if not calendar_path.exists():
        raise FileNotFoundError(
            f"no calendar.md at {path} -- it sets the course's start and end"
        )
    calendar = parse_calendar(calendar_path.read_text(encoding="utf-8"))
    allocation = allocate(calendar)

    key = config.key
    ignore = read_ignore(path)
    exclude = [*config.push.exclude, *ignore_patterns(path, ignore)]
    tracked = tuple(scan_files(path, exclude))
    files, gitignore = list_files(path)
    trees = tuple(scan_repositories(path, exclude))
    assignments = scan_assignments(path, [tree.slug for tree in trees])
    linked = attach_repositories(allocation.events, trees)
    extras = (readme,) if readme is not None else ()
    scanned = tuple(scan_resources(path, exclude, extras))
    questions = tuple(scan_questions(path, exclude))
    excluded = tuple(scan_excluded(path, exclude))
    resources = rewrite_body_links(
        attach_resources(linked, scanned, path),
        path,
        key,
        questions=questions,
        excluded=excluded,
    )
    exams = tuple(scan_exams(path, questions, excluded))
    components = scan_components(path, exclude)
    sources = [
        source
        for question in (*questions, *inline_questions(exams))
        if isinstance(question, QuestionFile)
        for source in question.sources
    ]
    sources.extend(
        source
        for exam in exams
        if isinstance(exam, ExamFile)
        for source in exam.sources
    )

    return LocalState(
        key=key,
        description=description,
        start=calendar.start,
        end=calendar.end,
        slots=calendar.slots,
        events=rewrite_repository_links(
            rewrite_event_links(linked, resources, path, key), key
        ),
        resources=resources,
        repositories=trees,
        assignments=assignments.items,
        components=components.items,
        questions=questions,
        exams=exams,
        excluded=(*excluded, *components.excluded),
        unconsumed=find_unconsumed(
            files,
            consumed=consumed_paths(tracked, sources=sources, root=path),
            excluded=excluded_paths(tracked),
            gitignore=gitignore,
            codehoodignore=ignore,
        ),
        warnings=(
            *allocation.warnings,
            *assignments.warnings,
            *components.warnings,
        ),
    )


def describe(op: Write) -> str:
    """
    Render one operation as the line `push` prints for it.
    """
    match op:
        case UpsertCourse():
            return f"course {op.discipline}/{op.course}"
        case UpsertResource():
            return f"resource {op.slug} ({op.data.type})"
        case DeleteResource():
            return f"delete resource {op.slug}"
        case UpsertQuestion():
            return f"question {op.slug}"
        case DeleteQuestion():
            return f"delete question {op.slug}"
        case UpsertExam():
            return f"exam {op.slug} ({op.payload['type']}, {op.status})"
        case DeleteExam():
            return f"delete exam {op.slug}"
        case UpsertTimeSlot():
            return f"time slot {op.slot.slug}"
        case DeleteTimeSlot():
            return f"delete time slot {op.slug}"
        case UpsertCalendarEvent():
            return f"event {op.event.week}/{op.event.time_slot} ({op.event.kind})"
        case DeleteCalendarEvent():
            return f"delete event {op.week}/{op.time_slot}"
        case UpsertGradeColumn():
            return f"grade column {op.column.slug} ({len(op.column.values)} values)"
        case DeleteGradeColumn():
            return f"delete grade column {op.slug}"
        case DeleteRollCall():
            return f"delete roll call {op.week}/{op.time_slot}"
        case UpsertRepository() | DeleteRepository():
            return describe_repository(op)
        case UpsertComponent():
            return f"component {op.slug} ({op.file_count} files)"
        case DeleteComponent():
            return f"delete component {op.slug}"
        case UpsertAssignment():
            return f"assignment {op.slug}"
        case DeleteAssignment():
            return f"delete assignment {op.slug}"


def describe_repository(op: UpsertRepository | DeleteRepository) -> str:
    """
    Render one repository operation as the line `push` prints for it.

    `UpsertRepository` reads `repository lab1: 3 files (1.2 MB), commit
    4f2a9c1`, with the first 7 hex digits of the local `tree_sha`.
    """
    match op:
        case UpsertRepository():
            count = len(op.tree.entries)
            noun = "file" if count == 1 else "files"
            return (
                f"repository {op.tree.slug}: {count} {noun} "
                f"({format_size(op.tree.size)}), commit {op.tree.tree_sha[:7]}"
            )
        case DeleteRepository():
            return f"delete repository {op.slug}"


def describe_notice(notice: Notice) -> str:
    """
    Render one notice as the text `push` prints after its `invalid` or
    `warning` prefix.
    """
    match notice:
        case Rejected():
            return f"{notice.kind} {notice.slug} ({notice.path.name}): {notice.reason}"
        case KeptDraftPublished():
            return (
                f"question {notice.slug} (its file marks a draft): kept "
                f"{notice.status}; hide it on the web or drop the `_`"
            )
        case KeptExamLive():
            wanted = f" (file says {notice.wanted})" if notice.wanted else ""
            return f"exam {notice.slug} kept at {notice.status}{wanted}"
        case IgnoredExamPolicy():
            return (
                f"exam {notice.slug}: {', '.join(notice.fields)} "
                "not sent, the server has no field for it"
            )
        case KeptPinnedSlot():
            events = ", ".join(f"{week}/{notice.slug}" for week in notice.weeks)
            plural = len(notice.weeks) > 1
            return (
                f"time slot {notice.slug} kept (event{'s' if plural else ''} "
                f"{events} {'are' if plural else 'is'} CANCELLED)"
            )
        case KeptForRollCall():
            return (
                f"event {notice.week}/{notice.time_slot} kept: it has a roll call "
                f"with {notice.attendances} attendance(s); use --drop-roll-calls "
                "to delete it"
            )
        case KeptRepository():
            return (
                f"repository {notice.slug} kept: its folder is gone; "
                "use --drop-repositories to delete it"
            )
        case KeptAssignment():
            return (
                f"assignment {notice.slug} kept: its file is gone; "
                "use --drop-assignments to delete it"
            )
        case KeptCancelled():
            return f"event {notice.week}/{notice.time_slot} kept: it is CANCELLED"
        case ServerDrifted():
            return describe_server_drifted(notice).removeprefix("warning  ")
        case _:
            assert_never(notice)


def notice_line(notice: Notice) -> str:
    """
    The line `push` prints for a notice: `invalid` when it fails the push,
    `warning` otherwise.
    """
    prefix = "invalid" if isinstance(notice, Rejected) else "warning"
    return f"{prefix}  {describe_notice(notice)}"


def is_interactive() -> bool:
    """
    Whether a person can answer a question at the terminal.
    """
    return sys.stdin.isatty()


def confirm_force_delete(slug: str, teams: int) -> bool:
    """
    Ask before deleting an assignment together with its teams and their
    repositories; without a terminal the answer is no.
    """
    if not is_interactive():
        return False
    return typer.confirm(
        f"assignment {slug} has {teams} team(s); deleting it also deletes them "
        "and their repositories. Delete them all?",
        default=False,
    )


def format_size(size: int) -> str:
    """
    A byte count in decimal units, e.g. `1.2 MB`.
    """
    if size < 1000:
        return f"{size} B"
    if size < 1_000_000:
        return f"{size / 1000:.1f} kB"
    return f"{size / 1_000_000:.1f} MB"
