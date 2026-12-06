# This file is AUTO-GENERATED. DO NOT EDIT!

from __future__ import annotations

from typing import Any, Literal

import httpx
from pydantic import ConfigDict, Field, TypeAdapter

from ..models.base import Model
from .base import (
    CodehoodAPIError,
    auth_headers,
    get_client,
    header_params,
    query_params,
)


class AdjustmentsItem(Model):
    op: Literal["SET", "FACTOR", "OFFSET"]
    value: float
    reason: str | None


class AssignmentDeleted(Model):
    deleted: bool


class AssignmentPutCheckpointsItem(Model):
    slug: str
    title: str
    at: str


class BlobMissingInput(Model):
    hashes: list[str]


class BlobMissingResult(Model):
    missing: list[str]


class Build(Model):
    model_config = ConfigDict(populate_by_name=True)

    state: Literal["QUEUED", "RUNNING", "OK", "FAILED"]
    builder: str
    tag: str | None
    log: str | None
    finished_at: str | None = Field(alias="finishedAt")


class CalendarEventCreate(Model):
    model_config = ConfigDict(populate_by_name=True)

    kind: Literal["REGULAR", "HOLIDAY", "CANCELLED"] | None = None
    title: str
    description: str | None = None
    week: int
    rev: str | None = None
    repositories: list[str] | None = None
    time_slot: str = Field(alias="timeSlot")


class ClaimGradingJobsRequest(Model):
    workers: list[str]
    limit: int | None = None
    discipline: str | None = None
    course: str | None = None
    exam: str | None = None
    questions: list[str] | None = None
    lease: int | None = None


class CourseAttendanceResponseStudentsItem(Model):
    model_config = ConfigDict(populate_by_name=True)

    username: str
    name: str
    email: str
    school_id: str | None = Field(alias="schoolId")
    status: Literal["ACTIVE", "DROPPED"]
    cells: dict[str, Literal["present", "absent", "before-enrollment"]]
    present: int
    total: int


class CourseCreate(Model):
    model_config = ConfigDict(populate_by_name=True)

    description: str | None = None
    discipline: str
    edition: str
    instructor: str | None = None
    rev: str | None = None
    start_date: str = Field(alias="startDate")
    end_date: str = Field(alias="endDate")


class CourseGradesResponseStudentsItemShape(Model):
    kind: Literal["empty"]


class CourseGradesResponseStudentsItemShape2(Model):
    kind: Literal["in-progress"]


class CourseGradesResponseStudentsItemShape3(Model):
    kind: Literal["missed"]


class CourseGradesResponseStudentsItemShape4(Model):
    kind: Literal["pending"]


class DataCode(Model):
    type: Literal["CODE"]
    content: str
    language: str


class DataLink(Model):
    type: Literal["LINK"]
    url: str


class DataMd(Model):
    type: Literal["MD"]
    content: str


class Deleted(Model):
    success: bool
    message: str
    deleted: bool


class Discipline(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    name: str
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")


class DisciplineCreate(Model):
    slug: str
    name: str


class Duration(Model):
    hours: int | None = None
    minutes: int | None = None


class Edition(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    name: str
    start_date: str = Field(alias="startDate")
    end_date: str = Field(alias="endDate")
    created_at: str = Field(alias="createdAt")


class EditionCreate(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    name: str
    start_date: str = Field(alias="startDate")
    end_date: str = Field(alias="endDate")


class Event(Model):
    model_config = ConfigDict(populate_by_name=True)

    week: int
    time_slot: str = Field(alias="timeSlot")


class EventsItem(Model):
    model_config = ConfigDict(populate_by_name=True)

    week: int
    title: str
    start_at: str = Field(alias="startAt")
    time_slot: str = Field(alias="timeSlot")


class ExamAttachmentsItem(Model):
    name: str
    format: str
    text: str | None = None
    origin: str | None = None
    label: str | None = None


class ExamCreateAttachmentsItem(Model):
    name: str
    format: str
    text: str | None = None
    origin: str | None = None
    label: str | None = None


class ExamCreateQuestionsItem(Model):
    slug: str
    version: str | None = None


class ExamQuestionsItem(Model):
    slug: str
    version: str | None
    weight: float


class ExamsItem(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    title: str
    scheduled_at: str | None = Field(alias="scheduledAt")


class FailGradingJobRequest(Model):
    error: str
    retry: bool


class FailGradingJobResponse(Model):
    state: Literal["QUEUED", "CLAIMED", "DONE", "FAILED", "CANCELLED"]


class FilesItem(Model):
    path: str
    hash: str


class GradeReleaseRefusedShape(Model):
    code: str
    message: str | None = None


class HealthResponse(Model):
    status: Literal["ok"]
    database: Literal["ok"]


class Instructor(Model):
    name: str
    username: str


class Late(Model):
    model_config = ConfigDict(populate_by_name=True)

    new_sha: str = Field(alias="newSha")
    created_at: str = Field(alias="createdAt")
    username: str | None


class ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem(Model):
    name: str
    format: str
    text: str | None = None
    label: str | None = None


class ListQuestionResponseItemsItem2QuestionFillInBlanksItemNumeric(Model):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    type: Literal["numeric"]
    unit: str | None = None
    domain: Literal["integer", "decimal", "fraction"]
    decimal_places: int | None = Field(default=None, alias="decimalPlaces")


class ListQuestionResponseItemsItem2QuestionMultipleChoiceChoicesItem(Model):
    id: str
    text: str


class ListQuestionResponseItemsItem2QuestionShortAnswerPreAcceptItem(Model):
    pattern: str
    feedback: str | None = None


class ListQuestionResponseItemsItemQuestionCodeRubricItem(Model):
    value: float | None = None
    binding: Literal["manual"]
    text: str
    feedback: str | None = None
    comment: str | None = None


class ListQuestionResponseItemsItemQuestionMultipleChoiceChoicesItem(Model):
    id: str | None = None
    text: str
    score: float | None = None
    feedback: str | None = None
    comment: str | None = None


class ListQuestionResponseItemsItemQuestionMultipleSelectionChoicesItem(Model):
    id: str | None = None
    text: str
    correct: bool
    feedback: str | None = None
    comment: str | None = None


class ListQuestionResponseItemsItemQuestionOrderingAcceptItem(Model):
    lines: list[list[int | str]]
    feedback: str | None = None
    comment: str | None = None


class ListQuestionResponseItemsItemQuestionShortAnswerAcceptItem(Model):
    pattern: str
    feedback: str | None = None
    comment: str | None = None


class ListQuestionResponseItemsItemQuestionTrueFalseChoicesItem(Model):
    id: str | None = None
    text: str
    correct: bool
    marker: str | None = None
    feedback: str | None = None
    comment: str | None = None


class LoginRequest(Model):
    login: str
    password: str


class LoginResponse(Model):
    token: str


class LogoutResponse(Model):
    success: bool


class Original(Model):
    total: float | None


class PublicTestsItem(Model):
    model_config = ConfigDict(populate_by_name=True)

    format: str
    text: str
    first_line: int = Field(alias="firstLine")
    example: bool


class ReadRollCallResponseShape(Model):
    model_config = ConfigDict(populate_by_name=True)

    source: Literal["CODE", "MANUAL"]
    joined: Literal["ENROLLMENT", "ACCOUNT", None] | None
    note: str | None
    shared_with: list[str] = Field(alias="sharedWith")
    created_at: str = Field(alias="createdAt")


class RenewGradingJobRequest(Model):
    lease: int | None = None


class RenewGradingJobResponse(Model):
    model_config = ConfigDict(populate_by_name=True)

    lease_until: str = Field(alias="leaseUntil")


class ReportGradingJobResponse(Model):
    state: Literal["QUEUED", "CLAIMED", "DONE", "FAILED", "CANCELLED"]
    status: Literal[
        "PENDING_GRADE",
        "WILL_NOT_GRADE",
        "GRADED_AUTOMATICALLY",
        "GRADED_MANUALLY",
        "PRETEST_FAILED",
    ]
    score: float | None = None


class RepositoriesItem(Model):
    slug: str
    title: str


class Repository(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    title: str
    head: str | None
    tree: str | None
    message: str | None
    committed_at: str | None = Field(alias="committedAt")
    clone_url: str = Field(alias="cloneUrl")
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")


class RepositoryCreate(Model):
    slug: str


class RepositoryDeleted(Model):
    deleted: bool


class ResourceCreateDataFile(Model):
    filename: str
    type: Literal["FILE"]
    hash: str


class ResourceDataFile(Model):
    model_config = ConfigDict(populate_by_name=True)

    link: str
    mime_type: str = Field(alias="mimeType")
    filename: str
    type: Literal["FILE"]


class Restrictions(Model):
    model_config = ConfigDict(populate_by_name=True)

    max_repo_bytes: int | None = Field(default=None, alias="maxRepoBytes")
    max_file_bytes: int | None = Field(default=None, alias="maxFileBytes")
    deny: list[str] | None = None
    require: list[str] | None = None


class RubricItem(Model):
    model_config = ConfigDict(populate_by_name=True)

    key: str
    group: str | None
    text: str
    value: str
    comment: str | None
    feedback: str | None
    position: int
    retired_at: str | None = Field(alias="retiredAt")
    uses: int
    updated_at: str | None = Field(alias="updatedAt")


class RubricItemCreate(Model):
    key: str | None = None
    group: str | None = None
    text: str
    value: str
    comment: str | None = None
    feedback: str | None = None


class RubricItemDeleted(Model):
    deleted: bool


class RubricItemPut(Model):
    group: str | None = None
    text: str
    value: str
    comment: str | None = None
    feedback: str | None = None


class RubricItemUpdate(Model):
    group: str | None = None
    text: str | None = None
    value: str | None = None
    comment: str | None = None
    feedback: str | None = None


class RubricPreview(Model):
    passes: int
    released: int


class RubricPreviewRequestDeleteItem(Model):
    op: Literal["deleteItem"]
    key: str


class RubricRenameGroup(Model):
    model_config = ConfigDict(populate_by_name=True)

    from_: str = Field(alias="from")
    to: str


class RubricRenameResult(Model):
    renamed: int
    warnings: list[str]


class RubricUpdate(Model):
    base: str


class Start(Model):
    hour: int
    minute: int


class TeamCreate(Model):
    name: str
    members: list[str]


class TeamDeleted(Model):
    deleted: bool


class TeamPatch(Model):
    model_config = ConfigDict(populate_by_name=True)

    name: str | None = None
    due_at: str | None = Field(default=None, alias="dueAt")


class TestsItem(Model):
    format: str
    text: str | None = None
    origin: str | None = None


class Tolerance(Model):
    absolute: float | None = None
    relative: float | None = None


class UpdateCalendarEventRequest(Model):
    kind: Literal["REGULAR", "HOLIDAY", "CANCELLED"] | None = None
    title: str | None = None
    description: str | None = None
    rev: str | None = None
    repositories: list[str] | None = None


class UpdateCourseRequest(Model):
    model_config = ConfigDict(populate_by_name=True)

    description: str | None = None
    start_date: str | None = Field(default=None, alias="startDate")
    end_date: str | None = Field(default=None, alias="endDate")
    rev: str | None = None


class UpdateDisciplineRequest(Model):
    name: str | None = None


class UpdateEditionRequest(Model):
    model_config = ConfigDict(populate_by_name=True)

    name: str | None = None
    start_date: str | None = Field(default=None, alias="startDate")
    end_date: str | None = Field(default=None, alias="endDate")


class UpdateRollCallRequestShape(Model):
    note: str | None = None


class UpdateUserRequest(Model):
    model_config = ConfigDict(populate_by_name=True)

    name: str | None = None
    email: str | None = None
    github_id: str | None = Field(default=None, alias="githubId")
    school_id: str | None = Field(default=None, alias="schoolId")


class User(Model):
    username: str
    name: str


class UserCreate(Model):
    model_config = ConfigDict(populate_by_name=True)

    email: str
    name: str
    username: str
    role: Literal["STUDENT", "INSTRUCTOR", "ADMIN"]
    github_id: str | None = Field(default=None, alias="githubId")
    school_id: str | None = Field(default=None, alias="schoolId")
    password: str


class ValuesItem(Model):
    username: str
    value: float | str


class Assignment(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    title: str
    body: str
    opens_at: str | None = Field(alias="opensAt")
    due_at: str = Field(alias="dueAt")
    closes_at: str | None = Field(alias="closesAt")
    team_min: int = Field(alias="teamMin")
    team_max: int = Field(alias="teamMax")
    teams_lock_at: str | None = Field(alias="teamsLockAt")
    template: str | None
    restrictions: Restrictions | None
    checkpoints: list[AssignmentPutCheckpointsItem]
    rev: str | None
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")


class AssignmentPut(Model):
    model_config = ConfigDict(populate_by_name=True)

    title: str
    body: str
    opens_at: str | None = Field(default=None, alias="opensAt")
    due_at: str = Field(alias="dueAt")
    closes_at: str | None = Field(default=None, alias="closesAt")
    team_min: int | None = Field(default=None, alias="teamMin")
    team_max: int | None = Field(default=None, alias="teamMax")
    teams_lock_at: str | None = Field(default=None, alias="teamsLockAt")
    template: str | None = None
    restrictions: Restrictions | None = None
    checkpoints: list[AssignmentPutCheckpointsItem] | None = None
    rev: str | None = None


class Component(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    source_hash: str = Field(alias="sourceHash")
    files: list[FilesItem]
    rev: str | None
    build: Build | None
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")


class ComponentCreate(Model):
    slug: str
    files: list[FilesItem]
    rev: str | None = None


class Course(Model):
    model_config = ConfigDict(populate_by_name=True)

    description: str | None
    discipline: DisciplineCreate
    edition: DisciplineCreate
    instructor: Instructor
    enrollment_count: int = Field(alias="enrollmentCount")
    rev: str | None
    start_date: str = Field(alias="startDate")
    end_date: str = Field(alias="endDate")
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")
    joined_at: str = Field(alias="joinedAt")


class CourseAttendanceResponse(Model):
    events: list[EventsItem]
    students: list[CourseAttendanceResponseStudentsItem]


class CourseGradesResponseStudentsItemShape5(Model):
    kind: Literal["total"]
    total: float
    adjustments: list[AdjustmentsItem] | None = None
    original: Original | None = None


class Delivery(Model):
    model_config = ConfigDict(populate_by_name=True)

    on_time: Late | None = Field(alias="onTime")
    late: Late | None


class Exam(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    type: Literal["PRACTICE", "QUIZ", "EXAM"]
    status: Literal["DRAFT", "ARCHIVED", "SCHEDULED", "ONGOING", "COMPLETED"]
    title: str
    description: str | None
    preamble: str | None
    format: Literal["PLAINTEXT", "MARKDOWN", "HTML"]
    scheduled_at: str | None = Field(alias="scheduledAt")
    duration: Duration | None
    extra_time: Duration | None = Field(alias="extraTime")
    allow_code_run: bool | None = Field(alias="allowCodeRun")
    block_copy: bool = Field(alias="blockCopy")
    block_paste: bool = Field(alias="blockPaste")
    answer_history: bool | None = Field(alias="answerHistory")
    grades_released_at: str | None = Field(alias="gradesReleasedAt")
    questions_frozen_at: str | None = Field(alias="questionsFrozenAt")
    author: str
    rev: str | None
    tags: list[str]
    questions: list[ExamQuestionsItem]
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")
    attachments: list[ExamAttachmentsItem] | None = None
    files: dict[str, str] | None = None


class ExamCreate(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    type: Literal["PRACTICE", "QUIZ", "EXAM"] | None = None
    status: Literal["DRAFT", "ARCHIVED", "SCHEDULED", "ONGOING", "COMPLETED"] | None = (
        None
    )
    title: str
    description: str | None = None
    preamble: str | None = None
    format: Literal["PLAINTEXT", "MARKDOWN", "HTML"] | None = None
    scheduled_at: str | None = Field(default=None, alias="scheduledAt")
    duration: Duration | None = None
    allow_code_run: bool | None = Field(default=None, alias="allowCodeRun")
    block_copy: bool | None = Field(default=None, alias="blockCopy")
    block_paste: bool | None = Field(default=None, alias="blockPaste")
    rev: str | None = None
    tags: list[str] | None = None
    questions: list[ExamCreateQuestionsItem] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    files: dict[str, str] | None = None


class GradeColumn(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    title: str
    kind: Literal["NUMBER", "LABEL"]
    position: int
    released_at: str | None = Field(alias="releasedAt")
    rev: str | None
    values: list[ValuesItem]
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")


class GradeColumnCreate(Model):
    slug: str
    title: str
    kind: Literal["NUMBER", "LABEL"]
    position: int
    rev: str | None = None
    values: list[ValuesItem]


class ListDisciplineResponse(Model):
    items: list[Discipline]
    next: str | None
    prev: str | None


class ListEditionResponse(Model):
    items: list[Edition]
    next: str | None
    prev: str | None


class ListQuestionResponseItemsItem2QuestionCode(Model):
    model_config = ConfigDict(populate_by_name=True)

    attachments: (
        list[ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem] | None
    ) = None
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    stem: str
    epilogue: str | None = None
    tags: list[str] | None = None
    locale: str | None = None
    weight: float | None = None
    type: Literal["code"]
    template: str | None = None
    language: str | None = None
    file: str | None = None
    public_tests: list[PublicTestsItem] | None = Field(
        default=None, alias="publicTests"
    )


class ListQuestionResponseItemsItem2QuestionEssay(Model):
    attachments: (
        list[ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem] | None
    ) = None
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    stem: str
    epilogue: str | None = None
    tags: list[str] | None = None
    locale: str | None = None
    weight: float | None = None
    type: Literal["essay"]
    content: Literal["code", "text", "plain"] | None = None
    highlight: str | None = None


class ListQuestionResponseItemsItem2QuestionFillInBlanksItemMultipleChoice(Model):
    id: str
    type: Literal["multiple-choice"]
    choices: list[ListQuestionResponseItemsItem2QuestionMultipleChoiceChoicesItem]


class ListQuestionResponseItemsItem2QuestionFillInBlanksItemShortAnswer(Model):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    type: Literal["short-answer"]
    unmatched: Literal["manual", "incorrect"]
    pre_accept: (
        list[str | ListQuestionResponseItemsItem2QuestionShortAnswerPreAcceptItem]
        | None
    ) = Field(default=None, alias="preAccept")
    pre_reject: (
        list[str | ListQuestionResponseItemsItem2QuestionShortAnswerPreAcceptItem]
        | None
    ) = Field(default=None, alias="preReject")


class ListQuestionResponseItemsItem2QuestionMultipleChoice(Model):
    attachments: (
        list[ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem] | None
    ) = None
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    stem: str
    epilogue: str | None = None
    tags: list[str] | None = None
    locale: str | None = None
    weight: float | None = None
    type: Literal["multiple-choice"]
    shuffle: bool | Literal["inherit"] | None = None
    grading: Literal["partial", "symmetric", "inherit"] | None = None
    choices: list[ListQuestionResponseItemsItem2QuestionMultipleChoiceChoicesItem]


class ListQuestionResponseItemsItem2QuestionMultipleSelection(Model):
    attachments: (
        list[ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem] | None
    ) = None
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    stem: str
    epilogue: str | None = None
    tags: list[str] | None = None
    locale: str | None = None
    weight: float | None = None
    type: Literal["multiple-selection"]
    shuffle: bool | Literal["inherit"] | None = None
    grading: Literal["partial", "all-or-nothing", "symmetric", "inherit"] | None = None
    choices: list[ListQuestionResponseItemsItem2QuestionMultipleChoiceChoicesItem]


class ListQuestionResponseItemsItem2QuestionNumeric(Model):
    model_config = ConfigDict(populate_by_name=True)

    attachments: (
        list[ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem] | None
    ) = None
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    stem: str
    epilogue: str | None = None
    tags: list[str] | None = None
    locale: str | None = None
    weight: float | None = None
    type: Literal["numeric"]
    unit: str | None = None
    domain: Literal["integer", "decimal", "fraction"]
    decimal_places: int | None = Field(default=None, alias="decimalPlaces")


class ListQuestionResponseItemsItem2QuestionOrdering(Model):
    model_config = ConfigDict(populate_by_name=True)

    attachments: (
        list[ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem] | None
    ) = None
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    stem: str
    epilogue: str | None = None
    tags: list[str] | None = None
    locale: str | None = None
    weight: float | None = None
    type: Literal["ordering"]
    content: Literal["code", "text"]
    highlight: str | None = None
    indentation: Literal["fixed", "lenient", "strict"] | None = None
    unmatched: Literal["manual", "incorrect"]
    normalizations: list[Literal["dedent", "skip-blanks"]] | None = None
    max_level: int | None = Field(default=None, alias="maxLevel")
    pool: list[list[int | str]]


class ListQuestionResponseItemsItem2QuestionShortAnswer(Model):
    model_config = ConfigDict(populate_by_name=True)

    attachments: (
        list[ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem] | None
    ) = None
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    stem: str
    epilogue: str | None = None
    tags: list[str] | None = None
    locale: str | None = None
    weight: float | None = None
    type: Literal["short-answer"]
    diacritics: Literal["fold", "keep"] | None = None
    unmatched: Literal["manual", "incorrect"]
    pre_accept: (
        list[str | ListQuestionResponseItemsItem2QuestionShortAnswerPreAcceptItem]
        | None
    ) = Field(default=None, alias="preAccept")
    pre_reject: (
        list[str | ListQuestionResponseItemsItem2QuestionShortAnswerPreAcceptItem]
        | None
    ) = Field(default=None, alias="preReject")


class ListQuestionResponseItemsItem2QuestionTrueFalse(Model):
    attachments: (
        list[ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem] | None
    ) = None
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    stem: str
    epilogue: str | None = None
    tags: list[str] | None = None
    locale: str | None = None
    weight: float | None = None
    type: Literal["true-false"]
    shuffle: bool | Literal["inherit"] | None = None
    grading: (
        Literal["partial", "no-mistakes", "all-or-nothing", "symmetric", "inherit"]
        | None
    ) = None
    choices: list[ListQuestionResponseItemsItem2QuestionMultipleChoiceChoicesItem]


class ListQuestionResponseItemsItem2QuestionUpload(Model):
    model_config = ConfigDict(populate_by_name=True)

    attachments: (
        list[ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem] | None
    ) = None
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    stem: str
    epilogue: str | None = None
    tags: list[str] | None = None
    locale: str | None = None
    weight: float | None = None
    type: Literal["upload"]
    max_files: int | None = Field(default=None, alias="maxFiles")
    max_size: float | str | None = Field(default=None, alias="maxSize")
    extensions: list[str] | None = None


class ListQuestionResponseItemsItemQuestionCode(Model):
    model_config = ConfigDict(populate_by_name=True)

    field_schema: str | None = Field(default=None, alias="$schema")
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    author: str | None = None
    stem: str
    epilogue: str | None = None
    comment: str | None = None
    locale: str | None = None
    tags: list[str] | None = None
    weight: float | None = None
    meta: dict[str, object | None] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    type: Literal["code"]
    language: str | None = None
    file: str | None = None
    tests: list[TestsItem] | None = None
    rubric: list[ListQuestionResponseItemsItemQuestionCodeRubricItem] | None = None
    template: str | None = None
    answer_key: str | None = Field(default=None, alias="answerKey")


class ListQuestionResponseItemsItemQuestionEssay(Model):
    model_config = ConfigDict(populate_by_name=True)

    field_schema: str | None = Field(default=None, alias="$schema")
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    author: str | None = None
    stem: str
    epilogue: str | None = None
    comment: str | None = None
    locale: str | None = None
    tags: list[str] | None = None
    weight: float | None = None
    meta: dict[str, object | None] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    type: Literal["essay"]
    content: Literal["code", "text", "plain"] | None = None
    highlight: str | None = None
    answer_key: str | None = Field(default=None, alias="answerKey")


class ListQuestionResponseItemsItemQuestionFillInBlanksItemMultipleChoice(Model):
    id: str
    type: Literal["multiple-choice"]
    choices: list[ListQuestionResponseItemsItemQuestionMultipleChoiceChoicesItem]


class ListQuestionResponseItemsItemQuestionFillInBlanksItemNumeric(Model):
    model_config = ConfigDict(populate_by_name=True)

    answer: float | str
    unit: str | None = None
    domain: Literal["integer", "decimal", "fraction"] | None = None
    decimal_places: int | None = Field(default=None, alias="decimalPlaces")
    tolerance: Tolerance | None = None
    id: str
    type: Literal["numeric"]
    incorrect_feedback: str | None = Field(default=None, alias="incorrectFeedback")


class ListQuestionResponseItemsItemQuestionFillInBlanksItemShortAnswer(Model):
    model_config = ConfigDict(populate_by_name=True)

    accept: (
        list[str | ListQuestionResponseItemsItemQuestionShortAnswerAcceptItem] | None
    ) = None
    reject: (
        list[str | ListQuestionResponseItemsItemQuestionShortAnswerAcceptItem] | None
    ) = None
    pre_accept: (
        list[str | ListQuestionResponseItemsItemQuestionShortAnswerAcceptItem] | None
    ) = Field(default=None, alias="preAccept")
    pre_reject: (
        list[str | ListQuestionResponseItemsItemQuestionShortAnswerAcceptItem] | None
    ) = Field(default=None, alias="preReject")
    id: str
    type: Literal["short-answer"]
    incorrect_feedback: str | None = Field(default=None, alias="incorrectFeedback")


class ListQuestionResponseItemsItemQuestionMultipleChoice(Model):
    model_config = ConfigDict(populate_by_name=True)

    field_schema: str | None = Field(default=None, alias="$schema")
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    author: str | None = None
    stem: str
    epilogue: str | None = None
    comment: str | None = None
    locale: str | None = None
    tags: list[str] | None = None
    weight: float | None = None
    meta: dict[str, object | None] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    type: Literal["multiple-choice"]
    choices: list[ListQuestionResponseItemsItemQuestionMultipleChoiceChoicesItem]
    grading: Literal["partial", "symmetric", "inherit"] | None = None
    shuffle: bool | Literal["inherit"] | None = None


class ListQuestionResponseItemsItemQuestionMultipleSelection(Model):
    model_config = ConfigDict(populate_by_name=True)

    field_schema: str | None = Field(default=None, alias="$schema")
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    author: str | None = None
    stem: str
    epilogue: str | None = None
    comment: str | None = None
    locale: str | None = None
    tags: list[str] | None = None
    weight: float | None = None
    meta: dict[str, object | None] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    type: Literal["multiple-selection"]
    choices: list[ListQuestionResponseItemsItemQuestionMultipleSelectionChoicesItem]
    grading: Literal["partial", "all-or-nothing", "symmetric", "inherit"] | None = None
    shuffle: bool | Literal["inherit"] | None = None


class ListQuestionResponseItemsItemQuestionNumeric(Model):
    model_config = ConfigDict(populate_by_name=True)

    field_schema: str | None = Field(default=None, alias="$schema")
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    author: str | None = None
    stem: str
    epilogue: str | None = None
    comment: str | None = None
    locale: str | None = None
    tags: list[str] | None = None
    weight: float | None = None
    meta: dict[str, object | None] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    answer: float | str
    unit: str | None = None
    domain: Literal["integer", "decimal", "fraction"] | None = None
    decimal_places: int | None = Field(default=None, alias="decimalPlaces")
    tolerance: Tolerance | None = None
    type: Literal["numeric"]
    incorrect_feedback: str | None = Field(default=None, alias="incorrectFeedback")


class ListQuestionResponseItemsItemQuestionOrdering(Model):
    model_config = ConfigDict(populate_by_name=True)

    field_schema: str | None = Field(default=None, alias="$schema")
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    author: str | None = None
    stem: str
    epilogue: str | None = None
    comment: str | None = None
    locale: str | None = None
    tags: list[str] | None = None
    weight: float | None = None
    meta: dict[str, object | None] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    type: Literal["ordering"]
    lines: list[list[int | str]]
    extra: list[list[int | str]] | None = None
    accept: list[ListQuestionResponseItemsItemQuestionOrderingAcceptItem] | None = None
    reject: list[ListQuestionResponseItemsItemQuestionOrderingAcceptItem] | None = None
    content: Literal["code", "text"]
    highlight: str | None = None
    indentation: Literal["fixed", "lenient", "strict"] | None = None
    unmatched: Literal["manual", "incorrect"] | None = None
    incorrect_feedback: str | None = Field(default=None, alias="incorrectFeedback")
    normalizations: list[Literal["dedent", "skip-blanks"]] | None = None


class ListQuestionResponseItemsItemQuestionShortAnswer(Model):
    model_config = ConfigDict(populate_by_name=True)

    field_schema: str | None = Field(default=None, alias="$schema")
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    author: str | None = None
    stem: str
    epilogue: str | None = None
    comment: str | None = None
    locale: str | None = None
    tags: list[str] | None = None
    weight: float | None = None
    meta: dict[str, object | None] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    accept: (
        list[str | ListQuestionResponseItemsItemQuestionShortAnswerAcceptItem] | None
    ) = None
    reject: (
        list[str | ListQuestionResponseItemsItemQuestionShortAnswerAcceptItem] | None
    ) = None
    pre_accept: (
        list[str | ListQuestionResponseItemsItemQuestionShortAnswerAcceptItem] | None
    ) = Field(default=None, alias="preAccept")
    pre_reject: (
        list[str | ListQuestionResponseItemsItemQuestionShortAnswerAcceptItem] | None
    ) = Field(default=None, alias="preReject")
    type: Literal["short-answer"]
    diacritics: Literal["fold", "keep"] | None = None
    unmatched: Literal["manual", "incorrect"] | None = None
    incorrect_feedback: str | None = Field(default=None, alias="incorrectFeedback")


class ListQuestionResponseItemsItemQuestionTrueFalse(Model):
    model_config = ConfigDict(populate_by_name=True)

    field_schema: str | None = Field(default=None, alias="$schema")
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    author: str | None = None
    stem: str
    epilogue: str | None = None
    comment: str | None = None
    locale: str | None = None
    tags: list[str] | None = None
    weight: float | None = None
    meta: dict[str, object | None] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    type: Literal["true-false"]
    choices: list[ListQuestionResponseItemsItemQuestionTrueFalseChoicesItem]
    grading: (
        Literal["partial", "no-mistakes", "all-or-nothing", "symmetric", "inherit"]
        | None
    ) = None
    shuffle: bool | Literal["inherit"] | None = None


class ListQuestionResponseItemsItemQuestionUpload(Model):
    model_config = ConfigDict(populate_by_name=True)

    field_schema: str | None = Field(default=None, alias="$schema")
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    author: str | None = None
    stem: str
    epilogue: str | None = None
    comment: str | None = None
    locale: str | None = None
    tags: list[str] | None = None
    weight: float | None = None
    meta: dict[str, object | None] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    type: Literal["upload"]
    max_files: int | None = Field(default=None, alias="maxFiles")
    max_size: int | str | None = Field(default=None, alias="maxSize")
    extensions: list[str] | None = None
    answer_key: str | None = Field(default=None, alias="answerKey")


class ListUserResponse(Model):
    items: list[User]
    next: str | None
    prev: str | None


class ReadRollCallResponse(Model):
    model_config = ConfigDict(populate_by_name=True)

    week: int
    time_slot: str = Field(alias="timeSlot")
    acts_as_invite: bool = Field(alias="actsAsInvite")
    closes_at: str = Field(alias="closesAt")
    attendances: dict[str, ReadRollCallResponseShape]
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")


class RepositoryListResponse(Model):
    items: list[Repository]
    next: str | None
    prev: str | None


class Resource(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    title: str
    description: str | None
    data: DataLink | ResourceDataFile | DataCode | DataMd
    event: Event | None
    rev: str | None
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")


class ResourceCreate(Model):
    slug: str
    title: str
    rev: str | None = None
    description: str | None = None
    event: Event | None = None
    data: DataLink | ResourceCreateDataFile | DataCode | DataMd


class Rubric(Model):
    model_config = ConfigDict(populate_by_name=True)

    base: str
    source_version: str | None = Field(alias="sourceVersion")
    initial: bool
    review: int
    updated_at: str | None = Field(alias="updatedAt")
    items: list[RubricItem]


class RubricPreviewRequestUpdate(Model):
    op: Literal["update"]
    data: RubricUpdate


class RubricPreviewRequestUpdateItem(Model):
    op: Literal["updateItem"]
    key: str
    data: RubricItemUpdate


class RubricSplit(Model):
    children: list[RubricItemCreate]


class Team(Model):
    model_config = ConfigDict(populate_by_name=True)

    public_id: str = Field(alias="publicId")
    name: str
    due_at: str = Field(alias="dueAt")
    extended: bool
    created_at: str = Field(alias="createdAt")
    members: list[User]


class TeamListedCheckpointsItem(Model):
    slug: str
    push: Late | None


class TimeSlot(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    title: str | None
    day: Literal[
        "SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"
    ]
    start: Start
    duration: Duration
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")


class TimeSlotAtCalendarEvent(Model):
    slug: str
    day: Literal[
        "SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"
    ]
    start: Start
    duration: Duration


class TimeSlotCreate(Model):
    slug: str
    title: str | None = None
    day: Literal[
        "SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"
    ]
    start: Start
    duration: Duration


class UpdateComponentRequest(Model):
    files: list[FilesItem] | None = None
    rev: str | None = None


class UpdateExamRequest(Model):
    model_config = ConfigDict(populate_by_name=True)

    type: Literal["PRACTICE", "QUIZ", "EXAM"] | None = None
    status: Literal["DRAFT", "ARCHIVED", "SCHEDULED", "ONGOING", "COMPLETED"] | None = (
        None
    )
    title: str | None = None
    description: str | None = None
    preamble: str | None = None
    format: Literal["PLAINTEXT", "MARKDOWN", "HTML"] | None = None
    scheduled_at: str | None = Field(default=None, alias="scheduledAt")
    duration: Duration | None = None
    allow_code_run: bool | None = Field(default=None, alias="allowCodeRun")
    block_copy: bool | None = Field(default=None, alias="blockCopy")
    block_paste: bool | None = Field(default=None, alias="blockPaste")
    rev: str | None = None
    tags: list[str] | None = None
    questions: list[ExamCreateQuestionsItem] | None = None
    extra_time: Duration | None = Field(default=None, alias="extraTime")
    attachments: list[ExamCreateAttachmentsItem] | None = None
    files: dict[str, str] | None = None


class UpdateGradeColumnRequest(Model):
    title: str | None = None
    kind: Literal["NUMBER", "LABEL"] | None = None
    position: int | None = None
    rev: str | None = None
    values: list[ValuesItem] | None = None


class UpdateResourceRequest(Model):
    title: str | None = None
    rev: str | None = None
    description: str | None = None
    event: Event | None = None
    data: DataLink | ResourceCreateDataFile | DataCode | DataMd | None = None


class UpdateRollCallRequest(Model):
    model_config = ConfigDict(populate_by_name=True)

    acts_as_invite: bool | None = Field(default=None, alias="actsAsInvite")
    attendances: dict[str, UpdateRollCallRequestShape | None] | None = None


class UpdateTimeslotRequest(Model):
    title: str | None = None
    day: (
        Literal[
            "SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"
        ]
        | None
    ) = None
    start: Start | None = None
    duration: Duration | None = None


class AssignmentListResponse(Model):
    items: list[Assignment]
    next: str | None
    prev: str | None


class CalendarEvent(Model):
    model_config = ConfigDict(populate_by_name=True)

    kind: Literal["REGULAR", "HOLIDAY", "CANCELLED"]
    title: str
    description: str | None
    start_at: str = Field(alias="startAt")
    week: int
    time_slot: TimeSlotAtCalendarEvent = Field(alias="timeSlot")
    rev: str | None
    repositories: list[RepositoriesItem]
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")


class CourseGradesResponseStudentsItem(Model):
    model_config = ConfigDict(populate_by_name=True)

    username: str
    name: str
    email: str
    school_id: str | None = Field(alias="schoolId")
    github_id: str | None = Field(alias="githubId")
    status: Literal["ACTIVE", "DROPPED"]
    results: dict[
        str,
        CourseGradesResponseStudentsItemShape5
        | CourseGradesResponseStudentsItemShape4
        | CourseGradesResponseStudentsItemShape2
        | CourseGradesResponseStudentsItemShape3
        | CourseGradesResponseStudentsItemShape,
    ]


class ListComponentResponse(Model):
    items: list[Component]
    next: str | None
    prev: str | None


class ListCourseResponse(Model):
    items: list[Course]
    next: str | None
    prev: str | None


class ListExamResponse(Model):
    items: list[Exam]
    next: str | None
    prev: str | None


class ListGradeColumnResponse(Model):
    items: list[GradeColumn]
    next: str | None
    prev: str | None


class ListQuestionResponseItemsItem2QuestionFillIn(Model):
    attachments: (
        list[ListQuestionResponseItemsItem2QuestionCodeAttachmentsItem] | None
    ) = None
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    stem: str
    epilogue: str | None = None
    tags: list[str] | None = None
    locale: str | None = None
    weight: float | None = None
    type: Literal["fill-in"]
    shuffle: bool | Literal["inherit"] | None = None
    grading: (
        Literal["partial", "no-mistakes", "all-or-nothing", "symmetric", "inherit"]
        | None
    ) = None
    diacritics: Literal["fold", "keep"] | None = None
    blanks: list[
        ListQuestionResponseItemsItem2QuestionFillInBlanksItemMultipleChoice
        | ListQuestionResponseItemsItem2QuestionFillInBlanksItemShortAnswer
        | ListQuestionResponseItemsItem2QuestionFillInBlanksItemNumeric
    ]


class ListQuestionResponseItemsItemQuestionFillIn(Model):
    model_config = ConfigDict(populate_by_name=True)

    field_schema: str | None = Field(default=None, alias="$schema")
    id: str | None = None
    uuid: str | None = None
    title: str | None = None
    author: str | None = None
    stem: str
    epilogue: str | None = None
    comment: str | None = None
    locale: str | None = None
    tags: list[str] | None = None
    weight: float | None = None
    meta: dict[str, object | None] | None = None
    attachments: list[ExamCreateAttachmentsItem] | None = None
    type: Literal["fill-in"]
    blanks: list[
        ListQuestionResponseItemsItemQuestionFillInBlanksItemMultipleChoice
        | ListQuestionResponseItemsItemQuestionFillInBlanksItemShortAnswer
        | ListQuestionResponseItemsItemQuestionFillInBlanksItemNumeric
    ]
    grading: (
        Literal["partial", "no-mistakes", "all-or-nothing", "symmetric", "inherit"]
        | None
    ) = None
    shuffle: bool | Literal["inherit"] | None = None
    diacritics: Literal["fold", "keep"] | None = None
    unmatched: Literal["manual", "incorrect"] | None = None


class ListResourceResponse(Model):
    items: list[Resource]
    next: str | None
    prev: str | None


class ListRollCallResponse(Model):
    items: list[ReadRollCallResponse]
    next: str | None
    prev: str | None


class ListTimeslotResponse(Model):
    items: list[TimeSlot]
    next: str | None
    prev: str | None


class TeamListed(Model):
    model_config = ConfigDict(populate_by_name=True)

    public_id: str = Field(alias="publicId")
    name: str
    due_at: str = Field(alias="dueAt")
    extended: bool
    created_at: str = Field(alias="createdAt")
    members: list[User]
    delivery: Delivery
    checkpoints: list[TeamListedCheckpointsItem]
    size_exception: Literal["above", "below", "empty", None] | None = Field(
        alias="sizeException"
    )


class CourseGradesResponse(Model):
    exams: list[ExamsItem]
    students: list[CourseGradesResponseStudentsItem]


class JobsItem(Model):
    model_config = ConfigDict(populate_by_name=True)

    submission: str
    kind: Literal["SUBMIT", "FINAL"]
    worker: str
    question: (
        ListQuestionResponseItemsItemQuestionMultipleChoice
        | ListQuestionResponseItemsItemQuestionMultipleSelection
        | ListQuestionResponseItemsItemQuestionTrueFalse
        | ListQuestionResponseItemsItemQuestionNumeric
        | ListQuestionResponseItemsItemQuestionShortAnswer
        | ListQuestionResponseItemsItemQuestionEssay
        | ListQuestionResponseItemsItemQuestionFillIn
        | ListQuestionResponseItemsItemQuestionOrdering
        | ListQuestionResponseItemsItemQuestionCode
        | ListQuestionResponseItemsItemQuestionUpload
    )
    exam: str
    course: str
    student: str
    answer: str
    lease_until: str = Field(alias="leaseUntil")


class ListCalendarEventResponse(Model):
    items: list[CalendarEvent]
    next: str | None
    prev: str | None


class ListQuestionResponseItemsItem(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    status: Literal["DRAFT", "PUBLISHED", "HIDDEN", "ARCHIVED"]
    version: str
    rev: str | None
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")
    question: (
        ListQuestionResponseItemsItemQuestionMultipleChoice
        | ListQuestionResponseItemsItemQuestionMultipleSelection
        | ListQuestionResponseItemsItemQuestionTrueFalse
        | ListQuestionResponseItemsItemQuestionNumeric
        | ListQuestionResponseItemsItemQuestionShortAnswer
        | ListQuestionResponseItemsItemQuestionEssay
        | ListQuestionResponseItemsItemQuestionFillIn
        | ListQuestionResponseItemsItemQuestionOrdering
        | ListQuestionResponseItemsItemQuestionCode
        | ListQuestionResponseItemsItemQuestionUpload
    )
    public_id: str = Field(alias="publicId")
    files: dict[str, str] | None = None


class ListQuestionResponseItemsItem2(Model):
    model_config = ConfigDict(populate_by_name=True)

    slug: str
    status: Literal["DRAFT", "PUBLISHED", "HIDDEN", "ARCHIVED"]
    version: str
    rev: str | None
    created_at: str = Field(alias="createdAt")
    updated_at: str = Field(alias="updatedAt")
    question: (
        ListQuestionResponseItemsItem2QuestionMultipleChoice
        | ListQuestionResponseItemsItem2QuestionMultipleSelection
        | ListQuestionResponseItemsItem2QuestionTrueFalse
        | ListQuestionResponseItemsItem2QuestionNumeric
        | ListQuestionResponseItemsItem2QuestionShortAnswer
        | ListQuestionResponseItemsItem2QuestionEssay
        | ListQuestionResponseItemsItem2QuestionUpload
        | ListQuestionResponseItemsItem2QuestionFillIn
        | ListQuestionResponseItemsItem2QuestionOrdering
        | ListQuestionResponseItemsItem2QuestionCode
    )


class QuestionCreate(Model):
    slug: str
    status: Literal["DRAFT", "PUBLISHED", "HIDDEN", "ARCHIVED"]
    version: str
    rev: str | None = None
    question: (
        ListQuestionResponseItemsItemQuestionMultipleChoice
        | ListQuestionResponseItemsItemQuestionMultipleSelection
        | ListQuestionResponseItemsItemQuestionTrueFalse
        | ListQuestionResponseItemsItemQuestionNumeric
        | ListQuestionResponseItemsItemQuestionShortAnswer
        | ListQuestionResponseItemsItemQuestionEssay
        | ListQuestionResponseItemsItemQuestionFillIn
        | ListQuestionResponseItemsItemQuestionOrdering
        | ListQuestionResponseItemsItemQuestionCode
        | ListQuestionResponseItemsItemQuestionUpload
    )
    files: dict[str, str] | None = None


class TeamListResponse(Model):
    items: list[TeamListed]
    next: str | None
    prev: str | None


class UpdateQuestionRequest(Model):
    status: Literal["DRAFT", "PUBLISHED", "HIDDEN", "ARCHIVED"] | None = None
    version: str | None = None
    rev: str | None = None
    question: (
        ListQuestionResponseItemsItemQuestionMultipleChoice
        | ListQuestionResponseItemsItemQuestionMultipleSelection
        | ListQuestionResponseItemsItemQuestionTrueFalse
        | ListQuestionResponseItemsItemQuestionNumeric
        | ListQuestionResponseItemsItemQuestionShortAnswer
        | ListQuestionResponseItemsItemQuestionEssay
        | ListQuestionResponseItemsItemQuestionFillIn
        | ListQuestionResponseItemsItemQuestionOrdering
        | ListQuestionResponseItemsItemQuestionCode
        | ListQuestionResponseItemsItemQuestionUpload
        | None
    ) = None
    files: dict[str, str] | None = None


class ClaimGradingJobsResponse(Model):
    jobs: list[JobsItem]


class ListQuestionResponse(Model):
    items: list[ListQuestionResponseItemsItem | ListQuestionResponseItemsItem2]
    next: str | None
    prev: str | None


class GradeReleaseRefused(CodehoodAPIError):
    class Payload(Model):
        model_config = ConfigDict(populate_by_name=True)

        type: Literal["error"]
        code: Literal["invalid-data"]
        status: Literal[409]
        message: str
        timestamp: str
        errors: dict[str, list[GradeReleaseRefusedShape]]
        reason: Literal["not-an-exam", "not-closed", "exception-open", "pending"]
        pending_answers: int = Field(alias="pendingAnswers")
        open_exceptions: int = Field(alias="openExceptions")

    payload: Payload

    @property
    def type(self) -> Literal["error"]:
        return self.payload.type

    @property
    def code(self) -> Literal["invalid-data"]:
        return self.payload.code

    @property
    def message(self) -> str:
        return self.payload.message

    @property
    def timestamp(self) -> str:
        return self.payload.timestamp

    @property
    def errors(self) -> dict[str, list[GradeReleaseRefusedShape]]:
        return self.payload.errors

    @property
    def reason(
        self,
    ) -> Literal["not-an-exam", "not-closed", "exception-open", "pending"]:
        return self.payload.reason

    @property
    def pending_answers(self) -> int:
        return self.payload.pending_answers

    @property
    def open_exceptions(self) -> int:
        return self.payload.open_exceptions


class HealthError(CodehoodAPIError):
    class Payload(Model):
        status: Literal["error"]
        database: Literal["unreachable"]

    payload: Payload

    @property
    def database(self) -> Literal["unreachable"]:
        return self.payload.database


class InvalidCredentials(CodehoodAPIError):
    class Payload(Model):
        type: Literal["error"]
        code: Literal["not-allowed"]
        status: Literal[401]
        message: str
        action: str
        timestamp: str | None

    payload: Payload

    @property
    def type(self) -> Literal["error"]:
        return self.payload.type

    @property
    def code(self) -> Literal["not-allowed"]:
        return self.payload.code

    @property
    def message(self) -> str:
        return self.payload.message

    @property
    def action(self) -> str:
        return self.payload.action

    @property
    def timestamp(self) -> str | None:
        return self.payload.timestamp


class PreconditionFailed(CodehoodAPIError):
    class Payload(Model):
        model_config = ConfigDict(populate_by_name=True)

        type: Literal["error"]
        code: Literal["precondition-failed"]
        status: Literal[412]
        message: str
        timestamp: str
        updated_at: str | None = Field(alias="updatedAt")

    payload: Payload

    @property
    def type(self) -> Literal["error"]:
        return self.payload.type

    @property
    def code(self) -> Literal["precondition-failed"]:
        return self.payload.code

    @property
    def message(self) -> str:
        return self.payload.message

    @property
    def timestamp(self) -> str:
        return self.payload.timestamp

    @property
    def updated_at(self) -> str | None:
        return self.payload.updated_at


def assignment_delete(
    *,
    discipline: str,
    course: str,
    slug: str,
    force: bool | None = None,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> AssignmentDeleted:
    """
    Delete an Assignment.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/assignment/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        params=query_params({"force": force}),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return AssignmentDeleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def assignment_list(
    *, discipline: str, course: str, client: httpx.Client | None = None
) -> AssignmentListResponse:
    """
    Find multiple Assignments.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/assignment".format(
            discipline=discipline, course=course
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return AssignmentListResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def assignment_read(
    *, discipline: str, course: str, slug: str, client: httpx.Client | None = None
) -> Assignment:
    """
    Find a single Assignment.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/assignment/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Assignment.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def assignment_upsert(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: AssignmentPut,
    client: httpx.Client | None = None,
) -> Assignment:
    """
    Create or update an Assignment.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/assignment/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Assignment.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def blob_missing(
    *, body: BlobMissingInput, client: httpx.Client | None = None
) -> BlobMissingResult:
    """
    List the hashes the server has no blob for.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/blob/missing",
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return BlobMissingResult.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def claim_grading_jobs(
    *, body: ClaimGradingJobsRequest, client: httpx.Client | None = None
) -> ClaimGradingJobsResponse:
    """
    Claim grading jobs
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/grading-jobs/claim",
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ClaimGradingJobsResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def course_attendance(
    *, discipline: str, course: str, client: httpx.Client | None = None
) -> CourseAttendanceResponse:
    """
    View the attendance of every student
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/attendance".format(
            discipline=discipline, course=course
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return CourseAttendanceResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def course_grades(
    *, discipline: str, course: str, client: httpx.Client | None = None
) -> CourseGradesResponse:
    """
    View the exam results of every student
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/grades".format(
            discipline=discipline, course=course
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return CourseGradesResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_calendar_event(
    *,
    discipline: str,
    course: str,
    body: CalendarEventCreate,
    client: httpx.Client | None = None,
) -> CalendarEvent:
    """
    Creates a new Calendar Event.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/calendar-event".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return CalendarEvent.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_component(
    *,
    discipline: str,
    course: str,
    body: ComponentCreate,
    client: httpx.Client | None = None,
) -> Component:
    """
    Creates a new Component.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/component".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Component.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_course(*, body: CourseCreate, client: httpx.Client | None = None) -> Course:
    """
    Creates a new Course.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course",
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Course.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_discipline(
    *, body: DisciplineCreate, client: httpx.Client | None = None
) -> Discipline:
    """
    Creates a new Discipline.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/discipline",
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Discipline.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_edition(
    *, body: EditionCreate, client: httpx.Client | None = None
) -> Edition:
    """
    Creates a new Edition.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/edition",
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Edition.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_exam(
    *,
    discipline: str,
    course: str,
    body: ExamCreate,
    client: httpx.Client | None = None,
) -> Exam:
    """
    Creates a new Exam.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/exam".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Exam.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_grade_column(
    *,
    discipline: str,
    course: str,
    body: GradeColumnCreate,
    client: httpx.Client | None = None,
) -> GradeColumn:
    """
    Creates a new Grade Column.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/grade-column".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return GradeColumn.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_question(
    *,
    discipline: str,
    course: str,
    body: QuestionCreate,
    client: httpx.Client | None = None,
) -> ListQuestionResponseItemsItem | ListQuestionResponseItemsItem2:
    """
    Creates a new Question.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/question".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return TypeAdapter(
            ListQuestionResponseItemsItem | ListQuestionResponseItemsItem2
        ).validate_python(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_resource(
    *,
    discipline: str,
    course: str,
    body: ResourceCreate,
    client: httpx.Client | None = None,
) -> Resource:
    """
    Creates a new Resource.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/resource".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Resource.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_timeslot(
    *,
    discipline: str,
    course: str,
    body: TimeSlotCreate,
    client: httpx.Client | None = None,
) -> TimeSlot:
    """
    Creates a new TimeSlot.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/time-slot".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return TimeSlot.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def create_user(*, body: UserCreate, client: httpx.Client | None = None) -> User:
    """
    Creates a new User.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/user",
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return User.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_calendar_event(
    *,
    discipline: str,
    course: str,
    week: str,
    time_slot: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> Deleted:
    """
    Delete a single Calendar Event by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/calendar-event/{week}/{timeSlot}".format(
            discipline=discipline, course=course, week=week, timeSlot=time_slot
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_component(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> Deleted:
    """
    Delete a single Component by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/component/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_course(
    *,
    discipline: str,
    course: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> Deleted:
    """
    Delete a single Course by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}".format(
            discipline=discipline, course=course
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_discipline(
    *, slug: str, if_match: str | None = None, client: httpx.Client | None = None
) -> Deleted:
    """
    Delete a single Discipline by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/discipline/{slug}".format(slug=slug),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_edition(*, slug: str, client: httpx.Client | None = None) -> Deleted:
    """
    Delete a single Edition by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/edition/{slug}".format(slug=slug), headers=auth_headers(client)
    )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_exam(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> Deleted:
    """
    Delete a single Exam by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/exam/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_grade_column(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> Deleted:
    """
    Delete a single Grade Column by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/grade-column/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_question(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> Deleted:
    """
    Delete a single Question by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/question/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_resource(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> Deleted:
    """
    Delete a single Resource by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/resource/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_roll_call(
    *,
    discipline: str,
    course: str,
    week: str,
    time_slot: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> Deleted:
    """
    Delete a single Roll Call by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/roll-call/{week}/{timeSlot}".format(
            discipline=discipline, course=course, week=week, timeSlot=time_slot
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_timeslot(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> Deleted:
    """
    Delete a single TimeSlot by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/time-slot/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def delete_user(*, username: str, client: httpx.Client | None = None) -> Deleted:
    """
    Delete a single User by primary key.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/user/{username}".format(username=username), headers=auth_headers(client)
    )
    if response.status_code == 200:
        return Deleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def exam_release(
    *, discipline: str, course: str, slug: str, client: httpx.Client | None = None
) -> Exam:
    """
    Release the grades of an exam to its students.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/exam/{slug}/release".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 409:
        raise GradeReleaseRefused(
            response.status_code,
            GradeReleaseRefused.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Exam.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def fail_grading_job(
    *, submission: str, body: FailGradingJobRequest, client: httpx.Client | None = None
) -> FailGradingJobResponse:
    """
    Give up a grading job
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/grading-jobs/{submission}/fail".format(submission=submission),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return FailGradingJobResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def health(*, client: httpx.Client | None = None) -> HealthResponse:
    """
    Liveness/readiness probe
    """
    client = client if client is not None else get_client()
    response = client.get("/api/health")
    if response.status_code == 503:
        raise HealthError(
            response.status_code, HealthError.Payload.model_validate(response.json())
        )
    if response.status_code == 200:
        return HealthResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_calendar_event(
    *,
    discipline: str,
    course: str,
    from_: str | None = None,
    to: str | None = None,
    kinds: list[Literal["REGULAR", "HOLIDAY", "CANCELLED"]] | None = None,
    weeks: list[int] | None = None,
    limit: int | None = None,
    client: httpx.Client | None = None,
) -> ListCalendarEventResponse:
    """
    Find multiple Calendar Events.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/calendar-event".format(
            discipline=discipline, course=course
        ),
        params=query_params(
            {"from": from_, "to": to, "kinds": kinds, "weeks": weeks, "limit": limit}
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListCalendarEventResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_component(
    *,
    discipline: str,
    course: str,
    slugs: list[str] | None = None,
    client: httpx.Client | None = None,
) -> ListComponentResponse:
    """
    Find multiple Components.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/component".format(
            discipline=discipline, course=course
        ),
        params=query_params({"slugs": slugs}),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListComponentResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_course(
    *,
    instructor: str | None = None,
    discipline: str | None = None,
    edition: str | None = None,
    limit: int | None = None,
    after: str | None = None,
    before: str | None = None,
    client: httpx.Client | None = None,
) -> ListCourseResponse:
    """
    Find multiple Courses.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course",
        params=query_params(
            {
                "instructor": instructor,
                "discipline": discipline,
                "edition": edition,
                "limit": limit,
                "after": after,
                "before": before,
            }
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListCourseResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_discipline(
    *,
    slugs: list[str] | None = None,
    limit: int | None = None,
    after: str | None = None,
    before: str | None = None,
    client: httpx.Client | None = None,
) -> ListDisciplineResponse:
    """
    Find multiple Disciplines.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/discipline",
        params=query_params(
            {"slugs": slugs, "limit": limit, "after": after, "before": before}
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListDisciplineResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_edition(
    *,
    slugs: list[str] | None = None,
    active: bool | None = None,
    limit: int | None = None,
    after: str | None = None,
    before: str | None = None,
    client: httpx.Client | None = None,
) -> ListEditionResponse:
    """
    Find multiple Editions.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/edition",
        params=query_params(
            {
                "slugs": slugs,
                "active": active,
                "limit": limit,
                "after": after,
                "before": before,
            }
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListEditionResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_exam(
    *,
    discipline: str,
    course: str,
    exams: list[str] | None = None,
    statuses: list[Literal["DRAFT", "ARCHIVED", "SCHEDULED", "ONGOING", "COMPLETED"]]
    | None = None,
    types: list[Literal["PRACTICE", "QUIZ", "EXAM"]] | None = None,
    tags: list[str] | None = None,
    client: httpx.Client | None = None,
) -> ListExamResponse:
    """
    Find multiple Exams.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/exam".format(
            discipline=discipline, course=course
        ),
        params=query_params(
            {"exams": exams, "statuses": statuses, "types": types, "tags": tags}
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListExamResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_grade_column(
    *, discipline: str, course: str, client: httpx.Client | None = None
) -> ListGradeColumnResponse:
    """
    Find multiple Grade Columns.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/grade-column".format(
            discipline=discipline, course=course
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListGradeColumnResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_question(
    *,
    discipline: str,
    course: str,
    slugs: list[str] | None = None,
    statuses: list[Literal["DRAFT", "PUBLISHED", "HIDDEN", "ARCHIVED"]] | None = None,
    types: list[
        Literal[
            "multiple-choice",
            "multiple-selection",
            "true-false",
            "essay",
            "upload",
            "numeric",
            "short-answer",
            "fill-in",
            "ordering",
            "code",
        ]
    ]
    | None = None,
    tags: list[str] | None = None,
    public: bool | None = None,
    limit: int | None = None,
    after: str | None = None,
    before: str | None = None,
    client: httpx.Client | None = None,
) -> ListQuestionResponse:
    """
    Find multiple Questions.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/question".format(
            discipline=discipline, course=course
        ),
        params=query_params(
            {
                "slugs": slugs,
                "statuses": statuses,
                "types": types,
                "tags": tags,
                "public": public,
                "limit": limit,
                "after": after,
                "before": before,
            }
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListQuestionResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_resource(
    *,
    discipline: str,
    course: str,
    types: list[Literal["LINK", "FILE", "CODE", "MD"]] | None = None,
    slugs: list[str] | None = None,
    client: httpx.Client | None = None,
) -> ListResourceResponse:
    """
    Find multiple Resources.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/resource".format(
            discipline=discipline, course=course
        ),
        params=query_params({"types": types, "slugs": slugs}),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListResourceResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_roll_call(
    *, discipline: str, course: str, client: httpx.Client | None = None
) -> ListRollCallResponse:
    """
    Find multiple Roll Calls.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/roll-call".format(
            discipline=discipline, course=course
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListRollCallResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_timeslot(
    *,
    discipline: str,
    course: str,
    days: list[
        Literal[
            "SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"
        ]
    ]
    | None = None,
    client: httpx.Client | None = None,
) -> ListTimeslotResponse:
    """
    Find multiple Time Slots.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/time-slot".format(
            discipline=discipline, course=course
        ),
        params=query_params({"days": days}),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListTimeslotResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def list_user(
    *,
    usernames: list[str] | None = None,
    limit: int | None = None,
    after: str | None = None,
    before: str | None = None,
    client: httpx.Client | None = None,
) -> ListUserResponse:
    """
    Find multiple Users.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/user",
        params=query_params(
            {"usernames": usernames, "limit": limit, "after": after, "before": before}
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ListUserResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def login(*, body: LoginRequest, client: httpx.Client | None = None) -> LoginResponse:
    """
    Exchanges a login and password for an API key.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/auth/login", json=body.model_dump(mode="json", by_alias=True)
    )
    if response.status_code == 401:
        raise InvalidCredentials(
            response.status_code,
            InvalidCredentials.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return LoginResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def logout(*, client: httpx.Client | None = None) -> LogoutResponse:
    """
    Logs out the current client.
    """
    client = client if client is not None else get_client()
    response = client.post("/api/auth/logout", headers=auth_headers(client))
    if response.status_code == 200:
        return LogoutResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_calendar_event(
    *,
    discipline: str,
    course: str,
    week: str,
    time_slot: str,
    client: httpx.Client | None = None,
) -> CalendarEvent:
    """
    Find a single Calendar Event.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/calendar-event/{week}/{timeSlot}".format(
            discipline=discipline, course=course, week=week, timeSlot=time_slot
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return CalendarEvent.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_component(
    *, discipline: str, course: str, slug: str, client: httpx.Client | None = None
) -> Component:
    """
    Find a single Component.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/component/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Component.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_course(
    *, discipline: str, course: str, client: httpx.Client | None = None
) -> Course:
    """
    Find a single Course.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}".format(
            discipline=discipline, course=course
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Course.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_discipline(*, slug: str, client: httpx.Client | None = None) -> Discipline:
    """
    Find a single Discipline.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/discipline/{slug}".format(slug=slug), headers=auth_headers(client)
    )
    if response.status_code == 200:
        return Discipline.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_edition(*, slug: str, client: httpx.Client | None = None) -> Edition:
    """
    Find a single Edition.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/edition/{slug}".format(slug=slug), headers=auth_headers(client)
    )
    if response.status_code == 200:
        return Edition.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_exam(
    *, discipline: str, course: str, slug: str, client: httpx.Client | None = None
) -> Exam:
    """
    Find a single Exam.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/exam/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Exam.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_grade_column(
    *, discipline: str, course: str, slug: str, client: httpx.Client | None = None
) -> GradeColumn:
    """
    Find a single Grade Column.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/grade-column/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return GradeColumn.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_question(
    *,
    discipline: str,
    course: str,
    slug: str,
    public: bool | None = None,
    client: httpx.Client | None = None,
) -> ListQuestionResponseItemsItem | ListQuestionResponseItemsItem2:
    """
    Find a single Question.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/question/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        params=query_params({"public": public}),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return TypeAdapter(
            ListQuestionResponseItemsItem | ListQuestionResponseItemsItem2
        ).validate_python(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_resource(
    *, discipline: str, course: str, slug: str, client: httpx.Client | None = None
) -> Resource:
    """
    Find a single Resource.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/resource/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Resource.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_roll_call(
    *,
    discipline: str,
    course: str,
    week: str,
    time_slot: str,
    client: httpx.Client | None = None,
) -> ReadRollCallResponse:
    """
    Find a single Roll Call.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/roll-call/{week}/{timeSlot}".format(
            discipline=discipline, course=course, week=week, timeSlot=time_slot
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ReadRollCallResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_timeslot(
    *, discipline: str, course: str, slug: str, client: httpx.Client | None = None
) -> TimeSlot:
    """
    Find a single TimeSlot.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/time-slot/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return TimeSlot.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def read_user(*, username: str, client: httpx.Client | None = None) -> User:
    """
    Find a single User.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/user/{username}".format(username=username), headers=auth_headers(client)
    )
    if response.status_code == 200:
        return User.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def renew_grading_job(
    *, submission: str, body: RenewGradingJobRequest, client: httpx.Client | None = None
) -> RenewGradingJobResponse:
    """
    Renew the lease of a grading job
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/grading-jobs/{submission}/renew".format(submission=submission),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return RenewGradingJobResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def report_grading_job(
    *, submission: str, body: dict[str, Any], client: httpx.Client | None = None
) -> ReportGradingJobResponse:
    """
    Report the result of a grading job
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/grading-jobs/{submission}/result".format(submission=submission),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return ReportGradingJobResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def repository_delete(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> RepositoryDeleted:
    """
    Delete a single Repository.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/repository/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return RepositoryDeleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def repository_list(
    *, discipline: str, course: str, client: httpx.Client | None = None
) -> RepositoryListResponse:
    """
    Find multiple Repositories.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/repository".format(
            discipline=discipline, course=course
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return RepositoryListResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def repository_upsert(
    *,
    discipline: str,
    course: str,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: RepositoryCreate,
    client: httpx.Client | None = None,
) -> Repository:
    """
    Upsert a single Repository.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/repository".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Repository.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def rubric_item_create(
    *,
    discipline: str,
    course: str,
    slug: str,
    question: str,
    body: RubricItemCreate,
    client: httpx.Client | None = None,
) -> RubricItem:
    """
    Add an item to a rubric.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/exam/{slug}/question/{question}/rubric/item".format(
            discipline=discipline, course=course, slug=slug, question=question
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return RubricItem.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def rubric_item_delete(
    *,
    discipline: str,
    course: str,
    slug: str,
    question: str,
    key: str,
    if_match: str | None = None,
    client: httpx.Client | None = None,
) -> RubricItemDeleted:
    """
    Delete a rubric item.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/exam/{slug}/question/{question}/rubric/item/{key}".format(
            discipline=discipline, course=course, slug=slug, question=question, key=key
        ),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return RubricItemDeleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def rubric_item_put(
    *,
    discipline: str,
    course: str,
    slug: str,
    question: str,
    key: str,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: RubricItemPut,
    client: httpx.Client | None = None,
) -> RubricItem:
    """
    Create or replace a rubric item under the given key.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/exam/{slug}/question/{question}/rubric/item/{key}".format(
            discipline=discipline, course=course, slug=slug, question=question, key=key
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return RubricItem.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def rubric_item_split(
    *,
    discipline: str,
    course: str,
    slug: str,
    question: str,
    key: str,
    body: RubricSplit,
    client: httpx.Client | None = None,
) -> list[RubricItem]:
    """
    Split a rubric item into finer items.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/exam/{slug}/question/{question}/rubric/item/{key}/split".format(
            discipline=discipline, course=course, slug=slug, question=question, key=key
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return TypeAdapter(list[RubricItem]).validate_python(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def rubric_item_update(
    *,
    discipline: str,
    course: str,
    slug: str,
    question: str,
    key: str,
    if_match: str | None = None,
    body: RubricItemUpdate,
    client: httpx.Client | None = None,
) -> RubricItem:
    """
    Change some fields of a rubric item.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/exam/{slug}/question/{question}/rubric/item/{key}".format(
            discipline=discipline, course=course, slug=slug, question=question, key=key
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return RubricItem.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def rubric_preview(
    *,
    discipline: str,
    course: str,
    slug: str,
    question: str,
    body: RubricPreviewRequestUpdate
    | RubricPreviewRequestUpdateItem
    | RubricPreviewRequestDeleteItem,
    client: httpx.Client | None = None,
) -> RubricPreview:
    """
    Count the passes a rubric change would move.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/exam/{slug}/question/{question}/rubric/preview".format(
            discipline=discipline, course=course, slug=slug, question=question
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return RubricPreview.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def rubric_read(
    *,
    discipline: str,
    course: str,
    slug: str,
    question: str,
    client: httpx.Client | None = None,
) -> Rubric:
    """
    Read the grading rubric of a question in an exam.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/exam/{slug}/question/{question}/rubric".format(
            discipline=discipline, course=course, slug=slug, question=question
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Rubric.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def rubric_rename_group(
    *,
    discipline: str,
    course: str,
    slug: str,
    question: str,
    body: RubricRenameGroup,
    client: httpx.Client | None = None,
) -> RubricRenameResult:
    """
    Rename a group of rubric items.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/exam/{slug}/question/{question}/rubric/rename-group".format(
            discipline=discipline, course=course, slug=slug, question=question
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return RubricRenameResult.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def rubric_update(
    *,
    discipline: str,
    course: str,
    slug: str,
    question: str,
    if_match: str | None = None,
    body: RubricUpdate,
    client: httpx.Client | None = None,
) -> Rubric:
    """
    Set the base score of a rubric.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/exam/{slug}/question/{question}/rubric".format(
            discipline=discipline, course=course, slug=slug, question=question
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Rubric.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def team_create(
    *,
    discipline: str,
    course: str,
    slug: str,
    body: TeamCreate,
    client: httpx.Client | None = None,
) -> Team:
    """
    Make a team with the given students.
    """
    client = client if client is not None else get_client()
    response = client.post(
        "/api/course/{discipline}/{course}/assignment/{slug}/team".format(
            discipline=discipline, course=course, slug=slug
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Team.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def team_delete(
    *,
    discipline: str,
    course: str,
    slug: str,
    team: str,
    client: httpx.Client | None = None,
) -> TeamDeleted:
    """
    Delete a team and its repository.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/assignment/{slug}/team/{team}".format(
            discipline=discipline, course=course, slug=slug, team=team
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return TeamDeleted.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def team_list(
    *, discipline: str, course: str, slug: str, client: httpx.Client | None = None
) -> TeamListResponse:
    """
    List the teams of an Assignment with their deliveries.
    """
    client = client if client is not None else get_client()
    response = client.get(
        "/api/course/{discipline}/{course}/assignment/{slug}/team".format(
            discipline=discipline, course=course, slug=slug
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return TeamListResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def team_member_delete(
    *,
    discipline: str,
    course: str,
    slug: str,
    team: str,
    username: str,
    client: httpx.Client | None = None,
) -> Team:
    """
    Take a student out of a team.
    """
    client = client if client is not None else get_client()
    response = client.delete(
        "/api/course/{discipline}/{course}/assignment/{slug}/team/{team}/member/{username}".format(
            discipline=discipline,
            course=course,
            slug=slug,
            team=team,
            username=username,
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Team.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def team_member_put(
    *,
    discipline: str,
    course: str,
    slug: str,
    team: str,
    username: str,
    client: httpx.Client | None = None,
) -> Team:
    """
    Put a student in a team, taking them out of another.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/assignment/{slug}/team/{team}/member/{username}".format(
            discipline=discipline,
            course=course,
            slug=slug,
            team=team,
            username=username,
        ),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Team.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def team_update(
    *,
    discipline: str,
    course: str,
    slug: str,
    team: str,
    body: TeamPatch,
    client: httpx.Client | None = None,
) -> Team:
    """
    Rename a team or give it its own deadline.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/assignment/{slug}/team/{team}".format(
            discipline=discipline, course=course, slug=slug, team=team
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Team.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_calendar_event(
    *,
    discipline: str,
    course: str,
    week: str,
    time_slot: str,
    if_match: str | None = None,
    body: UpdateCalendarEventRequest,
    client: httpx.Client | None = None,
) -> CalendarEvent:
    """
    Update a single Calendar Event.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/calendar-event/{week}/{timeSlot}".format(
            discipline=discipline, course=course, week=week, timeSlot=time_slot
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return CalendarEvent.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_component(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    body: UpdateComponentRequest,
    client: httpx.Client | None = None,
) -> Component:
    """
    Update a single Component.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/component/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Component.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_course(
    *,
    discipline: str,
    course: str,
    if_match: str | None = None,
    body: UpdateCourseRequest,
    client: httpx.Client | None = None,
) -> Course:
    """
    Update a single Course.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Course.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_discipline(
    *,
    slug: str,
    if_match: str | None = None,
    body: UpdateDisciplineRequest,
    client: httpx.Client | None = None,
) -> Discipline:
    """
    Update a single Discipline.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/discipline/{slug}".format(slug=slug),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Discipline.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_edition(
    *, slug: str, body: UpdateEditionRequest, client: httpx.Client | None = None
) -> Edition:
    """
    Update a single Edition.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/edition/{slug}".format(slug=slug),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Edition.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_exam(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    body: UpdateExamRequest,
    client: httpx.Client | None = None,
) -> Exam:
    """
    Update a single Exam.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/exam/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Exam.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_grade_column(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    body: UpdateGradeColumnRequest,
    client: httpx.Client | None = None,
) -> GradeColumn:
    """
    Update a single Grade Column.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/grade-column/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return GradeColumn.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_question(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    body: UpdateQuestionRequest,
    client: httpx.Client | None = None,
) -> ListQuestionResponseItemsItem | ListQuestionResponseItemsItem2:
    """
    Update a single Question.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/question/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return TypeAdapter(
            ListQuestionResponseItemsItem | ListQuestionResponseItemsItem2
        ).validate_python(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_resource(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    body: UpdateResourceRequest,
    client: httpx.Client | None = None,
) -> Resource:
    """
    Update a single Resource.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/resource/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Resource.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_roll_call(
    *,
    discipline: str,
    course: str,
    week: str,
    time_slot: str,
    if_match: str | None = None,
    body: UpdateRollCallRequest,
    client: httpx.Client | None = None,
) -> ReadRollCallResponse:
    """
    Update a single Roll Call.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/roll-call/{week}/{timeSlot}".format(
            discipline=discipline, course=course, week=week, timeSlot=time_slot
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return ReadRollCallResponse.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_timeslot(
    *,
    discipline: str,
    course: str,
    slug: str,
    if_match: str | None = None,
    body: UpdateTimeslotRequest,
    client: httpx.Client | None = None,
) -> TimeSlot:
    """
    Update a single TimeSlot.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/course/{discipline}/{course}/time-slot/{slug}".format(
            discipline=discipline, course=course, slug=slug
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={**auth_headers(client), **header_params({"If-Match": if_match})},
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return TimeSlot.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def update_user(
    *, username: str, body: UpdateUserRequest, client: httpx.Client | None = None
) -> User:
    """
    Update a single User.
    """
    client = client if client is not None else get_client()
    response = client.patch(
        "/api/user/{username}".format(username=username),
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return User.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_calendar_event(
    *,
    discipline: str,
    course: str,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: CalendarEventCreate,
    client: httpx.Client | None = None,
) -> CalendarEvent:
    """
    Upsert a single Calendar Event. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/calendar-event".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return CalendarEvent.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_component(
    *,
    discipline: str,
    course: str,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: ComponentCreate,
    client: httpx.Client | None = None,
) -> Component:
    """
    Upsert a single Component. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/component".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Component.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_course(
    *,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: CourseCreate,
    client: httpx.Client | None = None,
) -> Course:
    """
    Upsert a single Course. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course",
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Course.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_discipline(
    *,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: DisciplineCreate,
    client: httpx.Client | None = None,
) -> Discipline:
    """
    Upsert a single Discipline. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/discipline",
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Discipline.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_edition(
    *, body: EditionCreate, client: httpx.Client | None = None
) -> Edition:
    """
    Upsert a single Edition. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/edition",
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return Edition.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_exam(
    *,
    discipline: str,
    course: str,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: ExamCreate,
    client: httpx.Client | None = None,
) -> Exam:
    """
    Upsert a single Exam. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/exam".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Exam.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_grade_column(
    *,
    discipline: str,
    course: str,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: GradeColumnCreate,
    client: httpx.Client | None = None,
) -> GradeColumn:
    """
    Upsert a single Grade Column. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/grade-column".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return GradeColumn.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_question(
    *,
    discipline: str,
    course: str,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: QuestionCreate,
    client: httpx.Client | None = None,
) -> ListQuestionResponseItemsItem | ListQuestionResponseItemsItem2:
    """
    Upsert a single Question. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/question".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return TypeAdapter(
            ListQuestionResponseItemsItem | ListQuestionResponseItemsItem2
        ).validate_python(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_resource(
    *,
    discipline: str,
    course: str,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: ResourceCreate,
    client: httpx.Client | None = None,
) -> Resource:
    """
    Upsert a single Resource. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/resource".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return Resource.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_timeslot(
    *,
    discipline: str,
    course: str,
    if_match: str | None = None,
    if_none_match: Literal["*"] | None = None,
    body: TimeSlotCreate,
    client: httpx.Client | None = None,
) -> TimeSlot:
    """
    Upsert a single TimeSlot. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/course/{discipline}/{course}/time-slot".format(
            discipline=discipline, course=course
        ),
        json=body.model_dump(mode="json", by_alias=True),
        headers={
            **auth_headers(client),
            **header_params({"If-Match": if_match, "If-None-Match": if_none_match}),
        },
    )
    if response.status_code == 412:
        raise PreconditionFailed(
            response.status_code,
            PreconditionFailed.Payload.model_validate(response.json()),
        )
    if response.status_code == 200:
        return TimeSlot.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())


def upsert_user(*, body: UserCreate, client: httpx.Client | None = None) -> User:
    """
    Upsert a single User. Creates if it does not exist, update otherwise.
    """
    client = client if client is not None else get_client()
    response = client.put(
        "/api/user",
        json=body.model_dump(mode="json", by_alias=True),
        headers=auth_headers(client),
    )
    if response.status_code == 200:
        return User.model_validate(response.json())
    response.raise_for_status()
    raise CodehoodAPIError(response.status_code, Model())
