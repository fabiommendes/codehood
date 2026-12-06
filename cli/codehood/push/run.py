"""
The imperative shell of `codehood push`.

The only thing in `codehood/push/` that touches HTTP: `fetch_server_state`
reads what the server currently holds, so `plan.plan_sync` can diff
against it; `run_plan` executes a plan one `Write` at a time.

This module is also the single place the core's `ResourceData` is
translated into the generated request models, so a change to the server's
union lands here and nowhere else.
"""

from __future__ import annotations

import json
import warnings
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Protocol, cast
from urllib.parse import quote

import httpx
from pydantic import JsonValue

from ..api import generated
from ..api.base import CodehoodAPIError, auth_headers, query_params
from ..api.pages import read_all
from ..api.teams import list_teams
from ..grades import ExamResult, ExamState
from ..models.base import Model
from .base import BaseEntry, BaseState
from .component_build import (
    BUILD_WAIT_SECONDS,
    BuildOutcome,
    describe_build,
    wait_for_build,
)
from .exam import ExamStatus
from .grades import ServerStudent
from .plan import (
    BaseUpdate,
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
    EntityKind,
    Plan,
    ServerEvent,
    ServerExam,
    ServerQuestion,
    ServerState,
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
)
from .project import (
    RemoteEntry,
    project_assignment,
    project_calendar_event,
    project_component,
    project_course,
    project_exam,
    project_grade_column,
    project_question,
    project_resource,
    project_time_slot,
)
from .question import MAX_UPLOAD_BYTES, QuestionStatus
from .repository import RepositoryEntry, batch_entries
from .resource import CodeData, FileData, LinkData, MdData, ResourceData
from .wire import (
    event_payload,
    grade_column_payload,
    time_slot_payload,
    wire_question,
)

__all__ = [
    "ConfirmForce",
    "HttpRepositoryApi",
    "OpResult",
    "RepositoryApi",
    "apply",
    "describe_failure",
    "fetch_server_state",
    "fetch_students",
    "run_plan",
]

#: The generated request-side members of `Resource.data`. The `FILE` member
#: exists twice in the spec -- the upload shape (`filename` plus `buffer`)
#: and the read-back shape (`link`, `mimeType`, `filename`) -- so the
#: generator qualifies both by the schema that owns them:
#: `ResourceCreateDataFile` is the one a push sends.
type RequestData = (
    generated.DataMd
    | generated.DataCode
    | generated.ResourceCreateDataFile
    | generated.DataLink
)

#: Whether to delete an assignment with its teams, given its slug and how many
#: teams it has.
type ConfirmForce = Callable[[str, int], bool]

#: What each cell of the server's grades table is called in `ExamResult`.
EXAM_STATES: dict[str, ExamState] = {
    "total": "graded",
    "pending": "pending",
    "in-progress": "in_progress",
    "missed": "missed",
    "empty": "not_held",
}


@dataclass(frozen=True)
class OpResult:
    """
    The outcome of executing one `Write`.
    """

    op: Write
    ok: bool
    message: str
    #: The operation was never attempted because an earlier one it depends
    #: on failed. Always paired with `ok=False`.
    skipped: bool = False
    #: The `rev` and `updatedAt` the server answered the write with, when it
    #: answered with the stored entity.
    rev: str | None = None
    updated_at: str | None = None
    #: A delete the user declined: nothing failed and nothing changed, so the
    #: base keeps its entry.
    kept: bool = False
    #: Lines to print after the result's own, such as the state of a build.
    notes: tuple[str, ...] = ()
    #: The write went through but the server's build of it failed.
    build_failed: bool = False


class RepositoryApi(Protocol):
    """
    The repository endpoints of one course, as `run.py` uses them.

    A seam: tests can pass a fake. `HttpRepositoryApi` is the real one. Every method
    raises `httpx.HTTPStatusError` (or `CodehoodAPIError`) on a refused
    request.
    """

    def list_trees(self) -> Mapping[str, str | None]:
        """
        `GET .../repository`: slug -> `tree`, `None` before the first commit.
        """
        ...

    def upsert(self, slug: str) -> None:
        """
        `PUT .../repository` with `{slug}`.
        """
        ...

    def missing(self, hashes: Sequence[str]) -> list[str]:
        """
        `POST /api/blob/missing`: the sha-256 hashes the server lacks.
        """
        ...

    def upload(self, slug: str, entries: Sequence[RepositoryEntry]) -> None:
        """
        `POST .../repository/<slug>/files`: one multipart request, one part
        per file, named by its sha-256.
        """
        ...

    def commit(
        self, slug: str, entries: Sequence[RepositoryEntry], message: str | None
    ) -> str | None:
        """
        `POST .../repository/<slug>/commit`; returns the new `head`.
        """
        ...

    def delete(self, slug: str) -> None:
        """
        `DELETE .../repository/<slug>`.
        """
        ...


class HttpRepositoryApi:
    """
    `RepositoryApi` over the REST API. Listing, upsert, delete and `missing`
    use the generated client; the multipart upload and the commit are
    hand-written because the generator handles neither a multipart body nor
    an array of inline objects.
    """

    def __init__(self, client: httpx.Client, discipline: str, course: str) -> None:
        self.client = client
        self.discipline = discipline
        self.course = course

    def list_trees(self) -> Mapping[str, str | None]:
        """
        See `RepositoryApi.list_trees`.
        """
        items = read_all(
            generated.repository_list,
            discipline=self.discipline,
            course=self.course,
            client=self.client,
        )
        return {item.slug: item.tree for item in items}

    def upsert(self, slug: str) -> None:
        """
        See `RepositoryApi.upsert`.
        """
        generated.repository_upsert(
            discipline=self.discipline,
            course=self.course,
            body=generated.RepositoryCreate(slug=slug),
            client=self.client,
        )

    def missing(self, hashes: Sequence[str]) -> list[str]:
        """
        See `RepositoryApi.missing`.
        """
        result = generated.blob_missing(
            body=generated.BlobMissingInput(hashes=list(hashes)), client=self.client
        )
        return list(result.missing)

    def upload(self, slug: str, entries: Sequence[RepositoryEntry]) -> None:
        """
        See `RepositoryApi.upload`. Reads each file from `entry.source`.
        """
        parts = {entry.sha256: entry.source for entry in entries}
        files = [
            (sha256, (sha256, source.read_bytes(), "application/octet-stream"))
            for sha256, source in parts.items()
        ]
        # Built apart from the client: its default `Content-Type: application/json`
        # would hide the multipart boundary `httpx` computes.
        request = httpx.Request(
            "POST",
            self.client.base_url.join(self._url(slug, "files")),
            files=files,
            headers=auth_headers(self.client),
        )
        self.client.send(request).raise_for_status()

    def commit(
        self, slug: str, entries: Sequence[RepositoryEntry], message: str | None
    ) -> str | None:
        """
        See `RepositoryApi.commit`.
        """
        body: dict[str, object] = {
            "tree": [
                {"path": entry.path, "mode": entry.mode, "hash": entry.sha256}
                for entry in entries
            ]
        }
        if message is not None:
            body["message"] = message
        response = self.client.post(
            self._url(slug, "commit"), json=body, headers=auth_headers(self.client)
        )
        response.raise_for_status()
        head = response.json().get("head")
        return head if isinstance(head, str) else None

    def delete(self, slug: str) -> None:
        """
        See `RepositoryApi.delete`.
        """
        generated.repository_delete(
            discipline=self.discipline,
            course=self.course,
            slug=slug,
            client=self.client,
        )

    def _url(self, *parts: str) -> str:
        base = f"/api/course/{self.discipline}/{self.course}/repository"
        return "/".join((base, *(quote(part, safe="") for part in parts)))


def fetch_server_state(
    discipline: str,
    course: str,
    client: httpx.Client,
    repositories: RepositoryApi | None = None,
) -> ServerState:
    """
    Read what the server currently holds for a course.

    The mapping's `cli.course.preSync` RPC does not exist on the server
    (see `ROADBLOCKS.md`), so this reads the list endpoints instead: `GET
    /api/course/{discipline}/{course}` for the course, then `.../resource`,
    `.../question`, `.../time-slot`, `.../calendar-event` and
    `.../grade-column`; `.../roll-call` adds each event's attendance count.
    The listings carry whole bodies, so each entity becomes a `RemoteEntry`
    (see `project.py`) without a request of its own: a course costs six
    listings, seven when it has events, plus the repository listing, each
    one request per page.
    `repositories` gives `slug -> tree`; without it no repository is listed.

    A time slot carries no `ref` column server-side, so its entry has no
    `rev`.

    Returns:
        A course that does not exist yet reports nothing at all,
        regardless of what those listings themselves would say.
    """
    try:
        remote_course = generated.read_course(
            discipline=discipline, course=course, client=client
        )
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code != 404:
            raise
        return ServerState(course_exists=False)

    resources = read_all(
        generated.list_resource, discipline=discipline, course=course, client=client
    )
    questions = _list_questions(discipline, course, client)
    exams = read_all(
        generated.list_exam,
        discipline=discipline,
        course=course,
        statuses=["DRAFT", "SCHEDULED", "ONGOING", "COMPLETED"],
        client=client,
    )
    time_slots = read_all(
        generated.list_timeslot, discipline=discipline, course=course, client=client
    )
    calendar_events = read_all(
        generated.list_calendar_event,
        discipline=discipline,
        course=course,
        client=client,
    )
    grade_columns = read_all(
        generated.list_grade_column, discipline=discipline, course=course, client=client
    )
    assignments = read_all(
        generated.assignment_list, discipline=discipline, course=course, client=client
    )
    components = read_all(
        generated.list_component, discipline=discipline, course=course, client=client
    )
    # A roll call hangs off a calendar event, so none can exist without one.
    roll_calls = (
        {
            (roll_call.week, roll_call.time_slot): len(roll_call.attendances)
            for roll_call in read_all(
                generated.list_roll_call,
                discipline=discipline,
                course=course,
                client=client,
            )
        }
        if calendar_events
        else {}
    )
    return ServerState(
        course_exists=True,
        course=RemoteEntry(
            project_course(remote_course),
            rev=remote_course.rev,
            updated_at=remote_course.updated_at,
        ),
        resources={
            resource.slug: RemoteEntry(
                project_resource(resource),
                rev=resource.rev,
                updated_at=resource.updated_at,
            )
            for resource in resources
        },
        questions={
            str(question["slug"]): _server_question(question)
            for question in questions
            if question["status"] != "ARCHIVED"
        },
        exams={
            exam.slug: ServerExam(
                entry=RemoteEntry(
                    project_exam(exam), rev=exam.rev, updated_at=exam.updated_at
                ),
                status=cast(ExamStatus, exam.status),
            )
            for exam in exams
        },
        time_slots={
            slot.slug: RemoteEntry(
                project_time_slot(slot), rev=None, updated_at=slot.updated_at
            )
            for slot in time_slots
        },
        calendar_events={
            (event.week, event.time_slot.slug): _server_event(
                event, roll_calls.get((event.week, event.time_slot.slug))
            )
            for event in calendar_events
        },
        grade_columns={
            column.slug: RemoteEntry(
                project_grade_column(column),
                rev=column.rev,
                updated_at=column.updated_at,
            )
            for column in grade_columns
        },
        repositories=dict(repositories.list_trees()) if repositories else {},
        assignments={
            assignment.slug: RemoteEntry(
                project_assignment(assignment),
                rev=assignment.rev,
                updated_at=assignment.updated_at,
            )
            for assignment in assignments
        },
        components={
            component.slug: RemoteEntry(
                project_component(component),
                rev=component.rev,
                updated_at=component.updated_at,
            )
            for component in components
        },
    )


def fetch_students(
    discipline: str, course: str, client: httpx.Client
) -> tuple[ServerStudent, ...]:
    """
    Read every enrolled student with their result at every exam.

    Returns:
        Nothing for a course the server does not have yet: it has no
        student to grade, and the columns are pushed empty.
    """
    try:
        report = generated.course_grades(
            discipline=discipline, course=course, client=client
        )
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code != 404:
            raise
        return ()
    return tuple(_server_student(item) for item in report.students)


def run_plan(
    ops: Iterable[Write],
    *,
    discipline: str,
    course: str,
    client: httpx.Client,
    repositories: RepositoryApi | None = None,
    confirm_force: ConfirmForce | None = None,
    build_wait: float = BUILD_WAIT_SECONDS,
) -> Iterator[OpResult]:
    """
    Execute a plan, yielding one result per operation.

    A failure executing an operation is caught and reported as a failed
    `OpResult`; the remaining operations still run -- a sync is not
    atomic, see `push.md`, "The contract". The exception is the course
    row's own `PUT`: every other operation hangs off the course, so after
    it fails the rest come back as skipped results, never attempted.

    Repository ops go through `repositories`, `HttpRepositoryApi` over
    `client` by default. `confirm_force` answers whether to delete an
    assignment together with its teams, given its slug and the number of
    teams; without it the assignment is never forced. `build_wait` is how
    many seconds to wait for the server to build a pushed component; zero
    waits for none.
    """
    api = repositories or HttpRepositoryApi(client, discipline, course)
    ops = list(ops)
    blobs = _AttachmentBlobs.of(ops)
    course_failed = False
    for op in ops:
        if course_failed:
            yield OpResult(
                op=op,
                ok=False,
                skipped=True,
                message="not attempted: the course could not be written",
            )
            continue
        result = _run_op(
            op,
            discipline=discipline,
            course=course,
            client=client,
            repositories=api,
            blobs=blobs,
            confirm_force=confirm_force,
            build_wait=build_wait,
        )
        yield result
        course_failed = isinstance(op, UpsertCourse) and not result.ok


def apply(base: BaseState, plan: Plan, results: Sequence[OpResult]) -> BaseState:
    """
    The base once `plan` ran with `results`, leaving `base` untouched.

    The updates that need no execution always apply. The update of a
    confirmation applies only when its write succeeded: the stored payload is
    the local one the plan carries, stamped with the `rev` and `updatedAt` of
    the server's answer. Whatever else stays as it was.
    """
    collections: dict[EntityKind, dict[str, BaseEntry]] = {
        kind: dict(getattr(base, name)) for kind, name in COLLECTION_OF.items()
    }
    succeeded = [result for result in results if result.ok and not result.kept]

    def store(update: BaseUpdate, stamp: OpResult | None = None) -> None:
        entries = collections[update.kind]
        if update.entry is None:
            entries.pop(update.key, None)
        elif stamp is None:
            entries[update.key] = update.entry
        else:
            entries[update.key] = replace(
                update.entry, rev=stamp.rev, updated_at=stamp.updated_at
            )

    for update in plan.base_updates:
        store(update)
    for confirmation in plan.confirmations:
        result = next((r for r in succeeded if r.op == confirmation.write), None)
        if result is not None:
            store(confirmation.update, result)
    return BaseState(
        course=collections["course"],
        resources=collections["resource"],
        questions=collections["question"],
        exams=collections["exam"],
        assignments=collections["assignment"],
        components=collections["component"],
        time_slots=collections["time_slot"],
        calendar_events=collections["calendar_event"],
        grade_columns=collections["grade_column"],
    )


#
# Utilities
#
#: The `BaseState` collection of each kind of entity.
COLLECTION_OF: dict[EntityKind, str] = {
    "course": "course",
    "resource": "resources",
    "question": "questions",
    "exam": "exams",
    "assignment": "assignments",
    "component": "components",
    "time_slot": "time_slots",
    "calendar_event": "calendar_events",
    "grade_column": "grade_columns",
}


@dataclass(frozen=True)
class _Stored:
    """
    The `rev` and `updated_at` of an entity read from a raw JSON response.
    """

    rev: str | None
    updated_at: str | None

    @classmethod
    def of(cls, response: httpx.Response) -> _Stored:
        body = response.json()
        if not isinstance(body, dict):
            return cls(None, None)
        rev, updated_at = body.get("rev"), body.get("updatedAt")
        return cls(
            rev if isinstance(rev, str) else None,
            updated_at if isinstance(updated_at, str) else None,
        )


def _stamp(op: Write, response: object, message: str) -> OpResult:
    """
    A successful result carrying the `rev` and `updatedAt` of the entity the
    server answered with.
    """
    rev = getattr(response, "rev", None)
    updated_at = getattr(response, "updated_at", None)
    return OpResult(
        op=op,
        ok=True,
        message=message,
        rev=rev if isinstance(rev, str) else None,
        updated_at=updated_at if isinstance(updated_at, str) else None,
    )


def describe_failure(exc: CodehoodAPIError | httpx.HTTPStatusError) -> str:
    """
    One line saying why a request failed, with the server's own message.

    An undocumented error status (`400` on a question the server refuses)
    reaches here as a bare `httpx.HTTPStatusError`, whose text only repeats
    the URL; the reason is in the response body.
    """
    if not isinstance(exc, httpx.HTTPStatusError):
        return str(exc)
    status = exc.response.status_code
    try:
        message = exc.response.json()["message"]
    except (ValueError, KeyError, TypeError):
        message = exc.response.text.strip()
    return (
        f"{status} {message}" if message else f"{status} {exc.response.reason_phrase}"
    )


def _run_op(
    op: Write,
    *,
    discipline: str,
    course: str,
    client: httpx.Client,
    repositories: RepositoryApi,
    blobs: _AttachmentBlobs,
    confirm_force: ConfirmForce | None = None,
    build_wait: float = BUILD_WAIT_SECONDS,
) -> OpResult:
    match op:
        case UpsertCourse():
            return _run_upsert_course(op, client=client)
        case UpsertRepository():
            return run_upsert_repository(op, repositories)
        case DeleteRepository():
            return run_delete_repository(op, repositories)
        case UpsertAssignment():
            return _run_upsert_assignment(
                op, discipline=discipline, course=course, client=client
            )
        case DeleteAssignment():
            return _run_delete_assignment(
                op,
                discipline=discipline,
                course=course,
                client=client,
                confirm_force=confirm_force,
            )
        case UpsertComponent():
            return _run_upsert_component(
                op,
                discipline=discipline,
                course=course,
                client=client,
                blobs=blobs,
                build_wait=build_wait,
            )
        case DeleteComponent():
            return _run_delete_component(
                op, discipline=discipline, course=course, client=client
            )
        case UpsertResource():
            return _run_upsert_resource(
                op, discipline=discipline, course=course, client=client
            )
        case DeleteResource():
            return _run_delete_resource(
                op, discipline=discipline, course=course, client=client
            )
        case UpsertQuestion():
            return _run_upsert_question(
                op, discipline=discipline, course=course, client=client, blobs=blobs
            )
        case DeleteQuestion():
            return _run_delete_question(
                op, discipline=discipline, course=course, client=client
            )
        case UpsertExam():
            return _run_upsert_exam(
                op, discipline=discipline, course=course, client=client, blobs=blobs
            )
        case DeleteExam():
            return _run_delete_exam(
                op, discipline=discipline, course=course, client=client
            )
        case UpsertTimeSlot():
            return _run_upsert_time_slot(
                op, discipline=discipline, course=course, client=client
            )
        case DeleteTimeSlot():
            return _run_delete_time_slot(
                op, discipline=discipline, course=course, client=client
            )
        case UpsertCalendarEvent():
            return _run_upsert_calendar_event(
                op, discipline=discipline, course=course, client=client
            )
        case DeleteCalendarEvent():
            return _run_delete_calendar_event(
                op, discipline=discipline, course=course, client=client
            )
        case DeleteRollCall():
            return _run_delete_roll_call(
                op, discipline=discipline, course=course, client=client
            )
        case UpsertGradeColumn():
            return _run_upsert_grade_column(
                op, discipline=discipline, course=course, client=client
            )
        case DeleteGradeColumn():
            return _run_delete_grade_column(
                op, discipline=discipline, course=course, client=client
            )


def run_upsert_repository(op: UpsertRepository, api: RepositoryApi) -> OpResult:
    """
    Push one repository: upsert it, ask which blobs are missing, upload
    those in batches of at most `MAX_FILE_BYTES` (`batch_entries`), then
    commit the tree.

    A failed step stops the op and reports it; nothing after it runs. The
    message says how many files were uploaded and the new head.
    """
    slug = op.tree.slug
    entries = op.tree.entries
    uploaded = 0
    try:
        api.upsert(slug)
        hashes = list(dict.fromkeys(entry.sha256 for entry in entries))
        missing = set(api.missing(hashes))
        pending = [entry for entry in entries if entry.sha256 in missing]
        for batch in batch_entries(_unique_blobs(pending)):
            api.upload(slug, batch)
            uploaded += len(batch)
        head = api.commit(slug, entries, op.message)
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(
        op=op,
        ok=True,
        message=f"uploaded {uploaded} file(s), head {head}"
        if head
        else f"uploaded {uploaded} file(s)",
    )


def run_delete_repository(op: DeleteRepository, api: RepositoryApi) -> OpResult:
    """
    Delete one repository, reporting a refused request as a failed result.
    """
    try:
        api.delete(op.slug)
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(op=op, ok=True, message=f"deleted {op.slug}")


def _unique_blobs(entries: Sequence[RepositoryEntry]) -> list[RepositoryEntry]:
    """
    One entry per distinct content: a part name may not repeat in an upload.
    """
    return list({entry.sha256: entry for entry in entries}.values())


def _run_upsert_course(op: UpsertCourse, *, client: httpx.Client) -> OpResult:
    """
    `PUT /api/course`, which takes the whole natural key in its body.

    The course is addressed by `{instructor}_{edition}` everywhere else.
    """
    body = generated.CourseCreate(
        discipline=op.key.discipline,
        instructor=op.key.instructor,
        edition=op.key.edition,
        description=op.description,
        startDate=op.start_date,
        endDate=op.end_date,
        rev=op.ref,
    )
    try:
        stored = generated.upsert_course(body=body, client=client)
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return _stamp(op, stored, f"upserted course {op.discipline}/{op.course}")


def _run_upsert_resource(
    op: UpsertResource, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    body = generated.ResourceCreate(
        slug=op.slug,
        title=op.title,
        description=op.description,
        rev=op.ref,
        event=(
            generated.Event(week=op.event.week, timeSlot=op.event.time_slot)
            if op.event is not None
            else None
        ),
        data=_request_data(op.data),
    )
    try:
        if isinstance(op.data, FileData) and _blob_missing(op.data, client):
            stored: object = _upsert_resource_with_file(
                body, op.data, discipline=discipline, course=course, client=client
            )
        else:
            stored = generated.upsert_resource(
                discipline=discipline, course=course, body=body, client=client
            )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        message = f"failed: {describe_failure(exc)}"
        # Events go out before resources, so the lesson already links here.
        if op.event is not None:
            message += (
                f"; event {op.event.week}/{op.event.time_slot} links to it, "
                "and the link is broken until it uploads"
            )
        return OpResult(op=op, ok=False, message=message)
    return _stamp(op, stored, f"upserted {op.slug}")


def _blob_missing(data: FileData, client: httpx.Client) -> bool:
    """
    Whether the server lacks the bytes of `data`, per `POST /api/blob/missing`.
    """
    result = generated.blob_missing(
        body=generated.BlobMissingInput(hashes=[data.sha256]), client=client
    )
    return data.sha256 in result.missing


def _upsert_resource_with_file(
    body: generated.ResourceCreate,
    data: FileData,
    *,
    discipline: str,
    course: str,
    client: httpx.Client,
) -> _Stored:
    """
    `PUT .../resource` as multipart: the JSON body in a `json` part and the
    file's bytes in a part named by its sha-256.

    Hand-written because the generator only builds JSON bodies. Returns the
    `rev` and `updatedAt` of the stored resource.
    """
    url = "/api/course/{}/{}/resource".format(
        quote(discipline, safe=""), quote(course, safe="")
    )
    payload = body.model_dump_json(by_alias=True)
    # Built apart from the client: its default `Content-Type: application/json`
    # would hide the multipart boundary `httpx` computes.
    request = httpx.Request(
        "PUT",
        client.base_url.join(url),
        data={"json": payload},
        files=[(data.sha256, (data.filename, data.blob, "application/octet-stream"))],
        headers=auth_headers(client),
    )
    response = client.send(request)
    response.raise_for_status()
    return _Stored.of(response)


def _run_delete_resource(
    op: DeleteResource, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    try:
        generated.delete_resource(
            discipline=discipline, course=course, slug=op.slug, client=client
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(op=op, ok=True, message=f"deleted {op.slug}")


def _run_upsert_question(
    op: UpsertQuestion,
    *,
    discipline: str,
    course: str,
    client: httpx.Client,
    blobs: _AttachmentBlobs,
) -> OpResult:
    payload = wire_question(op.question)

    # `model_validate` would round-trip `payload` through one of the
    # generated union members, and that member fills every absent optional
    # field back in as an explicit `None` -- which the server's schema
    # rejects (`expected string, received null`), undoing the
    # `exclude_none` above. `model_construct` skips validation and keeps
    # `question` as the plain dict `generated.upsert_question`'s own
    # `model_dump(by_alias=True)` then serializes verbatim.
    body = generated.QuestionCreate.model_construct(
        slug=op.slug,
        status=op.status,
        version=op.version,
        rev=op.version,
        question=payload,
    )
    try:
        with warnings.catch_warnings():
            # Pydantic warns that `question` (a plain dict, on purpose --
            # see above) doesn't look like the union member it's typed as.
            # The dict is exactly the payload we mean to send, so this is
            # noise, not a signal.
            warnings.simplefilter("ignore", UserWarning)
            # Sent by hand: the body may carry `files`, and the answer needs
            # only the `rev` and `updatedAt`.
            stored = _put_with_blobs(
                f"/api/course/{quote(discipline, safe='')}/"
                f"{quote(course, safe='')}/question",
                {
                    **body.model_dump(mode="json", by_alias=True, exclude={"files"}),
                    **({"files": op.files} if op.files else {}),
                },
                op.files,
                op.blobs,
                blobs,
                client,
            )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return _failed(op, exc, op.files, op.blobs)
    return _stamp(op, stored, f"upserted {op.slug}")


@dataclass
class _AttachmentBlobs:
    """
    The attachment hashes a push cites and what the server says about them.

    One `POST /api/blob/missing` answers for the whole push, asked before the
    first write that cites a hash; each missing blob rides with the first
    `PUT` that cites it.
    """

    hashes: tuple[str, ...]
    _missing: set[str] | None = None
    _sent: set[str] = field(default_factory=set)

    @classmethod
    def of(cls, ops: Iterable[Write]) -> _AttachmentBlobs:
        """
        The hashes cited by the questions and exams among `ops`, once each.
        """
        found: dict[str, None] = {}
        for op in ops:
            if isinstance(op, UpsertQuestion):
                found.update(dict.fromkeys(op.files.values()))
            elif isinstance(op, UpsertExam):
                found.update(dict.fromkeys(_files_of(op.payload).values()))
            elif isinstance(op, UpsertComponent):
                found.update(dict.fromkeys(op.blobs))
        return cls(tuple(found))

    def to_send(self, hashes: Iterable[str], client: httpx.Client) -> list[str]:
        """
        The hashes among `hashes` the server lacks and no `PUT` has carried yet.

        Raises:
            CodehoodAPIError: `POST /api/blob/missing` failed.
            httpx.HTTPStatusError: `POST /api/blob/missing` failed.
        """
        if self._missing is None:
            result = generated.blob_missing(
                body=generated.BlobMissingInput(hashes=list(self.hashes)),
                client=client,
            )
            self._missing = set(result.missing)
        return [h for h in dict.fromkeys(hashes) if h in self._missing - self._sent]

    def sent(self, hashes: Iterable[str]) -> None:
        """
        Record that a `PUT` carried the bytes of `hashes`.
        """
        self._sent.update(hashes)


def _files_of(payload: Mapping[str, JsonValue]) -> dict[str, str]:
    """
    The `files` of an exam payload: attachment name -> sha-256.
    """
    files = payload.get("files")
    if not isinstance(files, dict):
        return {}
    return {name: h for name, h in files.items() if isinstance(h, str)}


def _put_with_blobs(
    url: str,
    body: Mapping[str, object],
    files: Mapping[str, str],
    paths: Mapping[str, Path],
    blobs: _AttachmentBlobs,
    client: httpx.Client,
) -> _Stored:
    """
    `_send_with_blobs`, reduced to the `rev` and `updatedAt` of the answer.
    """
    return _Stored.of(_send_with_blobs(url, body, files, paths, blobs, client))


def _send_with_blobs(
    url: str,
    body: Mapping[str, object],
    files: Mapping[str, str],
    paths: Mapping[str, Path],
    blobs: _AttachmentBlobs,
    client: httpx.Client,
    headers: Mapping[str, str] | None = None,
) -> httpx.Response:
    """
    `PUT` `body`, as multipart with the bytes of the blobs the server lacks
    when there are any, as JSON when there are none.

    Multipart has the JSON in a `json` part and each blob in a part named by
    its sha-256, as `_upsert_resource_with_file` does.
    """
    names = {h: name for name, h in files.items()}
    pending = blobs.to_send(files.values(), client) if files else []
    if pending:
        # Built apart from the client: its default `Content-Type` would hide
        # the multipart boundary `httpx` computes.
        request = httpx.Request(
            "PUT",
            client.base_url.join(url),
            data={"json": json.dumps(body)},
            files=[
                (h, (names[h], paths[h].read_bytes(), "application/octet-stream"))
                for h in pending
            ],
            headers={**auth_headers(client), **(headers or {})},
        )
        response = client.send(request)
    else:
        response = client.put(
            url, json=body, headers={**auth_headers(client), **(headers or {})}
        )
    response.raise_for_status()
    blobs.sent(pending)
    return response


def _failed(
    op: Write,
    exc: CodehoodAPIError | httpx.HTTPStatusError,
    files: Mapping[str, str],
    paths: Mapping[str, Path],
) -> OpResult:
    """
    A failed result; a `413` also states the limit and the largest file.
    """
    message = f"failed: {describe_failure(exc)}"
    if (
        isinstance(exc, httpx.HTTPStatusError)
        and exc.response.status_code == 413
        and files
    ):
        name, size = max(
            ((n, paths[h].stat().st_size) for n, h in files.items() if h in paths),
            key=lambda item: item[1],
            default=("", 0),
        )
        limit = MAX_UPLOAD_BYTES // (1024 * 1024)
        message += f" (the server takes at most {limit} MiB per request"
        message += f"; largest file: {name}, {size} bytes)" if name else ")"
    return OpResult(op=op, ok=False, message=message)


def _run_delete_question(
    op: DeleteQuestion, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    try:
        generated.delete_question(
            discipline=discipline, course=course, slug=op.slug, client=client
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(op=op, ok=True, message=f"deleted {op.slug}")


def _run_upsert_assignment(
    op: UpsertAssignment, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    # Sent as plain JSON, every key of the payload: the generated body would
    # drop none of them either, but the generated function reads its answer
    # as the wrong model.
    body = {key: value for key, value in op.payload.items() if key != "slug"}
    body["rev"] = op.rev
    condition = (
        {"If-Match": f'"{op.expected_updated_at}"'}
        if op.expected_updated_at is not None
        else {"If-None-Match": "*"}
    )
    try:
        response = client.put(
            f"/api/course/{discipline}/{course}/assignment/{quote(op.slug, safe='')}",
            json=body,
            headers={**auth_headers(client), **condition},
        )
        response.raise_for_status()
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    stored = _Stored.of(response)
    return OpResult(
        op=op,
        ok=True,
        message=f"upserted {op.slug}",
        rev=stored.rev,
        updated_at=stored.updated_at,
    )


def _run_delete_assignment(
    op: DeleteAssignment,
    *,
    discipline: str,
    course: str,
    client: httpx.Client,
    confirm_force: ConfirmForce | None,
) -> OpResult:
    """
    Delete an assignment; when the server refuses because it has teams, ask
    `confirm_force` before deleting them along.
    """

    def delete(force: bool | None) -> None:
        generated.assignment_delete(
            discipline=discipline,
            course=course,
            slug=op.slug,
            force=force,
            client=client,
        )

    try:
        try:
            delete(None)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code != 409:
                raise
            teams = len(
                list_teams(
                    discipline=discipline, course=course, slug=op.slug, client=client
                )
            )
            if confirm_force is None or not confirm_force(op.slug, teams):
                return OpResult(
                    op=op,
                    ok=True,
                    kept=True,
                    message=(
                        f"kept {op.slug}: it has {teams} team(s) and their "
                        "repositories, and deleting them was not confirmed"
                    ),
                )
            delete(True)
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(op=op, ok=True, message=f"deleted {op.slug}")


def _run_upsert_component(
    op: UpsertComponent,
    *,
    discipline: str,
    course: str,
    client: httpx.Client,
    blobs: _AttachmentBlobs,
    build_wait: float,
) -> OpResult:
    """
    `PUT` a component's source, then report (and wait for) its build.

    The files travel as `{path, hash}` and the server asks for the bytes it
    lacks in the same request, so a source it already has costs no upload.
    """
    body = {**op.payload, "rev": op.rev}
    files = {entry["path"]: entry["hash"] for entry in _file_entries(op.payload)}
    condition = (
        {"If-Match": f'"{op.expected_updated_at}"'}
        if op.expected_updated_at is not None
        else {"If-None-Match": "*"}
    )
    url = f"/api/course/{discipline}/{course}/component"
    try:
        response = _send_with_blobs(
            url, body, files, op.blobs, blobs, client, condition
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return _failed(op, exc, files, op.blobs)
    stored = _Stored.of(response)
    component = generated.Component.model_validate(response.json())

    def read() -> generated.Build | None:
        return generated.read_component(
            discipline=discipline, course=course, slug=op.slug, client=client
        ).build

    notes: tuple[str, ...]
    try:
        outcome = wait_for_build(component.build, read, timeout=build_wait)
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        outcome = BuildOutcome(component.build)
        notes = (
            f"build {op.slug}: could not read the build again ({describe_failure(exc)})",
        )
    else:
        notes = describe_build(op.slug, outcome)
    return OpResult(
        op=op,
        ok=True,
        message=f"upserted {op.slug}",
        rev=stored.rev,
        updated_at=stored.updated_at,
        notes=notes,
        build_failed=outcome.failed,
    )


def _file_entries(payload: Mapping[str, JsonValue]) -> list[dict[str, str]]:
    """
    The `{path, hash}` pairs of a component payload.
    """
    files = payload.get("files")
    if not isinstance(files, list):
        return []
    entries: list[dict[str, str]] = []
    for item in files:
        if isinstance(item, dict):
            path, digest = item.get("path"), item.get("hash")
            if isinstance(path, str) and isinstance(digest, str):
                entries.append({"path": path, "hash": digest})
    return entries


def _run_delete_component(
    op: DeleteComponent, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    try:
        generated.delete_component(
            discipline=discipline, course=course, slug=op.slug, client=client
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(op=op, ok=True, message=f"deleted {op.slug}")


def _run_upsert_exam(
    op: UpsertExam,
    *,
    discipline: str,
    course: str,
    client: httpx.Client,
    blobs: _AttachmentBlobs,
) -> OpResult:
    # Sent as plain JSON: the generated body would put an explicit `null` on
    # the wire for `duration` and `scheduledAt`, which the server may hold
    # from an instructor action and a push must never blank.
    body = {**op.payload, "status": op.status, "rev": op.rev}
    files = _files_of(op.payload)
    try:
        stored = _put_with_blobs(
            f"/api/course/{discipline}/{course}/exam",
            body,
            files,
            op.blobs,
            blobs,
            client,
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return _failed(op, exc, files, op.blobs)
    return OpResult(
        op=op,
        ok=True,
        message=f"upserted {op.slug}",
        rev=stored.rev,
        updated_at=stored.updated_at,
    )


def _run_delete_exam(
    op: DeleteExam, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    try:
        generated.delete_exam(
            discipline=discipline, course=course, slug=op.slug, client=client
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(op=op, ok=True, message=f"deleted {op.slug}")


def _run_upsert_time_slot(
    op: UpsertTimeSlot, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    body = generated.TimeSlotCreate.model_validate(time_slot_payload(op.slot))
    try:
        stored = generated.upsert_timeslot(
            discipline=discipline, course=course, body=body, client=client
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return _stamp(op, stored, f"upserted {op.slot.slug}")


def _run_delete_time_slot(
    op: DeleteTimeSlot, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    try:
        generated.delete_timeslot(
            discipline=discipline, course=course, slug=op.slug, client=client
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(op=op, ok=True, message=f"deleted {op.slug}")


def _run_upsert_calendar_event(
    op: UpsertCalendarEvent, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    body = generated.CalendarEventCreate.model_validate(
        {**event_payload(op.event), "rev": op.event.ref}
    )
    try:
        stored = generated.upsert_calendar_event(
            discipline=discipline, course=course, body=body, client=client
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return _stamp(op, stored, f"upserted {op.event.week}/{op.event.time_slot}")


def _run_delete_calendar_event(
    op: DeleteCalendarEvent, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    try:
        generated.delete_calendar_event(
            discipline=discipline,
            course=course,
            week=str(op.week),
            time_slot=op.time_slot,
            client=client,
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(op=op, ok=True, message=f"deleted {op.week}/{op.time_slot}")


def _run_delete_roll_call(
    op: DeleteRollCall, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    try:
        generated.delete_roll_call(
            discipline=discipline,
            course=course,
            week=str(op.week),
            time_slot=op.time_slot,
            client=client,
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(op=op, ok=True, message=f"deleted {op.week}/{op.time_slot}")


def _run_upsert_grade_column(
    op: UpsertGradeColumn, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    column = op.column
    body = generated.GradeColumnCreate.model_validate(
        {**grade_column_payload(column), "rev": column.rev}
    )
    try:
        stored = generated.upsert_grade_column(
            discipline=discipline, course=course, body=body, client=client
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return _stamp(op, stored, f"upserted {column.slug} ({len(column.values)} values)")


def _run_delete_grade_column(
    op: DeleteGradeColumn, *, discipline: str, course: str, client: httpx.Client
) -> OpResult:
    try:
        generated.delete_grade_column(
            discipline=discipline, course=course, slug=op.slug, client=client
        )
    except (CodehoodAPIError, httpx.HTTPStatusError) as exc:
        return OpResult(op=op, ok=False, message=f"failed: {describe_failure(exc)}")
    return OpResult(op=op, ok=True, message=f"deleted {op.slug}")


def _server_student(item: generated.CourseGradesResponseStudentsItem) -> ServerStudent:
    """
    Project one student of the grades report into what the core computes
    from, with each exam total turned into the percentage the web shows.
    """
    exams: dict[str, ExamResult] = {}
    for slug, cell in item.results.items():
        total = getattr(cell, "total", None)
        exams[slug] = ExamResult(
            score=None if total is None else round(total * 100, 2),
            state=EXAM_STATES[cell.kind],
        )
    return ServerStudent(
        username=item.username,
        name=item.name,
        email=item.email,
        school_id=item.school_id,
        github=item.github_id,
        status="active" if item.status == "ACTIVE" else "dropped",
        exams=exams,
    )


def _server_event(
    item: generated.CalendarEvent, attendances: int | None
) -> ServerEvent:
    """
    Project one item of the calendar-event listing down to its markers and
    its payload.

    `attendances` is the size of the event's roll call, `None` without one.
    """
    return ServerEvent(
        ref=item.rev or "",
        kind=item.kind,
        attendances=attendances,
        entry=RemoteEntry(
            project_calendar_event(item), rev=item.rev, updated_at=item.updated_at
        ),
    )


def _list_questions(
    discipline: str, course: str, client: httpx.Client
) -> list[dict[str, JsonValue]]:
    """
    `GET .../question` as plain JSON, with the live statuses only.

    Not `generated.list_question`: its models drop the fields of a question
    type they do not declare, and the payload compares the whole document.
    `deleteQuestion` archives rather than removes a row -- see
    `ROADBLOCKS.md` -- so an archived question would otherwise look
    "current" forever and get re-planned for deletion on every push.
    Filtering to the live statuses keeps a deleted question gone for good,
    which is what `plan_sync`'s convergence (a second push plans nothing)
    requires.
    """
    return read_all(_question_page, discipline, course, client)


class _QuestionPage(Model):
    """
    One page of `GET .../question`, its items kept as plain JSON.
    """

    items: list[dict[str, JsonValue]]
    next: str | None


def _question_page(
    discipline: str, course: str, client: httpx.Client, after: str | None = None
) -> _QuestionPage:
    """
    One page of `GET .../question` with the live statuses, starting after `after`.

    Raises:
        httpx.HTTPStatusError: When the server refuses the request.
    """
    response = client.get(
        f"/api/course/{discipline}/{course}/question",
        params=query_params(
            {"statuses": ["DRAFT", "PUBLISHED", "HIDDEN"], "after": after}
        ),
        headers=auth_headers(client),
    )
    response.raise_for_status()
    return _QuestionPage.model_validate(response.json())


def _server_question(item: dict[str, JsonValue]) -> ServerQuestion:
    """
    One item of the question listing, as its version, status and payload.

    A question the server holds without a `rev` keeps it null: the planner
    decides what that means.
    """
    status = cast(QuestionStatus, item["status"])
    rev, updated_at = item.get("rev"), item.get("updatedAt")
    version = str(item["version"])
    return ServerQuestion(
        version=version,
        status=status,
        entry=RemoteEntry(
            project_question(item),
            rev=rev if isinstance(rev, str) else None,
            updated_at=updated_at if isinstance(updated_at, str) else None,
        ),
    )


def _request_data(data: ResourceData) -> RequestData:
    """
    Translate the core's `ResourceData` into the generated union member.
    """
    match data:
        case MdData(content=content):
            return generated.DataMd(type="MD", content=content)
        case CodeData(content=content, language=language):
            return generated.DataCode(type="CODE", content=content, language=language)
        case FileData(filename=filename):
            return generated.ResourceCreateDataFile(
                type="FILE", filename=filename, hash=data.sha256
            )
        case LinkData(url=url):
            return generated.DataLink(type="LINK", url=url)
