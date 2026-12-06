"""
Tests for `codehood.push.run`, the imperative shell -- the only part of
`codehood.push` that touches HTTP. See `dev/specs/to-do/push.md`'s
"Architecture" section and `dev/specs/to-do/push.handoff.md`'s
`push/run.py` section.

All HTTP is mocked at the `httpx` transport level (`httpx.MockTransport`),
never by monkeypatching `codehood.api.generated` functions: these tests are
meant to prove the shell builds the right requests and interprets the
real wire shapes, not just that it calls some function.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import httpx
import mdq
import pytest
from pages import page

from codehood.api import base as base_module
from codehood.grades import ExamResult
from codehood.models.repo import CourseKey
from codehood.push.calendar import Duration, Event, EventKey, TimeOfDay, TimeSlot
from codehood.push.grades import GradeColumn
from codehood.push.plan import (
    DeleteCalendarEvent,
    DeleteExam,
    DeleteGradeColumn,
    DeleteQuestion,
    DeleteResource,
    DeleteTimeSlot,
    UpsertCalendarEvent,
    UpsertCourse,
    UpsertExam,
    UpsertGradeColumn,
    UpsertQuestion,
    UpsertResource,
    UpsertTimeSlot,
)
from codehood.push.project import RemoteEntry, time_slot_of
from codehood.push.resource import CodeData, FileData, LinkData, MdData
from codehood.push.run import fetch_server_state, fetch_students, run_plan
from codehood.push.wire import time_slot_payload

EXAMPLE_MDQ = """---
title: Example question
---

What is 2 + 2?

- [ ] 3
- [*] 4
- [ ] 5
"""

ORDERING_MDQ = """---
title: Order the steps
type: ordering
---

Put these steps in order.

[ordering]:
```
first
second
third
```
"""

DISCIPLINE = "cs101"
COURSE = "ada_2026-1"
KEY = CourseKey(DISCIPLINE, "ada", "2026-1")
BASE = f"/api/course/{DISCIPLINE}/{COURSE}"


@pytest.fixture(autouse=True)
def _authenticated(tmp_path, monkeypatch):
    """
    Every generated call in `run.py` goes through `auth_headers`, which
    raises `NotLoggedInError` with no stored token -- give every test a
    scratch credentials store with a token already saved, so these tests
    exercise the push wire format, not login.
    """
    monkeypatch.setattr(base_module, "CREDENTIALS_PATH", tmp_path / "credentials.toml")
    base_module.save_token("http://localhost:4321", "test-token")


def _course_json(**overrides) -> dict:
    body = {
        "description": "A course.",
        "discipline": {"slug": DISCIPLINE, "name": "Intro to CS"},
        "edition": {
            "slug": "2026-1",
            "name": "2026-1",
            "startDate": "2026-01-01",
            "endDate": "2026-06-01",
            "createdAt": "2026-01-01T00:00:00Z",
        },
        "instructor": {"name": "Ada Lovelace", "username": "ada"},
        "enrollmentCount": 0,
        "rev": None,
        "startDate": "2026-01-01",
        "endDate": "2026-06-01",
        "createdAt": "2026-01-01T00:00:00Z",
        "updatedAt": "2026-01-01T00:00:00Z",
        "joinedAt": "2026-01-01T00:00:00Z",
    }
    body.update(overrides)
    return body


def _resource_json(slug: str, ref: str, **overrides) -> dict:
    body = {
        "slug": slug,
        "title": slug,
        "description": None,
        "data": {"type": "MD", "content": "body"},
        "event": None,
        "rev": ref,
        "repositories": [],
        "createdAt": "2026-01-01T00:00:00Z",
        "updatedAt": "2026-01-01T00:00:00Z",
    }
    body.update(overrides)
    return body


def _client(handler) -> httpx.Client:
    return httpx.Client(
        base_url="http://localhost:4321", transport=httpx.MockTransport(handler)
    )


def _timeslot_json(
    slug: str, day: str, hour: int, minute: int, hours: int, minutes: int, **overrides
) -> dict:
    body = {
        "id": 1,
        "courseId": 1,
        "slug": slug,
        "title": "Lecture",
        "day": day,
        "start": {"hour": hour, "minute": minute},
        "duration": {"hours": hours, "minutes": minutes},
        "createdAt": "2026-01-01T00:00:00Z",
        "updatedAt": "2026-01-01T00:00:00Z",
    }
    body.update(overrides)
    return body


def _calendar_event_json(
    week: int,
    time_slot_slug: str,
    day: str,
    hour: int,
    minute: int,
    hours: int,
    minutes: int,
    title: str,
    description: str | None,
    *,
    kind: str = "REGULAR",
    ref: str = "ref-event",
    **overrides,
) -> dict:
    body = {
        "kind": kind,
        "title": title,
        "description": description,
        "startAt": "2026-01-05T00:00:00Z",
        "week": week,
        "timeSlot": {
            "slug": time_slot_slug,
            "day": day,
            "start": {"hour": hour, "minute": minute},
            "duration": {"hours": hours, "minutes": minutes},
        },
        "rev": ref,
        "repositories": [],
        "createdAt": "2026-01-01T00:00:00Z",
        "updatedAt": "2026-01-01T00:00:00Z",
    }
    body.update(overrides)
    return body


#
# fetch_server_state
#
def _question_json(slug: str, version: str, **overrides) -> dict:
    body = {
        "slug": slug,
        "id": 1,
        "status": "PUBLISHED",
        "version": version,
        "rev": None,
        "createdAt": "2026-01-01T00:00:00Z",
        "updatedAt": "2026-01-01T00:00:00Z",
        "question": {
            "type": "multiple-choice",
            "stem": "What is 2 + 2?",
            "choices": [
                {"id": "three", "text": "3", "score": 0.0},
                {"id": "four", "text": "4", "score": 1.0},
            ],
        },
    }
    body.update(overrides)
    return body


def test_fetch_server_state_reports_course_missing_on_404():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == BASE
        return httpx.Response(404, json={"message": "not found"})

    state = fetch_server_state(DISCIPLINE, COURSE, _client(handler))
    assert state.course_exists is False
    assert dict(state.resources) == {}
    assert dict(state.questions) == {}


def test_fetch_server_state_reports_course_and_resource_refs():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == BASE:
            return httpx.Response(200, json=_course_json())
        if request.url.path == f"{BASE}/resource":
            return httpx.Response(
                200,
                json=page(
                    [
                        _resource_json("week1-slides", "ref-a"),
                        _resource_json("week1-notes", "ref-b"),
                    ]
                ),
            )
        if request.url.path == f"{BASE}/exam":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/question":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/time-slot":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/calendar-event":
            return httpx.Response(200, json=page([]))
        if request.method == "GET" and request.url.path in (
            f"{BASE}/grade-column",
            f"{BASE}/assignment",
            f"{BASE}/component",
        ):
            return httpx.Response(200, json=page([]))
        raise AssertionError(f"unexpected request: {request.url}")

    state = fetch_server_state(DISCIPLINE, COURSE, _client(handler))
    assert state.course_exists is True
    assert {slug: e.rev for slug, e in state.resources.items()} == {
        "week1-slides": "ref-a",
        "week1-notes": "ref-b",
    }
    assert state.resources["week1-slides"].updated_at == "2026-01-01T00:00:00Z"
    assert state.resources["week1-slides"].payload["slug"] == "week1-slides"
    assert state.course is not None
    assert state.course.payload["startDate"] == "2026-01-01"


def test_fetch_server_state_reports_question_versions():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == BASE:
            return httpx.Response(200, json=_course_json())
        if request.url.path == f"{BASE}/resource":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/exam":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/question":
            return httpx.Response(
                200,
                json=page(
                    [
                        _question_json("week1-big-o", "md5:aaa"),
                        _question_json("week1-sorting", "md5:bbb", status="HIDDEN"),
                        _question_json("week1-draft", "md5:ccc", status="DRAFT"),
                    ]
                ),
            )
        if request.url.path == f"{BASE}/time-slot":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/calendar-event":
            return httpx.Response(200, json=page([]))
        if request.method == "GET" and request.url.path in (
            f"{BASE}/grade-column",
            f"{BASE}/assignment",
            f"{BASE}/component",
        ):
            return httpx.Response(200, json=page([]))
        raise AssertionError(f"unexpected request: {request.url}")

    state = fetch_server_state(DISCIPLINE, COURSE, _client(handler))
    assert {
        slug: (question.version, question.status)
        for slug, question in state.questions.items()
    } == {
        "week1-big-o": ("md5:aaa", "PUBLISHED"),
        "week1-sorting": ("md5:bbb", "HIDDEN"),
        "week1-draft": ("md5:ccc", "DRAFT"),
    }
    entry = state.questions["week1-big-o"].entry
    assert entry is not None
    assert entry.payload["slug"] == "week1-big-o"
    assert entry.updated_at == "2026-01-01T00:00:00Z"


def test_fetch_server_state_keeps_a_null_question_rev_null():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == BASE:
            return httpx.Response(200, json=_course_json())
        if request.url.path == f"{BASE}/exam":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/question":
            return httpx.Response(
                200,
                json=page(
                    [
                        _question_json("old", "md5:aaa", rev=None),
                        _question_json("new", "md5:bbb", rev="md5:other"),
                    ]
                ),
            )
        return httpx.Response(200, json=page([]))

    state = fetch_server_state(DISCIPLINE, COURSE, _client(handler))

    assert {slug: q.entry.rev for slug, q in state.questions.items()} == {
        "old": None,
        "new": "md5:other",
    }


def test_fetch_server_state_course_missing_skips_the_question_listing():
    """
    "A course that does not exist yet reports no resources and no
    questions" -- and does so without even asking the question endpoint,
    the same way it already skips the resource one.
    """

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == BASE:
            return httpx.Response(404, json={"message": "not found"})
        if request.method == "GET" and request.url.path in (
            f"{BASE}/grade-column",
            f"{BASE}/assignment",
            f"{BASE}/component",
        ):
            return httpx.Response(200, json=page([]))
        raise AssertionError(f"unexpected request: {request.url}")

    state = fetch_server_state(DISCIPLINE, COURSE, _client(handler))
    assert state.questions == {}


def test_fetch_server_state_course_missing_skips_the_calendar_listings():
    """
    Same short-circuit as resources/questions: a course that does not
    exist yet reports no time slots and no calendar events, without ever
    asking `.../time-slot` or `.../calendar-event`.
    """

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == BASE:
            return httpx.Response(404, json={"message": "not found"})
        if request.method == "GET" and request.url.path in (
            f"{BASE}/grade-column",
            f"{BASE}/assignment",
            f"{BASE}/component",
        ):
            return httpx.Response(200, json=page([]))
        raise AssertionError(f"unexpected request: {request.url}")

    state = fetch_server_state(DISCIPLINE, COURSE, _client(handler))
    assert state.time_slots == {}
    assert state.calendar_events == {}


def test_fetch_server_state_recomputes_time_slot_refs_locally():
    """
    "The server's TimeSlot carries no `ref` column, so `fetch_server_state`
    recomputes each slot's ref from the fields it did return, via the same
    `TimeSlot` dataclass" -- so a slot the CLI never wrote still compares
    correctly against a local one with identical content.
    """

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == BASE:
            return httpx.Response(200, json=_course_json())
        if request.url.path == f"{BASE}/resource":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/exam":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/question":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/time-slot":
            return httpx.Response(
                200,
                json=page(
                    [_timeslot_json("mon", "MONDAY", 14, 0, 2, 0, title="Lecture")]
                ),
            )
        if request.url.path == f"{BASE}/calendar-event":
            return httpx.Response(200, json=page([]))
        if request.method == "GET" and request.url.path in (
            f"{BASE}/grade-column",
            f"{BASE}/assignment",
            f"{BASE}/component",
        ):
            return httpx.Response(200, json=page([]))
        raise AssertionError(f"unexpected request: {request.url}")

    state = fetch_server_state(DISCIPLINE, COURSE, _client(handler))
    local = TimeSlot(
        slug="mon",
        day="MONDAY",
        start=TimeOfDay(hour=14, minute=0),
        duration=Duration(hours=2, minutes=0),
        title="Lecture",
    )
    assert dict(state.time_slots) == {
        "mon": RemoteEntry(time_slot_payload(local), updated_at="2026-01-01T00:00:00Z")
    }
    assert time_slot_of(state.time_slots["mon"].payload).ref == local.ref


def test_fetch_server_state_reads_every_entity_from_its_listing():
    """
    The listings carry the whole body, so a course costs one request per
    collection however many entities it holds: no `GET` per item.
    """
    paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        paths.append(request.url.path)
        listings = {
            f"{BASE}/resource": [_resource_json("a", "ra"), _resource_json("b", "rb")],
            f"{BASE}/question": [_question_json("q", "v")],
            f"{BASE}/exam": [],
            f"{BASE}/time-slot": [_timeslot_json("mon", "MONDAY", 14, 0, 2, 0)],
            f"{BASE}/calendar-event": [
                _calendar_event_json(0, "mon", "MONDAY", 14, 0, 2, 0, "Intro", None)
            ],
            f"{BASE}/grade-column": [],
            f"{BASE}/assignment": [],
            f"{BASE}/component": [],
            f"{BASE}/roll-call": [],
        }
        if request.url.path == BASE:
            return httpx.Response(200, json=_course_json())
        return httpx.Response(200, json=page(listings[request.url.path]))

    fetch_server_state(DISCIPLINE, COURSE, _client(handler))
    assert sorted(paths) == sorted(
        [
            BASE,
            f"{BASE}/resource",
            f"{BASE}/question",
            f"{BASE}/exam",
            f"{BASE}/time-slot",
            f"{BASE}/calendar-event",
            f"{BASE}/grade-column",
            f"{BASE}/assignment",
            f"{BASE}/component",
            f"{BASE}/roll-call",
        ]
    )


def test_fetch_server_state_follows_the_cursor_of_the_question_listing():
    """
    The plain-JSON question listing follows `next` like the generated ones,
    keeping its filters on every page.
    """
    seen: list[tuple[str, str | None, list[str]]] = []
    pages = {
        (f"{BASE}/question", None): page([_question_json("q1", "v")], next="q1"),
        (f"{BASE}/question", "q1"): page([_question_json("q2", "v")]),
    }

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == BASE:
            return httpx.Response(200, json=_course_json())
        after = request.url.params.get("after")
        statuses = request.url.params.get_list("statuses")
        seen.append((request.url.path, after, statuses))
        return httpx.Response(200, json=pages.get((request.url.path, after), page([])))

    state = fetch_server_state(DISCIPLINE, COURSE, _client(handler))

    assert sorted(state.questions) == ["q1", "q2"]
    questions = [entry for entry in seen if entry[0] == f"{BASE}/question"]
    assert [after for _, after, _ in questions] == [None, "q1"]
    assert questions[0][2] != []
    assert questions[1][2] == questions[0][2]


def test_fetch_server_state_reports_calendar_events_as_markers():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == BASE:
            return httpx.Response(200, json=_course_json())
        if request.url.path == f"{BASE}/resource":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/exam":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/question":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/time-slot":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/roll-call":
            return httpx.Response(200, json=page([]))
        if request.url.path == f"{BASE}/calendar-event":
            return httpx.Response(
                200,
                json=page(
                    [
                        _calendar_event_json(
                            0,
                            "mon",
                            "MONDAY",
                            14,
                            0,
                            2,
                            0,
                            "Intro",
                            "Welcome.",
                            kind="REGULAR",
                            ref="ref-a",
                        ),
                        _calendar_event_json(
                            3,
                            "mon",
                            "MONDAY",
                            14,
                            0,
                            2,
                            0,
                            "Midterm break",
                            None,
                            kind="CANCELLED",
                            ref="ref-b",
                        ),
                    ]
                ),
            )
        if request.method == "GET" and request.url.path in (
            f"{BASE}/grade-column",
            f"{BASE}/assignment",
            f"{BASE}/component",
        ):
            return httpx.Response(200, json=page([]))
        raise AssertionError(f"unexpected request: {request.url}")

    state = fetch_server_state(DISCIPLINE, COURSE, _client(handler))
    events = state.calendar_events
    assert {key: (e.ref, e.kind, e.attendances) for key, e in events.items()} == {
        (0, "mon"): ("ref-a", "REGULAR", None),
        (3, "mon"): ("ref-b", "CANCELLED", None),
    }
    entry = events[(0, "mon")].entry
    assert entry == RemoteEntry(
        {
            "kind": "REGULAR",
            "title": "Intro",
            "description": "Welcome.",
            "week": 0,
            "timeSlot": "mon",
            "repositories": [],
        },
        rev="ref-a",
        updated_at="2026-01-01T00:00:00Z",
    )


#
# run_plan: UpsertCourse
#
def test_run_plan_upsert_course_puts_the_natural_key_in_the_body():
    """
    `upsertCourse` is mounted on the collection, not on the course's own
    path, so `{instructor}_{edition}` has to be split back into the two
    fields the body names.
    """
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "PUT"
        assert request.url.path == "/api/course"
        sent.update(json.loads(request.content))
        return httpx.Response(200, json=_course_json())

    op = UpsertCourse(
        key=KEY,
        description="A course.",
        start_date="2026-01-01",
        end_date="2026-06-01",
        ref="v1:abc",
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.op is op
    assert result.ok is True
    assert sent["discipline"] == DISCIPLINE
    assert sent["instructor"] == "ada"
    assert sent["edition"] == "2026-1"
    assert sent["description"] == "A course."


def test_run_plan_upsert_course_404_yields_a_failed_result_not_a_raise():
    """
    Missing discipline/edition: the spec's "Missing discipline/edition
    fails with a clear message, no traceback" combined with "A failure
    does not stop the push... remaining operations still run" means
    `run_plan` must catch this per-op, not let it propagate out of the
    generator.
    """

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, json={"message": "discipline not found"})

    op = UpsertCourse(
        key=KEY,
        description="A course.",
        start_date="2026-01-01",
        end_date="2026-06-01",
        ref="v1:abc",
    )
    results = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert [r.ok for r in results] == [False]
    assert results[0].message


def test_run_plan_after_a_failed_upsert_course_attempts_nothing_else():
    """
    Every other operation needs the course row: after its `PUT` fails they
    come back as skipped results, and no request is made for them.
    """
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(f"{request.method} {request.url.path}")
        return httpx.Response(400, json={"message": "no new courses"})

    ops = [
        UpsertCourse(
            key=KEY,
            description="A course.",
            start_date="2026-01-01",
            end_date="2026-06-01",
            ref="v1:abc",
        ),
        DeleteResource(slug="a"),
        DeleteResource(slug="b"),
    ]
    results = list(
        run_plan(ops, discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )

    assert seen == ["PUT /api/course"]
    assert [(r.ok, r.skipped) for r in results] == [
        (False, False),
        (False, True),
        (False, True),
    ]
    assert [r.op for r in results] == ops
    assert "not attempted" in results[1].message


def test_run_plan_keeps_going_after_a_failure_that_is_not_the_course():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"message": "boom"})

    ops = [DeleteResource(slug="a"), DeleteResource(slug="b")]
    results = list(
        run_plan(ops, discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )

    assert [(r.ok, r.skipped) for r in results] == [(False, False), (False, False)]


#
# run_plan: UpsertResource / DeleteResource
#
def test_run_plan_upsert_resource_md_sends_the_tagged_union():
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "PUT"
        assert request.url.path == f"{BASE}/resource"
        sent.update(json.loads(request.content))
        return httpx.Response(200, json=_resource_json("week1-slides", "ref-a"))

    op = UpsertResource(
        slug="week1-slides",
        title="Slides",
        description=None,
        data=MdData(content="# Slides\n"),
        ref="ref-a",
        path=Path("resources/week1/slides.md"),
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True
    assert sent == {
        "slug": "week1-slides",
        "title": "Slides",
        "description": None,
        "rev": "ref-a",
        "event": None,
        "data": {"type": "MD", "content": "# Slides\n"},
    }


def test_run_plan_failed_resource_names_the_lesson_whose_link_breaks():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"message": "disk full"})

    op = UpsertResource(
        slug="week1-slides",
        title="Slides",
        description=None,
        data=MdData(content="# Slides\n"),
        ref="ref-a",
        path=Path("resources/week1/slides.md"),
        event=EventKey(week=1, time_slot="mon"),
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is False
    assert result.message == (
        "failed: 500 disk full; event 1/mon links to it, "
        "and the link is broken until it uploads"
    )


def test_run_plan_upsert_resource_code_carries_its_language():
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        sent.update(json.loads(request.content))
        return httpx.Response(200, json=_resource_json("factorial", "ref-c"))

    op = UpsertResource(
        slug="factorial",
        title="factorial",
        description=None,
        data=CodeData(content="def f(): ...\n", language="python"),
        ref="ref-c",
        path=Path("resources/factorial.py"),
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True
    assert sent["data"] == {
        "type": "CODE",
        "content": "def f(): ...\n",
        "language": "python",
    }


def test_run_plan_delete_resource_succeeds():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "DELETE"
        assert request.url.path == f"{BASE}/resource/week1-slides"
        return httpx.Response(
            200, json={"success": True, "message": "deleted", "deleted": True}
        )

    op = DeleteResource(slug="week1-slides")
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True


def test_run_plan_upsert_resource_link_sends_the_url():
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        sent.update(json.loads(request.content))
        return httpx.Response(200, json=_resource_json("docs", "ref-l"))

    op = UpsertResource(
        slug="docs",
        title="Docs",
        description="Official README.",
        data=LinkData(url="https://github.com/kitao/pyxel"),
        ref="ref-l",
        path=Path("resources/docs.url"),
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True, result.message
    assert sent["data"] == {"type": "LINK", "url": "https://github.com/kitao/pyxel"}


def _file_op(blob: bytes = b"%PDF-not-really\n") -> UpsertResource:
    return UpsertResource(
        slug="handout",
        title="Handout",
        description=None,
        data=FileData(filename="handout.pdf", blob=blob),
        ref="ref-file",
        path=Path("resources/handout.pdf"),
    )


def test_run_plan_file_resource_sends_its_bytes_when_the_server_lacks_them():
    """
    The bytes go in the same `PUT` as the resource, as multipart: the JSON
    body in a `json` part and the file in a part named by its sha-256.
    """
    op = _file_op()
    sha = hashlib.sha256(op.data.blob).hexdigest()
    calls: list[str] = []
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(f"{request.method} {request.url.path}")
        if request.url.path == "/api/blob/missing":
            assert json.loads(request.content) == {"hashes": [sha]}
            return httpx.Response(200, json={"missing": [sha]})
        assert request.headers["content-type"].startswith("multipart/form-data")
        sent.update(_multipart_parts(request))
        return httpx.Response(200, json=_resource_json("handout", "ref-file"))

    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True, result.message
    assert calls == ["POST /api/blob/missing", f"PUT {BASE}/resource"]
    assert set(sent) == {"json", sha}
    assert sent[sha] == op.data.blob
    assert json.loads(sent["json"])["data"] == {
        "type": "FILE",
        "filename": "handout.pdf",
        "hash": sha,
    }


def test_run_plan_file_resource_names_the_blob_by_hash_when_the_server_has_it():
    op = _file_op()
    sha = hashlib.sha256(op.data.blob).hexdigest()
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/blob/missing":
            return httpx.Response(200, json={"missing": []})
        assert request.headers["content-type"] == "application/json"
        sent.update(json.loads(request.content))
        return httpx.Response(200, json=_resource_json("handout", "ref-file"))

    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True, result.message
    assert sent["data"] == {"type": "FILE", "filename": "handout.pdf", "hash": sha}


def _multipart_parts(request: httpx.Request) -> dict[str, bytes]:
    """
    The parts of a multipart request body, by name.
    """
    boundary = request.headers["content-type"].split("boundary=")[1].encode()
    parts: dict[str, bytes] = {}
    for chunk in request.content.split(b"--" + boundary)[1:-1]:
        chunk = chunk.removeprefix(b"\r\n").removesuffix(b"\r\n")
        head, _, body = chunk.partition(b"\r\n\r\n")
        name = head.split(b'name="')[1].split(b'"')[0].decode()
        parts[name] = body
    return parts


def test_run_plan_continues_after_a_failure():
    """A sync is not atomic: one failed op does not stop the remaining ones."""
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        # Both upserts `PUT` the same collection path now, so the slug in
        # the body is the only thing that tells them apart.
        slug = json.loads(request.content)["slug"]
        calls.append(slug)
        if slug == "bad":
            return httpx.Response(500, json={"message": "server error"})
        return httpx.Response(200, json=_resource_json("good", "ref-good"))

    bad = UpsertResource(
        slug="bad",
        title="Bad",
        description=None,
        data=MdData(content="x"),
        ref="ref-bad",
        path=Path("resources/bad.md"),
    )
    good = UpsertResource(
        slug="good",
        title="Good",
        description=None,
        data=MdData(content="x"),
        ref="ref-good",
        path=Path("resources/good.md"),
    )
    results = list(
        run_plan(
            [bad, good], discipline=DISCIPLINE, course=COURSE, client=_client(handler)
        )
    )
    assert [r.ok for r in results] == [False, True]
    # Both requests were actually made -- the failure did not short-circuit.
    assert len(calls) == 2


#
# run_plan: UpsertQuestion / DeleteQuestion
#
def test_run_plan_upsert_question_sends_the_whole_document():
    """
    The server stores the mdq document as is, so every field survives,
    including `weight`, `grading` and the camelCase-aliased ones.
    """
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "PUT"
        assert request.url.path == f"{BASE}/question"
        sent.update(json.loads(request.content))
        return httpx.Response(
            200, json=_question_json("week1-big-o", "md5:aaa", status="DRAFT")
        )

    question = mdq.parse(EXAMPLE_MDQ, kind="question", ids="fill")
    op = UpsertQuestion(
        slug="week1-big-o",
        version="md5:aaa",
        question=question,
        path=Path("questions/week1/big-o.md"),
        status="DRAFT",
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True
    assert sent["question"]["weight"] == 1.0
    assert sent["question"]["grading"] == "inherit"
    assert sent["question"]["type"] == "multiple-choice"
    assert sent["question"]["stem"] == "What is 2 + 2?"
    assert sent["slug"] == "week1-big-o"
    assert sent["version"] == "md5:aaa"
    assert sent["rev"] == "md5:aaa"
    assert sent["status"] == "DRAFT"


def test_run_plan_upsert_question_short_answer_keeps_camel_case_aliases():
    """
    `mdq` sets a camelCase alias generator: `preAccept` must survive the
    round trip through `run.py`'s translation, not get dropped or
    renamed.
    """
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        sent.update(json.loads(request.content))
        return httpx.Response(
            200, json=_question_json("open-answer", "md5:bbb", status="DRAFT")
        )

    short_answer = """---
title: Open answer
type: short-answer
preAccept: ["/^[A-Za-z ]+$/"]
---

Describe your reasoning.

[short-answer]:
* because
"""
    question = mdq.parse(short_answer, kind="question", ids="fill")
    op = UpsertQuestion(
        slug="open-answer",
        version="md5:bbb",
        question=question,
        path=Path("questions/open-answer.md"),
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True
    assert sent["question"]["preAccept"] == [{"pattern": "/^[A-Za-z ]+$/"}]


def test_run_plan_reports_the_servers_reason_for_a_rejected_question():
    """
    A `400` carries the reason in its body; the failure line must show it,
    not only the URL `httpx` puts in its own message.
    """

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            400,
            json={
                "type": "error",
                "code": "invalid-data",
                "status": 400,
                "message": 'question: Unrecognized key: "diacritics"',
            },
        )

    question = mdq.parse("What is 2 + 2?\n\n* [ ] 3\n* [*] 4\n", kind="question")
    op = UpsertQuestion(
        slug="q", version="md5:a", question=question, path=Path("questions/q.md")
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is False
    assert result.message == 'failed: 400 question: Unrecognized key: "diacritics"'


def test_run_plan_upsert_ordering_question_sends_its_lines():
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        sent.update(json.loads(request.content))
        return httpx.Response(
            200, json=_question_json("order-the-steps", "md5:ccc", status="DRAFT")
        )

    question = mdq.parse(ORDERING_MDQ, kind="question", ids="fill")
    op = UpsertQuestion(
        slug="order-the-steps",
        version="md5:ccc",
        question=question,
        path=Path("questions/order-the-steps.md"),
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True
    assert sent["question"]["type"] == "ordering"
    assert [text for _, text in sent["question"]["lines"]] == [
        "first",
        "second",
        "third",
    ]


def test_run_plan_upsert_question_http_failure_yields_a_failed_result():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"message": "server error"})

    question = mdq.parse(EXAMPLE_MDQ, kind="question", ids="fill")
    op = UpsertQuestion(
        slug="week1-big-o",
        version="md5:aaa",
        question=question,
        path=Path("questions/week1-big-o.md"),
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is False
    assert result.message


def test_run_plan_delete_question_succeeds():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "DELETE"
        assert request.url.path == f"{BASE}/question/stale-warmup"
        return httpx.Response(
            200, json={"success": True, "message": "deleted", "deleted": True}
        )

    op = DeleteQuestion(slug="stale-warmup")
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True


def test_run_plan_delete_question_http_failure_yields_a_failed_result():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"message": "server error"})

    op = DeleteQuestion(slug="stale-warmup")
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is False
    assert result.message


#
# run_plan: UpsertTimeSlot / DeleteTimeSlot
#
def test_run_plan_upsert_time_slot_puts_the_slot_on_the_collection():
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "PUT"
        assert request.url.path == f"{BASE}/time-slot"
        sent.update(json.loads(request.content))
        return httpx.Response(
            200, json=_timeslot_json("mon", "MONDAY", 14, 0, 2, 0, title="Lecture")
        )

    op = UpsertTimeSlot(
        slot=TimeSlot(
            slug="mon",
            day="MONDAY",
            start=TimeOfDay(hour=14, minute=0),
            duration=Duration(hours=2, minutes=0),
            title="Lecture",
        )
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True
    assert sent == {
        "slug": "mon",
        "title": "Lecture",
        "day": "MONDAY",
        "start": {"hour": 14, "minute": 0},
        "duration": {"hours": 2, "minutes": 0},
    }


def test_run_plan_upsert_time_slot_http_failure_yields_a_failed_result():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"message": "server error"})

    op = UpsertTimeSlot(
        slot=TimeSlot(
            slug="mon",
            day="MONDAY",
            start=TimeOfDay(hour=14, minute=0),
            duration=Duration(hours=2, minutes=0),
        )
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is False
    assert result.message


def test_run_plan_delete_time_slot_by_slug():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "DELETE"
        assert request.url.path == f"{BASE}/time-slot/mon"
        return httpx.Response(
            200, json={"success": True, "message": "deleted", "deleted": True}
        )

    op = DeleteTimeSlot(slug="mon")
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True


def test_run_plan_delete_time_slot_http_failure_yields_a_failed_result():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"message": "server error"})

    op = DeleteTimeSlot(slug="mon")
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is False
    assert result.message


#
# run_plan: UpsertCalendarEvent / DeleteCalendarEvent
#
def test_run_plan_upsert_calendar_event_puts_week_and_time_slot_slug():
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "PUT"
        assert request.url.path == f"{BASE}/calendar-event"
        sent.update(json.loads(request.content))
        return httpx.Response(
            200,
            json=_calendar_event_json(
                0, "mon", "MONDAY", 14, 0, 2, 0, "Intro", "Welcome.", ref="ref-a"
            ),
        )

    event = Event(week=0, time_slot="mon", title="Intro", description="Welcome.")
    op = UpsertCalendarEvent(event=event)
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True
    assert sent["week"] == 0
    assert sent["timeSlot"] == "mon"
    assert sent["title"] == "Intro"
    assert sent["description"] == "Welcome."
    assert sent["kind"] == "REGULAR"
    assert sent["rev"] == event.ref


def test_run_plan_upsert_calendar_event_http_failure_yields_a_failed_result():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"message": "server error"})

    op = UpsertCalendarEvent(
        event=Event(week=0, time_slot="mon", title="Intro", description="")
    )
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is False
    assert result.message


def test_run_plan_delete_calendar_event_by_week_and_time_slot():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "DELETE"
        assert request.url.path == f"{BASE}/calendar-event/3/mon"
        return httpx.Response(
            200, json={"success": True, "message": "deleted", "deleted": True}
        )

    op = DeleteCalendarEvent(week=3, time_slot="mon")
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is True


def test_run_plan_delete_calendar_event_http_failure_yields_a_failed_result():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"message": "server error"})

    op = DeleteCalendarEvent(week=3, time_slot="mon")
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )
    assert result.ok is False
    assert result.message


#
# Grade columns
#
def test_fetch_students_turns_totals_into_percentages_and_names_each_state():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == f"{BASE}/grades"
        student = {
            "username": "hopper",
            "name": "Grace Hopper",
            "email": "hopper@example.com",
            "schoolId": "190",
            "githubId": None,
            "status": "DROPPED",
            "results": {
                "p1": {"kind": "total", "total": 0.8333},
                "p2": {"kind": "pending"},
                "p3": {"kind": "in-progress"},
                "p4": {"kind": "missed"},
                "p5": {"kind": "empty"},
            },
        }
        return httpx.Response(200, json={"exams": [], "students": [student]})

    [student] = fetch_students(DISCIPLINE, COURSE, _client(handler))
    assert (student.username, student.school_id, student.github, student.status) == (
        "hopper",
        "190",
        None,
        "dropped",
    )
    assert student.exams == {
        "p1": ExamResult(score=83.33, state="graded"),
        "p2": ExamResult(score=None, state="pending"),
        "p3": ExamResult(score=None, state="in_progress"),
        "p4": ExamResult(score=None, state="missed"),
        "p5": ExamResult(score=None, state="not_held"),
    }


def test_fetch_students_reports_nobody_for_a_course_the_server_lacks():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, json={"message": "not found"})

    assert fetch_students(DISCIPLINE, COURSE, _client(handler)) == ()


def test_run_plan_upsert_grade_column_puts_the_column_whole():
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert (request.method, request.url.path) == ("PUT", f"{BASE}/grade-column")
        sent.update(json.loads(request.content))
        body = {**sent, "releasedAt": None, "createdAt": "x", "updatedAt": "x"}
        return httpx.Response(200, json=body)

    column = GradeColumn(
        slug="final",
        title="Final grade",
        kind="label",
        position=1,
        values=(("ana", "MS"), ("bia", "SS")),
    )
    [result] = list(
        run_plan(
            [UpsertGradeColumn(column=column)],
            discipline=DISCIPLINE,
            course=COURSE,
            client=_client(handler),
        )
    )
    assert result.ok is True
    assert sent == {
        "slug": "final",
        "title": "Final grade",
        "kind": "LABEL",
        "position": 1,
        "rev": column.rev,
        "values": [
            {"username": "ana", "value": "MS"},
            {"username": "bia", "value": "SS"},
        ],
    }


def test_run_plan_delete_grade_column_addresses_it_by_slug():
    calls: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        return httpx.Response(
            200, json={"success": True, "message": "deleted", "deleted": True}
        )

    [result] = list(
        run_plan(
            [DeleteGradeColumn(slug="final")],
            discipline=DISCIPLINE,
            course=COURSE,
            client=_client(handler),
        )
    )
    assert result.ok is True
    assert calls == [("DELETE", f"{BASE}/grade-column/final")]


#
# Exams
#
def _exam_json(slug: str, status: str = "SCHEDULED", **overrides) -> dict:
    body = {
        "slug": slug,
        "type": "EXAM",
        "status": status,
        "title": "Midterm",
        "description": None,
        "preamble": None,
        "format": "MARKDOWN",
        "scheduledAt": None,
        "duration": None,
        "extraTime": None,
        "allowCodeRun": None,
        "blockCopy": False,
        "blockPaste": False,
        "answerHistory": None,
        "gradesReleasedAt": None,
        "questionsFrozenAt": None,
        "author": "ada",
        "rev": "v1:abc",
        "tags": ["b", "a"],
        "questions": [{"slug": "q1", "version": "md5:x", "weight": 1.0}],
        "createdAt": "2026-01-01T00:00:00Z",
        "updatedAt": "2026-01-02T00:00:00Z",
    }
    body.update(overrides)
    return body


def test_fetch_server_state_lists_the_live_exams_with_their_status():
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == BASE:
            return httpx.Response(200, json=_course_json())
        if request.url.path == f"{BASE}/exam":
            seen["statuses"] = request.url.params.get_list("statuses")
            return httpx.Response(
                200,
                json=page(
                    [
                        _exam_json("mid"),
                        _exam_json(
                            "fin", "ONGOING", duration={"hours": 2, "minutes": 0}
                        ),
                    ]
                ),
            )
        return httpx.Response(200, json=page([]))

    state = fetch_server_state(DISCIPLINE, COURSE, _client(handler))

    assert sorted(
        seen["statuses"][0].split(",")
        if len(seen["statuses"]) == 1
        else seen["statuses"]
    ) == [
        "COMPLETED",
        "DRAFT",
        "ONGOING",
        "SCHEDULED",
    ]
    assert {slug: e.status for slug, e in state.exams.items()} == {
        "mid": "SCHEDULED",
        "fin": "ONGOING",
    }
    entry = state.exams["mid"].entry
    assert entry.rev == "v1:abc"
    assert entry.updated_at == "2026-01-02T00:00:00Z"
    assert entry.payload["tags"] == ["a", "b"]
    assert entry.payload["questions"] == [{"slug": "q1", "version": None}]
    assert state.exams["fin"].entry.payload["duration"] == {"hours": 2, "minutes": 0}


def test_run_plan_upsert_exam_leaves_out_what_the_file_does_not_declare():
    sent: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "PUT"
        assert request.url.path == f"{BASE}/exam"
        sent.update(json.loads(request.content))
        return httpx.Response(200, json=_exam_json("mid", "DRAFT", rev="v1:new"))

    payload = {
        "slug": "mid",
        "type": "EXAM",
        "title": "Midterm",
        "description": None,
        "preamble": None,
        "format": "MARKDOWN",
        "tags": ["a"],
        "allowCodeRun": None,
        "blockCopy": False,
        "blockPaste": False,
        "questions": [{"slug": "q1", "version": None}],
    }
    op = UpsertExam("mid", payload, "DRAFT", "v1:new", Path("exams/mid.md"))
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )

    assert result.ok is True
    assert result.rev == "v1:new"
    assert result.updated_at == "2026-01-02T00:00:00Z"
    assert "duration" not in sent and "scheduledAt" not in sent
    assert sent["description"] is None
    assert sent["preamble"] is None
    assert sent["allowCodeRun"] is None
    assert sent["status"] == "DRAFT"
    assert sent["rev"] == "v1:new"
    assert sent["questions"] == [{"slug": "q1", "version": None}]


def test_run_plan_upsert_exam_reports_the_servers_refusal():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"message": "bad duration"})

    op = UpsertExam("mid", {"slug": "mid"}, "DRAFT", "v1:x", Path("exams/mid.md"))
    [result] = list(
        run_plan([op], discipline=DISCIPLINE, course=COURSE, client=_client(handler))
    )

    assert result.ok is False
    assert "bad duration" in result.message


def test_run_plan_delete_exam_deletes_by_slug():
    seen: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path))
        return httpx.Response(
            200, json={"success": True, "message": "ok", "deleted": True}
        )

    [result] = list(
        run_plan(
            [DeleteExam("old")],
            discipline=DISCIPLINE,
            course=COURSE,
            client=_client(handler),
        )
    )

    assert result.ok is True
    assert seen == [("DELETE", f"{BASE}/exam/old")]
