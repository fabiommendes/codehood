/**
 * Register all the API routes here.
 *
 * API routes should be thin layers over service classes. Thats why everything
 * should fit nicely in this module.
 */

import { z } from "zod";
import { clearSessionCookie } from "@/auth/session-cookie";
import { AUTOSAVE_ROOT } from "@/config/instance";
import { NotFound } from "@/core/error";
import * as schema from "@/core/schemas/all";
import { slug, username } from "@/core/schemas/base";
import { db } from "@/db";
import { loadCourseGrades } from "@/loaders/course-grades";
import { readAutosaveLog } from "@/services/autosave-log";
import { parseCourseParams } from "@/urls";
import { CRUD, DELETE, GET, PATCH, POST, PUT } from "./registry";
import { parseWeekParam } from "./utils";

export const apiKeyApi = CRUD("/api/api-key", {
	name: "Api Key",
	plural: "Api Keys",
	keySegment: "/[publicId]",
	// The raw id never leaves the server, and the hash is the stored credential.
	entity: schema.apiKeySchema.omit({ id: true, keyHash: true }),
	// A key always acts as whoever creates it: a `createdBy` in the body is
	// refused (400) rather than dropped, so a caller is not misled.
	create: schema.apiKeyForm.strict(),
	update: null,
	filter: schema.apiKeyFilter,
	key: schema.apiKeyPK,
	tags: ["Api Keys"],
	upsert: false,
	// Issuing and revoking go through `db.auth`, which the auth model's path
	// tests replay; reading stays on `db.apiKey`.
	service: {
		findOne: db.apiKey.findOne,
		findMany: db.apiKey.findMany,
		create: db.auth.createApiKey,
		delete: db.auth.revokeApiKey,
	},
});

const courseScope = z.object({ course: schema.courseRef });

export const calendarEventApi = CRUD(
	"/api/course/[discipline]/[course]/calendar-event",
	{
		name: "Calendar Event",
		plural: "Calendar Events",
		keySegment: "/[week]/[timeSlot]",

		// The ids are the service's business: over the API an event is the
		// `(course, week, time slot)` it occupies, and its slot is a slug.
		entity: schema.calendarEventSchema
			.omit({ id: true, courseId: true })
			.extend({
				timeSlot: schema.timeSlotSchema.pick({
					slug: true,
					day: true,
					start: true,
					duration: true,
				}),
			}),
		create: schema.calendarEventCreateScoped,
		update: schema.calendarEventUpdate,
		filter: schema.calendarEventFilterBase,
		scope: courseScope,
		key: schema.calendarEventPK,

		tags: ["Calendar Events"],
		service: db.calendarEvent,

		parseKeyParams(params) {
			return {
				course: parseCourseParams(params),
				week: parseWeekParam(params.week as string),
				timeSlot: params.timeSlot as string,
			};
		},
		parseScopeParams: (params: Record<string, string>) => ({
			course: parseCourseParams(params),
		}),
	},
);

export const courseApi = CRUD("/api/course", {
	name: "Course",
	plural: "Courses",
	keySegment: "/[discipline]/[course]",
	parseKeyParams: parseCourseParams,
	entity: schema.courseSchema.omit({ id: true }),
	create: schema.courseCreate,
	update: schema.courseUpdate,
	filter: schema.courseFilter.omit({ member: true }),
	key: schema.courseNaturalKey,
	tags: ["Courses"],
	service: db.course,
});

export const disciplinesApi = CRUD("/api/discipline", {
	name: "Discipline",
	plural: "Disciplines",
	keySegment: "/[slug]",
	entity: schema.disciplineSchema,
	create: schema.disciplineCreate,
	update: schema.disciplineUpdate,
	filter: schema.disciplineFilter,
	key: schema.disciplinePK,
	tags: ["Disciplines"],
	service: db.discipline,
});

export const editionApi = CRUD("/api/edition", {
	name: "Edition",
	plural: "Editions",
	keySegment: "/[slug]",
	entity: schema.editionSchema,
	create: schema.editionCreate,
	update: schema.editionUpdate,
	filter: schema.editionFilter,
	key: schema.editionPK,
	tags: ["Editions"],
	service: db.edition,
});

/// Hands the file parts of a multipart write to the service as `blobs`, by sha256.
function inlineBlobs<B>(body: B, files: Record<string, Buffer>): B {
	return { ...body, blobs: files };
}

/// The exam as the REST reads it.
const examEntity = schema.examFullSchema.omit({ id: true }).extend({
	questions: z.array(schema.examQuestionSchema.omit({ id: true })),
});

export const examApi = CRUD("/api/course/[discipline]/[course]/exam", {
	name: "Exam",
	plural: "Exams",
	keySegment: "/[slug]",

	entity: examEntity,
	create: schema.examWriteCreate.omit({ course: true, blobs: true }),
	update: schema.examWriteUpdate.omit({ blobs: true }),
	filter: schema.examFilterBase,
	scope: courseScope,
	key: schema.examPK,

	tags: ["Exams"],
	service: db.exam,

	withFiles: inlineBlobs,

	parseKeyParams(params) {
		return { course: parseCourseParams(params), slug: params.slug as string };
	},
	parseScopeParams(params) {
		return { course: parseCourseParams(params) };
	},
});

/// The 409 of `releaseGrades`: the error format of the REST plus why and by how much.
const gradeReleaseRefusedSchema = z
	.object({
		type: z.literal("error"),
		code: z.literal("invalid-data"),
		status: z.literal(409),
		message: z.string(),
		timestamp: z.string(),
		errors: z.record(
			z.string(),
			z.array(z.object({ code: z.string(), message: z.string().optional() })),
		),
		reason: z
			.enum(["not-an-exam", "not-closed", "exception-open", "pending"])
			.openapi({
				description:
					"Why the grades cannot be released: `not-an-exam` (a quiz or practice exam releases on its own), `not-closed` (the exam is still open or scheduled), `exception-open` (a personal window of a student is not over) or `pending` (an answer waits for a grade).",
			}),
		pendingAnswers: z.number().int().openapi({
			description:
				"Answers still waiting for a grade. 0 unless `reason` is `pending`.",
		}),
		openExceptions: z.number().int().openapi({
			description:
				"Exceptions whose personal window (makeup or extra time) is not over.",
		}),
	})
	.openapi("GradeReleaseRefused", {
		description: "The exam's grades cannot be released yet.",
	});

export const examReleaseApi = POST(
	"/api/course/[discipline]/[course]/exam/[slug]/release",
	{
		out: examEntity,
		summary: "Release the grades of an exam to its students.",
		description:
			"Stamps `gradesReleasedAt` and answers the exam. Idempotent: releasing an exam already released answers 200 and keeps the date of the first release. Only the course's instructor, by session or CLI key; a BOT key gets 403. A release that is not possible answers 409 with the reason and the counts.",
		operationId: "examRelease",
		tags: ["Exams"],
		errors: {
			409: {
				description: "The grades cannot be released yet.",
				schema: gradeReleaseRefusedSchema,
			},
		},
		handler: async ({ actor, params }) =>
			db.exam.releaseGrades(
				{ course: parseCourseParams(params), slug: params.slug as string },
				{ actor },
			),
	},
);

export const examAttemptQuestionsApi = GET(
	"/api/course/[discipline]/[course]/exam/[slug]/questions",
	{
		out: schema.attemptQuestionsSchema,
		summary: "Read the questions of the caller's own attempt at an exam.",
		description:
			"Answers the questions the exam grant lets the caller read, in exam order, at the version pinned for the attempt. A caller with no attempt to read through, such as a student who has not started, an exam that is not open or a classmate, gets 404.",
		operationId: "examAttemptQuestions",
		tags: ["Exams"],
		handler: async ({ actor, params }) => {
			const found = await db.examQuestion.forAttempt(
				{ course: parseCourseParams(params), exam: params.slug as string },
				{ actor },
			);
			if (!found)
				throw new NotFound("exam", {
					context: { course: String(params.course), slug: String(params.slug) },
				});
			return found;
		},
	},
);

export const examAutosavesApi = GET(
	"/api/course/[discipline]/[course]/exam/[slug]/autosaves",
	{
		in: z.object({
			author: username.optional().describe("Only the lines of this student."),
			question: slug.optional().describe("Only the lines of this question."),
		}),
		out: z.custom<AsyncIterable<string>>(),
		stream: {
			contentType: "application/x-ndjson",
			description:
				"One JSON line per save received, in the order saved: `at`, `response`, `author`, `question`, `kind`, `submission` and `payload`.",
		},
		summary: "Download the autosave log of an exam.",
		description:
			"Streams every save the exam's attempts received, those of attempts that were deleted left out. An exam nobody saved to answers an empty 200. Only the course's instructor, by session or CLI key; a student or an admin gets 403.",
		operationId: "examAutosaves",
		tags: ["Exams"],
		handler: async ({ actor, params, body }) => {
			const { examId, attempts } = await db.response.autosaveLog(
				{ course: parseCourseParams(params), exam: params.slug as string },
				{ actor },
			);
			return readAutosaveLog(AUTOSAVE_ROOT, examId, {
				attempts,
				...(body.author !== undefined && { author: body.author }),
				...(body.question !== undefined && { question: body.question }),
			});
		},
	},
);

export const examExceptionApi = CRUD(
	"/api/course/[discipline]/[course]/exam/[slug]/exception",
	{
		name: "Exam Exception",
		plural: "Exam Exceptions",
		keySegment: "/[username]",

		// A student reads their own exception without the instructor's `note`.
		entity: schema.examExceptionSchema
			.omit({ id: true, examId: true, note: true })
			.extend({ note: z.string().nullable().optional() }),
		create: schema.examExceptionCreate.omit({ course: true, exam: true }),
		update: schema.examExceptionUpdate,
		filter: schema.examExceptionFilterBase.omit({ exam: true }),
		scope: z.object({
			course: schema.courseRef,
			exam: schema.examExceptionPK.shape.exam,
		}),
		key: schema.examExceptionPK,

		tags: ["Exams"],
		service: db.examException,

		parseKeyParams(params) {
			return {
				course: parseCourseParams(params),
				exam: params.slug as string,
				username: params.username as string,
			};
		},
		parseScopeParams(params) {
			return {
				course: parseCourseParams(params),
				exam: params.slug as string,
			};
		},
	},
);

/// An adjustment as the API answers it: no row id, and the instructor-only fields are absent for the adjusted student.
const examAdjustmentEntity = schema.examAdjustmentSchema
	.omit({ id: true, notes: true, createdBy: true, revokedBy: true })
	.extend({
		notes: z.string().nullable().optional(),
		createdBy: schema.examAdjustmentSchema.shape.createdBy.optional(),
		revokedBy: schema.examAdjustmentSchema.shape.revokedBy.optional(),
	});

export const examAdjustmentApi = CRUD(
	"/api/course/[discipline]/[course]/exam/[slug]/adjustment",
	{
		name: "Exam Adjustment",
		plural: "Exam Adjustments",
		keySegment: "/[publicId]",

		entity: examAdjustmentEntity,
		create: null,
		upsert: false,
		update: schema.examAdjustmentUpdate,
		filter: schema.examAdjustmentFilter.omit({
			course: true,
			exam: true,
		}),
		scope: z.object({
			course: schema.courseRef,
			exam: schema.examAdjustmentPK.shape.exam,
		}),
		key: schema.examAdjustmentPK,
		skipDelete: true,

		tags: ["Exams"],
		service: db.examAdjustment,

		parseKeyParams(params) {
			return {
				course: parseCourseParams(params),
				exam: params.slug as string,
				publicId: params.publicId as string,
			};
		},
		parseScopeParams(params) {
			return {
				course: parseCourseParams(params),
				exam: params.slug as string,
			};
		},
	},
);

export const examAdjustmentCreateApi = POST(
	"/api/course/[discipline]/[course]/exam/[slug]/adjustment",
	{
		in: schema.examAdjustmentCreateBody,
		out: z.array(examAdjustmentEntity.openapi("Exam Adjustment")),
		summary: "Adjust the score of one or more students on an exam.",
		description:
			"Creates one adjustment per student of `usernames`, all or none, and answers them in that order. `op` is `SET` (replaces the exam total), `FACTOR` (multiplies it, or one question) or `OFFSET` (adds to it), and `value` is a decimal string: `SET` in [0, 1], `FACTOR` in [0, 2], `OFFSET` in [-1, 1] and not 0. `question` narrows the adjustment to one question of the exam, which only takes a `FACTOR` below 1; without it the adjustment hits the exam total. Only the course's instructor, by session or CLI key; a BOT key gets 403. A student without an attempt gets an empty one, closed and without submissions, once the exam is closed for them. A student without an attempt who is not actively enrolled, or for whom the exam is not closed yet (draft, upcoming or open), is a 400 keyed on `usernames`, as is a repeated one, one that already has an active `SET` when `op` is `SET`, and one that already has an active adjustment on the question when `question` is given. A `PRACTICE` exam is a 400 keyed on `exam`, and a question the exam does not have one keyed on `question`. An operation other than `FACTOR` on a question is a 400 keyed on `op`, and a `value` the operation refuses one keyed on `value`.",
		operationId: "examAdjustmentCreate",
		tags: ["Exams"],
		handler: async ({ actor, body, params }) =>
			db.examAdjustment.create(
				{
					...body,
					course: parseCourseParams(params),
					exam: params.slug as string,
				},
				{ actor },
			),
	},
);

export const examAdjustmentRevokeApi = POST(
	"/api/course/[discipline]/[course]/exam/[slug]/adjustment/[publicId]/revoke",
	{
		out: examAdjustmentEntity.openapi("Exam Adjustment"),
		summary: "Revoke an adjustment of an exam.",
		description:
			"Lifts an active adjustment and answers it with `revokedAt` and `revokedBy` set. The row stays as a record. Revoking a revoked adjustment is a 409. Only the course's instructor, by session or CLI key; a BOT key gets 403.",
		operationId: "examAdjustmentRevoke",
		tags: ["Exams"],
		versioned: true,
		handler: async ({ actor, params, precondition }) =>
			db.examAdjustment.revoke(
				{
					course: parseCourseParams(params),
					exam: params.slug as string,
					publicId: params.publicId as string,
				},
				{ actor, ...precondition },
			),
	},
);

export const gradeColumnApi = CRUD(
	"/api/course/[discipline]/[course]/grade-column",
	{
		name: "Grade Column",
		plural: "Grade Columns",
		keySegment: "/[slug]",

		entity: schema.gradeColumnSchema.omit({ id: true, courseId: true }),
		create: schema.gradeColumnCreate.omit({ course: true }),
		update: schema.gradeColumnUpdate,
		filter: schema.gradeColumnFilterBase,
		scope: courseScope,
		key: schema.gradeColumnPK,

		tags: ["Grades"],
		service: db.gradeColumn,

		parseKeyParams(params) {
			return { course: parseCourseParams(params), slug: params.slug as string };
		},
		parseScopeParams(params) {
			return { course: parseCourseParams(params) };
		},
	},
);

export const gradesApi = GET("/api/course/[discipline]/[course]/grades", {
	out: schema.courseGradesSchema,
	summary: "View the exam results of every student",
	description:
		"Lists the exams of the course's grades table and, for every enrolled student, dropped ones included, what each exam reads: a total, or why there is none. Only the course's instructor may read it.",
	operationId: "courseGrades",
	tags: ["Grades"],
	handler: async ({ actor, params }) => {
		return loadCourseGrades(parseCourseParams(params), actor, new Date());
	},
});

export const rollCallApi = CRUD("/api/course/[discipline]/[course]/roll-call", {
	name: "Roll Call",
	plural: "Roll Calls",
	keySegment: "/[week]/[timeSlot]",

	// A roll call is the event `(week, time slot)` it belongs to. Opening,
	// closing and checking in are not exposed: the web app owns them.
	entity: schema.rollCallSchema.omit({ id: true, courseId: true }),
	create: null,
	upsert: false,
	update: schema.rollCallUpdate,
	filter: schema.rollCallFilter.omit({ course: true }),
	scope: courseScope,
	key: schema.rollCallPK,

	tags: ["Roll Calls"],
	service: db.rollCall,

	parseKeyParams(params) {
		return {
			course: parseCourseParams(params),
			week: parseWeekParam(params.week as string),
			timeSlot: params.timeSlot as string,
		};
	},
	parseScopeParams(params) {
		return { course: parseCourseParams(params) };
	},
});

export const attendanceApi = GET(
	"/api/course/[discipline]/[course]/attendance",
	{
		out: schema.courseAttendanceSchema,
		summary: "View the attendance of every student",
		description:
			"Lists the events that had a roll call and, for every enrolled student, dropped ones included, whether they were present at each. An instructor reads every student; a student reads only their own row.",
		operationId: "courseAttendance",
		tags: ["Roll Calls"],
		handler: async ({ actor, params }) => {
			return db.rollCall.courseAttendance(parseCourseParams(params), {
				actor,
			});
		},
	},
);

export const inviteApi = CRUD("/api/invite", {
	name: "Invite",
	plural: "Invites",
	keySegment: "/[publicId]",
	entity: schema.inviteSchema.omit({ id: true, courseId: true }),
	// Over the API a course is only ever named by its natural key; the service
	// itself still accepts the raw id too, e.g. from pages.
	create: schema.inviteCreate.safeExtend({
		course: schema.courseNaturalKey.optional(),
	}),
	update: null,
	filter: schema.inviteFilter.extend({
		course: schema.courseNaturalKey.optional(),
	}),
	key: schema.invitePK,
	tags: ["Invites"],
	upsert: false,
	service: db.invite,
});

export const reportApi = CRUD("/api/report", {
	name: "Report",
	plural: "Reports",
	keySegment: "/[publicId]",
	// The raw id never leaves the server. Attachments are read through
	// `/api/report/[publicId]/attachment/[filename]`, never by blob hash.
	entity: schema.reportSchema.omit({ id: true }),
	// A buffer has no OpenAPI representation, so attachments are not sent here.
	create: schema.reportCreateWithoutAttachments,
	upsert: false,
	update: schema.reportUpdate,
	// The course filter is a service option only: a natural key does not fit a query string.
	filter: schema.reportFilter.omit({ course: true }),
	key: schema.reportPK,
	tags: ["Reports"],
	service: db.report,
});

const repositoryEntity = schema.repositorySchema
	.omit({ id: true, courseId: true })
	.openapi("Repository");
const repositoryTags = ["Repositories"];
const repositoryPath = "/api/course/[discipline]/[course]/repository";

/// The `(course, slug)` a repository path addresses.
function repositoryKey(params: Record<string, string>) {
	return { course: parseCourseParams(params), slug: params.slug as string };
}

export const repositoryApi = {
	findMany: GET(repositoryPath, {
		out: schema.pageOf(repositoryEntity),
		summary: "Find multiple Repositories.",
		operationId: "repositoryList",
		tags: repositoryTags,
		handler: async ({ actor, params }) => ({
			items: await db.repository.findMany(
				{ course: parseCourseParams(params) },
				{ actor },
			),
			next: null,
			prev: null,
		}),
	}),
	findOne: GET(`${repositoryPath}/[slug]`, {
		out: repositoryEntity,
		summary: "Find a single Repository.",
		operationId: "repositoryRead",
		tags: repositoryTags,
		versioned: true,
		handler: async ({ actor, params }) => {
			const key = repositoryKey(params);
			const found = await db.repository.findOne(key, { actor });
			if (!found)
				throw new NotFound("repository", {
					context: { ...key, course: { ...key.course } },
				});
			return found;
		},
	}),
	create: POST(repositoryPath, {
		in: schema.repositoryCreate
			.omit({ course: true })
			.openapi("RepositoryCreate"),
		out: repositoryEntity,
		summary: "Creates a new Repository.",
		operationId: "repositoryCreate",
		tags: repositoryTags,
		handler: async ({ actor, body, params }) =>
			db.repository.create(
				{ ...body, course: parseCourseParams(params) },
				{ actor },
			),
	}),
	upsert: PUT(repositoryPath, {
		in: schema.repositoryCreate
			.omit({ course: true })
			.openapi("RepositoryCreate"),
		out: repositoryEntity,
		summary: "Upsert a single Repository.",
		description:
			"Creates the repository if the slug is free, or returns the existing one unchanged.",
		operationId: "repositoryUpsert",
		tags: repositoryTags,
		versioned: true,
		handler: async ({ actor, body, params, precondition }) =>
			db.repository.upsert(
				{ ...body, course: parseCourseParams(params) },
				{ actor, ...precondition },
			),
	}),
	delete: DELETE(`${repositoryPath}/[slug]`, {
		out: z.object({ deleted: z.boolean() }).openapi("RepositoryDeleted"),
		summary: "Delete a single Repository.",
		operationId: "repositoryDelete",
		tags: repositoryTags,
		versioned: true,
		handler: async ({ actor, params, precondition }) => {
			await db.repository.delete(repositoryKey(params), {
				actor,
				...precondition,
			});
			return { deleted: true };
		},
	}),
	addFiles: POST(`${repositoryPath}/[slug]/files`, {
		in: schema.repositoryFiles.openapi("RepositoryFiles"),
		inMultipart: true,
		out: schema.repositoryFilesResult.openapi("RepositoryFilesResult"),
		summary: "Send the files of a coming commit.",
		description:
			"One multipart part per file, each named after the sha-256 of its bytes. A part whose bytes do not match its name is refused.",
		operationId: "repositoryAddFiles",
		tags: repositoryTags,
		handler: async ({ actor, body, params }) =>
			db.repository.addFiles(repositoryKey(params), body, { actor }),
	}),
	commit: POST(`${repositoryPath}/[slug]/commit`, {
		in: schema.repositoryCommit.openapi("RepositoryCommit"),
		out: repositoryEntity,
		summary: "Record a tree as the new head of a Repository.",
		operationId: "repositoryCommit",
		tags: repositoryTags,
		handler: async ({ actor, body, params }) =>
			db.repository.commit(repositoryKey(params), body, { actor }),
	}),
	rotateToken: POST(`${repositoryPath}/[slug]/rotate-token`, {
		out: repositoryEntity,
		summary: "Replace the clone token of a Repository.",
		description: "The previous clone URL stops resolving.",
		operationId: "repositoryRotateToken",
		tags: repositoryTags,
		handler: async ({ actor, params }) =>
			db.repository.rotateToken(repositoryKey(params), { actor }),
	}),
};

export const blobMissingApi = POST("/api/blob/missing", {
	in: schema.blobMissingInput.openapi("BlobMissingInput"),
	out: schema.blobMissingResult.openapi("BlobMissingResult"),
	summary: "List the hashes the server has no blob for.",
	description:
		"Lets a client send only the files the server lacks. Open to any authenticated user: knowing a hash already gives access to its bytes.",
	operationId: "blobMissing",
	tags: ["Blobs"],
	handler: async ({ actor, body }) => ({
		missing: await db.blob.missing(body.hashes, { actor }),
	}),
});

/// Swaps a `FILE`'s hash for the bytes sent with it, so the service writes
/// the blob and its attachment together; without them the hash stays.
function inlineResourceFile<B>(body: B, files: Record<string, Buffer>): B {
	const data = (body as { data?: { type: string; hash?: string } }).data;
	const bytes = data?.type === "FILE" && data.hash && files[data.hash];
	if (!data || !bytes) return body;
	const { hash: _, ...rest } = data;
	return { ...body, data: { ...rest, buffer: bytes } };
}

export const resourceApi = CRUD("/api/course/[discipline]/[course]/resource", {
	name: "Resource",
	plural: "Resources",
	keySegment: "/[slug]",

	// Over the API an event is the `(week, time slot)` it occupies, never its id.
	entity: schema.resourceSchema
		.omit({ id: true, courseId: true })
		.extend({ event: schema.resourceEventKey.nullable() }),
	create: schema.resourceCreateRest.omit({ course: true }),
	update: schema.resourceUpdateRest,
	filter: schema.resourceFilterBase,
	scope: courseScope,
	key: schema.resourcePK,

	tags: ["Resources"],
	service: db.resource,

	withFiles: inlineResourceFile,

	parseKeyParams(params: Record<string, string>) {
		return { course: parseCourseParams(params), slug: params.slug as string };
	},
	parseScopeParams(params: Record<string, string>) {
		return { course: parseCourseParams(params) };
	},
});

/// The component as the REST reads it: its source tree and the build of the installed builder.
const componentEntity = schema.componentSchema.omit({
	id: true,
	courseId: true,
});

export const componentApi = CRUD(
	"/api/course/[discipline]/[course]/component",
	{
		name: "Component",
		plural: "Components",
		keySegment: "/[slug]",

		entity: componentEntity,
		create: schema.componentWriteCreate.omit({ course: true, blobs: true }),
		update: schema.componentWriteUpdate.omit({ blobs: true }),
		filter: schema.componentFilter.omit({ course: true }),
		scope: courseScope,
		key: schema.componentPK,

		tags: ["Components"],
		service: db.component,

		withFiles: inlineBlobs,

		parseKeyParams(params: Record<string, string>) {
			return { course: parseCourseParams(params), slug: params.slug as string };
		},
		parseScopeParams(params: Record<string, string>) {
			return { course: parseCourseParams(params) };
		},
	},
);

export const questionApi = CRUD("/api/course/[discipline]/[course]/question", {
	name: "Question",
	plural: "Questions",
	keySegment: "/[slug]",

	// `db.question` reads return either the full document or its public half
	// (`QuestionView`), so the API entity mirrors that union, minus `id`.
	entity: z.union([
		schema.questionFullSchema.omit({ id: true }),
		schema.questionPublicSchema.omit({ id: true }),
	]),
	create: schema.questionWriteCreate.omit({ course: true, blobs: true }),
	update: schema.questionWriteUpdate.omit({ blobs: true }),
	filter: schema.questionFilterBase,
	scope: courseScope,
	key: schema.questionPK,
	findOneQuery: schema.questionFindOneQuery,

	tags: ["Questions"],
	service: db.question,

	withFiles: inlineBlobs,

	parseKeyParams(params) {
		return { course: parseCourseParams(params), slug: params.slug as string };
	},
	parseScopeParams(params) {
		return { course: parseCourseParams(params) };
	},
});

// Nested inside a response's `submissions` array too, so both `responseApi`
// and `submitApi` reuse it — a raw id under an array is still a raw id.
const apiSubmissionEntity = schema.submissionSchema.omit({
	id: true,
	responseId: true,
	questionId: true,
});

const apiResponseEntity = schema.responseSchema
	.omit({ id: true, courseId: true, examId: true })
	.extend({ submissions: z.array(apiSubmissionEntity) });

export const responseApi = CRUD("/api/course/[discipline]/[course]/response", {
	name: "Response",
	plural: "Responses",
	keySegment: "/[publicId]",

	entity: apiResponseEntity,
	create: schema.responseCreate.omit({ course: true }),
	update: schema.responseUpdate,
	filter: schema.responseFilterBase,
	scope: courseScope,
	key: schema.responsePK,

	tags: ["Responses"],
	service: db.response,

	parseKeyParams(params) {
		return {
			publicId: params.publicId as string,
			course: parseCourseParams(params),
		};
	},
	parseScopeParams(params) {
		return { course: parseCourseParams(params) };
	},
});

// Over the API a response is only ever named by its `publicId`; the service
// itself still accepts `{ id }` too, e.g. from pages.
const submissionResponseRef = z.object({ publicId: schema.publicId });

export const submissionApi = CRUD(
	"/api/course/[discipline]/[course]/submission",
	{
		name: "Submission",
		plural: "Submissions",
		keySegment: "/[publicId]",

		entity: apiSubmissionEntity,
		create: schema.submissionCreate
			.omit({ course: true })
			.extend({ response: submissionResponseRef }),
		upsert: false,
		update: schema.submissionUpdate,
		filter: schema.submissionFilterBase.extend({
			response: submissionResponseRef.optional(),
		}),
		scope: courseScope,
		key: schema.submissionPK,

		tags: ["Submissions"],
		service: db.submission,

		parseKeyParams(params) {
			return {
				publicId: params.publicId as string,
				course: parseCourseParams(params),
			};
		},
		parseScopeParams(params) {
			return { course: parseCourseParams(params) };
		},
	},
);

/// The submission a feedback path is nested under, bound to the path's course.
function submissionInCourse(params: Record<string, string>) {
	return {
		publicId: params.publicId as string,
		course: parseCourseParams(params),
	};
}

/**
 * Nested under the submission it grades: a `ref` is only unique once the
 * submission is known, so `(submission, ref)` is addressed by the path rather
 * than by an opaque id.
 */
export const feedbackApi = CRUD(
	"/api/course/[discipline]/[course]/submission/[publicId]/feedback",
	{
		name: "Feedback",
		plural: "Feedback",
		keySegment: "/[ref]",

		entity: schema.feedbackSchema.omit({ id: true, submissionId: true }),
		// PUT addresses the collection, so the `ref` of the pass being written
		// travels in the body, same as it does on POST.
		create: schema.feedbackCreate.omit({ submission: true }),
		update: schema.feedbackUpdate,
		filter: schema.feedbackFilterBase.omit({ submission: true }),
		scope: courseScope,
		key: schema.feedbackPK,

		tags: ["Feedback"],
		service: db.feedback,

		parseKeyParams(params) {
			return {
				submission: submissionInCourse(params),
				ref: params.ref as string,
			};
		},
		parseCreateParams(params) {
			return { submission: submissionInCourse(params) };
		},
		parseListParams(params) {
			return {
				course: parseCourseParams(params),
				submission: submissionInCourse(params),
			};
		},
	},
);

export const submitApi = POST("/api/course/[discipline]/[course]/submit", {
	in: schema.responseSubmit.omit({ course: true }),
	out: apiResponseEntity,
	summary: "Answer a question",
	description:
		"Resolves the answer slot for the question — creating it when the student has not answered before — and appends one attempt to it. Returns the slot with every attempt it now holds.",
	operationId: "submit",
	tags: ["Responses"],
	handler: async ({ actor, body, params }) => {
		return db.response.submit(
			{ ...body, course: parseCourseParams(params) },
			{ actor },
		);
	},
});

// export const sessionApi = CRUD("/api/session", {
//     name: "Session",
//     entity: schema.sessionSchema,
//     create: schema.sessionCreate,
//     update: z.any(),
//     filter: z.any(),
//     filterPk: schema.sessionPK,
//     tags: ["Sessions"],
//     service: db.session,
// });

export const timeSlotApi = CRUD("/api/course/[discipline]/[course]/time-slot", {
	name: "TimeSlot",
	plural: "Time Slots",
	keySegment: "/[slug]",

	entity: schema.timeSlotSchema.omit({ id: true, courseId: true }),
	create: schema.timeSlotCreate.omit({ course: true }),
	update: schema.timeSlotUpdate,
	filter: schema.timeSlotFilterBase,
	scope: courseScope,
	key: schema.timeSlotPK,

	tags: ["Time Slots"],
	service: db.timeSlot,

	parseKeyParams(params) {
		return { course: parseCourseParams(params), slug: params.slug as string };
	},
	parseScopeParams(params) {
		return { course: parseCourseParams(params) };
	},
});

// TODO: document Errors
const userTags = ["Users"];
const userErrors = {
	// TODO: Define user-related errors here
};

export const userApi = {
	viewMe: GET("/api/user/me", {
		out: schema.userSchema.omit({ passwordHash: true }),
		summary: "View current user information",
		tags: userTags,
		errors: userErrors,
		handler: async (args) => {
			return db.user.findOne(
				{ username: args.actor.username },
				{ actor: args.actor },
			);
		},
	}),
	updateMe: PATCH("/api/user/me", {
		in: schema.userUpdate,
		out: schema.userSchema.omit({ passwordHash: true }),
		summary: "Update current user information",
		tags: userTags,
		errors: userErrors,
		handler: async (args) => {
			return db.user.update({ username: args.actor.username }, args.body, {
				actor: args.actor,
			});
		},
	}),
	changePassword: POST("/api/user/me/change-password", {
		in: schema.passwordChange.openapi("PasswordChangeRequest"),
		out: z.object({ success: z.boolean() }).openapi("PasswordChangeResponse"),
		summary: "Change the current user's password",
		description:
			"Requires the current password. Every session the user holds is revoked, so a browser client has to log in again; API keys are left alone.",
		operationId: "changePassword",
		tags: userTags,
		errors: userErrors,
		handler: async ({ actor, body, cookies }) => {
			await db.auth.apiChangePassword(body, { actor });
			clearSessionCookie(cookies);
			return { success: true };
		},
	}),
	...CRUD("/api/user", {
		name: "User",
		keySegment: "/[username]",
		entity: schema.userSchema.pick({ username: true, name: true }),
		create: schema.userCreate,
		update: schema.userUpdate,
		filter: schema.userFilter.omit({ take: true }),
		key: schema.userPK,
		tags: userTags,
		service: db.user,
	}),
};

const responseFilePath =
	"/api/course/[discipline]/[course]/exam/[slug]/question/[question]/file";

/// The upload question of the exam a response file path addresses.
function responseFileKeyOf(params: Record<string, string>) {
	return {
		course: parseCourseParams(params),
		exam: params.slug as string,
		question: params.question as string,
	};
}

const responseFileList = schema.responseFileList.openapi("ResponseFileList");

export const responseFileApi = {
	add: POST(responseFilePath, {
		in: schema.responseFileUpload.openapi("ResponseFileUpload"),
		inMultipart: true,
		out: responseFileList,
		summary: "Send a file to an upload question of the caller's attempt.",
		description:
			"Multipart with a file part `file` and a text part `name`, the name the client knows the file by. A file with the same stored name replaces the previous one. Answers the list of files of the question after the write.",
		operationId: "responseFileAdd",
		tags: ["Responses"],
		handler: async ({ actor, body, params }) =>
			db.response.uploadFile(
				{
					...responseFileKeyOf(params),
					filename: body.name,
					bytes: body.file,
				},
				{ actor },
			),
	}),
	remove: DELETE(`${responseFilePath}/[name]`, {
		out: responseFileList,
		summary: "Remove a file of an upload question of the caller's attempt.",
		description:
			"The file is addressed by its stored name, as the list of files gives it. Answers the list of files left.",
		operationId: "responseFileRemove",
		tags: ["Responses"],
		handler: async ({ actor, params }) =>
			db.response.removeFile(
				{ ...responseFileKeyOf(params), filename: params.name as string },
				{ actor },
			),
	}),
};

const rubricTags = ["Rubrics"];
const rubricPath =
	"/api/course/[discipline]/[course]/exam/[slug]/question/[question]/rubric";

/// The rubric of the question a rubric path addresses.
function rubricKeyOf(params: Record<string, string>) {
	return {
		course: parseCourseParams(params),
		exam: params.slug as string,
		question: params.question as string,
	};
}

/// The rubric item a rubric item path addresses.
function rubricItemKeyOf(params: Record<string, string>) {
	return { ...rubricKeyOf(params), key: params.key as string };
}

const rubricItemEntity = schema.rubricItemSchema.openapi("RubricItem");

export const rubricApi = {
	read: GET(rubricPath, {
		out: schema.rubricSchema.openapi("Rubric"),
		summary: "Read the grading rubric of a question in an exam.",
		description:
			"Without a stored rubric, answers the question's initial rubric flagged `initial`, and writes nothing.",
		operationId: "rubricRead",
		tags: rubricTags,
		versioned: true,
		handler: async ({ actor, params }) =>
			db.rubric.findOne(rubricKeyOf(params), { actor }),
	}),
	update: PATCH(rubricPath, {
		in: schema.rubricUpdate.openapi("RubricUpdate"),
		out: schema.rubricSchema.openapi("Rubric"),
		summary: "Set the base score of a rubric.",
		operationId: "rubricUpdate",
		tags: rubricTags,
		versioned: true,
		handler: async ({ actor, body, params, precondition }) =>
			db.rubric.update(rubricKeyOf(params), body, { actor, ...precondition }),
	}),
	createItem: POST(`${rubricPath}/item`, {
		in: schema.rubricItemCreate.openapi("RubricItemCreate"),
		out: rubricItemEntity,
		summary: "Add an item to a rubric.",
		operationId: "rubricItemCreate",
		tags: rubricTags,
		handler: async ({ actor, body, params }) =>
			db.rubric.createItem(rubricKeyOf(params), body, { actor }),
	}),
	updateItem: PATCH(`${rubricPath}/item/[key]`, {
		in: schema.rubricItemUpdate.openapi("RubricItemUpdate"),
		out: rubricItemEntity,
		summary: "Change some fields of a rubric item.",
		operationId: "rubricItemUpdate",
		tags: rubricTags,
		versioned: true,
		handler: async ({ actor, body, params, precondition }) =>
			db.rubric.updateItem(rubricItemKeyOf(params), body, {
				actor,
				...precondition,
			}),
	}),
	putItem: PUT(`${rubricPath}/item/[key]`, {
		in: schema.rubricItemPut.openapi("RubricItemPut"),
		out: rubricItemEntity,
		summary: "Create or replace a rubric item under the given key.",
		description:
			"Idempotent. Optional fields left out are cleared; a changed value recomputes the passes that apply the item.",
		operationId: "rubricItemPut",
		tags: rubricTags,
		versioned: true,
		handler: async ({ actor, body, params, precondition }) =>
			db.rubric.upsertItem(rubricItemKeyOf(params), body, {
				actor,
				...precondition,
			}),
	}),
	deleteItem: DELETE(`${rubricPath}/item/[key]`, {
		out: z.object({ deleted: z.boolean() }).openapi("RubricItemDeleted"),
		summary: "Delete a rubric item.",
		description:
			"Also removes the item from every pass that applied it and recomputes them. Resolves when the item is already gone.",
		operationId: "rubricItemDelete",
		tags: rubricTags,
		versioned: true,
		handler: async ({ actor, params, precondition }) => {
			await db.rubric.deleteItem(rubricItemKeyOf(params), {
				actor,
				...precondition,
			});
			return { deleted: true };
		},
	}),
	splitItem: POST(`${rubricPath}/item/[key]/split`, {
		in: schema.rubricSplit.openapi("RubricSplit"),
		out: rubricItemEntity.array(),
		summary: "Split a rubric item into finer items.",
		description:
			"The item is retired, not removed: passes that applied it keep their score.",
		operationId: "rubricItemSplit",
		tags: rubricTags,
		handler: async ({ actor, body, params }) =>
			db.rubric.splitItem(rubricItemKeyOf(params), body, { actor }),
	}),
	renameGroup: POST(`${rubricPath}/rename-group`, {
		in: schema.rubricRenameGroup.openapi("RubricRenameGroup"),
		out: schema.rubricRenameResult.openapi("RubricRenameResult"),
		summary: "Rename a group of rubric items.",
		operationId: "rubricRenameGroup",
		tags: rubricTags,
		handler: async ({ actor, body, params }) =>
			db.rubric.renameGroup(rubricKeyOf(params), body, { actor }),
	}),
	preview: POST(`${rubricPath}/preview`, {
		in: schema.rubricChange.openapi("RubricChange"),
		out: schema.rubricPreview.openapi("RubricPreview"),
		summary: "Count the passes a rubric change would move.",
		description:
			"Writes nothing. `released` counts the passes students already read.",
		operationId: "rubricPreview",
		tags: rubricTags,
		handler: async ({ actor, body, params }) =>
			db.rubric.preview(rubricKeyOf(params), body, { actor }),
	}),
};

const assignmentEntity = schema.assignmentSchema
	.omit({ id: true, courseId: true })
	.openapi("Assignment");
const assignmentTags = ["Assignments"];
const assignmentPath = "/api/course/[discipline]/[course]/assignment";

/// The `(course, slug)` an assignment path addresses.
function assignmentKey(params: Record<string, string>) {
	return { course: parseCourseParams(params), slug: params.slug as string };
}

/// A team as the instructor sees it over the API: no id, token, join code or base commit.
const teamFields = schema.teamSchema
	.omit({ id: true, assignmentId: true, baseSha: true, members: true })
	.extend({
		members: z.array(
			schema.teamMemberSchema.pick({ username: true, name: true }),
		),
	});
const teamEntity = teamFields.openapi("Team");
/// A push as the listing of teams carries it.
const teamPushFields = schema.teamPushSchema.pick({
	newSha: true,
	createdAt: true,
	username: true,
});
const teamListedEntity = teamFields
	.extend({
		delivery: z.object({
			onTime: teamPushFields.nullable(),
			late: teamPushFields.nullable(),
		}),
		checkpoints: z.array(
			z.object({ slug: z.string(), push: teamPushFields.nullable() }),
		),
		sizeException: schema.teamSizeException.nullable(),
	})
	.openapi("TeamListed");
const teamPath = `${assignmentPath}/[slug]/team`;

/// The team `[team]` of the assignment in the path, as the instructor edits it.
function locateTeam(
	actor: Parameters<typeof db.team.locate>[1]["actor"],
	params: Record<string, string>,
) {
	return db.team.locate(
		{ ...assignmentKey(params), publicId: params.team as string },
		{ actor },
	);
}

export const assignmentApi = {
	findMany: GET(assignmentPath, {
		out: schema.pageOf(assignmentEntity),
		summary: "Find multiple Assignments.",
		operationId: "assignmentList",
		tags: assignmentTags,
		handler: async ({ actor, params }) => ({
			items: await db.assignment.findMany(
				{ course: parseCourseParams(params) },
				{ actor },
			),
			next: null,
			prev: null,
		}),
	}),
	findOne: GET(`${assignmentPath}/[slug]`, {
		out: assignmentEntity,
		summary: "Find a single Assignment.",
		operationId: "assignmentRead",
		tags: assignmentTags,
		versioned: true,
		handler: async ({ actor, params }) =>
			db.assignment.findOne(assignmentKey(params), { actor }),
	}),
	upsert: PUT(`${assignmentPath}/[slug]`, {
		in: schema.assignmentPut.openapi("AssignmentPut"),
		out: assignmentEntity,
		summary: "Create or update an Assignment.",
		description:
			"A field left out keeps its stored value; null clears it. The deadline of a team is never touched.",
		operationId: "assignmentUpsert",
		tags: assignmentTags,
		versioned: true,
		handler: async ({ actor, body, params, precondition }) =>
			db.assignment.upsert(
				{ ...body, ...assignmentKey(params) },
				{ actor, ...precondition },
			),
	}),
	delete: DELETE(`${assignmentPath}/[slug]`, {
		in: schema.assignmentRemove.openapi("AssignmentRemove"),
		out: z.object({ deleted: z.boolean() }).openapi("AssignmentDeleted"),
		summary: "Delete an Assignment.",
		description:
			"Answers 409 while the assignment has teams, unless `force` is true: then its teams and their repositories go too.",
		operationId: "assignmentDelete",
		tags: assignmentTags,
		versioned: true,
		handler: async ({ actor, body, params, precondition }) => {
			await db.assignment.remove(assignmentKey(params), body, {
				actor,
				...precondition,
			});
			return { deleted: true };
		},
	}),
};

export const teamApi = {
	findMany: GET(teamPath, {
		out: schema.pageOf(teamListedEntity),
		summary: "List the teams of an Assignment with their deliveries.",
		operationId: "teamList",
		tags: assignmentTags,
		handler: async ({ actor, params }) => ({
			items: await db.team.listWithDeliveries(assignmentKey(params), {
				actor,
			}),
			next: null,
			prev: null,
		}),
	}),
	create: POST(teamPath, {
		in: schema.teamCreateFor.openapi("TeamCreate"),
		out: teamEntity,
		summary: "Make a team with the given students.",
		operationId: "teamCreate",
		tags: assignmentTags,
		handler: async ({ actor, body, params }) =>
			db.team.createFor(assignmentKey(params), body, { actor }),
	}),
	update: PATCH(`${teamPath}/[team]`, {
		in: schema.teamPatch.openapi("TeamPatch"),
		out: teamEntity,
		summary: "Rename a team or give it its own deadline.",
		description: "`dueAt: null` goes back to the deadline of the assignment.",
		operationId: "teamUpdate",
		tags: assignmentTags,
		handler: async ({ actor, body, params }) => {
			const pk = await locateTeam(actor, params);
			let team: Awaited<ReturnType<typeof db.team.rename>> | undefined;
			if (body.name !== undefined) {
				team = await db.team.rename(pk, body.name, { actor });
			}
			if (body.dueAt !== undefined) {
				team = await db.team.setDueAt(pk, body.dueAt, { actor });
			}
			return team as NonNullable<typeof team>;
		},
	}),
	delete: DELETE(`${teamPath}/[team]`, {
		out: z.object({ deleted: z.boolean() }).openapi("TeamDeleted"),
		summary: "Delete a team and its repository.",
		operationId: "teamDelete",
		tags: assignmentTags,
		handler: async ({ actor, params }) => {
			await db.team.remove(await locateTeam(actor, params), { actor });
			return { deleted: true };
		},
	}),
	putMember: PUT(`${teamPath}/[team]/member/[username]`, {
		out: teamEntity,
		summary: "Put a student in a team, taking them out of another.",
		description:
			"Idempotent: a student already in the team keeps their token. A student who moves gets a new one.",
		operationId: "teamMemberPut",
		tags: assignmentTags,
		handler: async ({ actor, params }) =>
			db.team.addMember(
				await locateTeam(actor, params),
				params.username as string,
				{ actor },
			),
	}),
	deleteMember: DELETE(`${teamPath}/[team]/member/[username]`, {
		out: teamEntity,
		summary: "Take a student out of a team.",
		description: "The team stays, with its repository and pushes.",
		operationId: "teamMemberDelete",
		tags: assignmentTags,
		handler: async ({ actor, params }) =>
			db.team.removeMember(
				await locateTeam(actor, params),
				params.username as string,
				{ actor },
			),
	}),
};
