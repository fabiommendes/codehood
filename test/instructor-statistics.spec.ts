/**
 * `db.course.instructorStatistics` counts what the instructor's home shows
 * without loading answers, grading passes or every attempt's submissions.
 *
 * The home built from it must equal the home the old loader built from every
 * attempt with its counting submissions and every grading pass
 * (`test/helpers/legacy-instructor-home.ts`), and each attempt's `pending`
 * must equal `examResult(...).pending`, across graded, pending, not-graded,
 * adjusted, empty and in-progress attempts, exceptions, regrade requests,
 * practice, draft and simulated attempts, several exams and courses, and the
 * seeded database.
 */
import { expect, test } from "@playwright/test";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { FULL_ACCESS, type UserActor } from "@/auth/actor";
import { NotAllowed } from "@/core/error";
import { isoDate } from "@/core/schemas/base";
import { db, type schema } from "@/db";
import { PrismaClient, prisma } from "@/db/client";
import { makeCourseService } from "@/db/services/course.service";
import { persistedExamExceptionFactory } from "@/fixtures/exam-exception.factory";
import { persistedQuestionFactory } from "@/fixtures/question.factory";
import { loadInstructorHome } from "@/loaders/load-instructor-home";
import type { QuestionType } from "@/mdq";
import {
	actorOf,
	enroll,
	makeCourse,
	makeExam,
	tag,
} from "./conditional-write-exam-support";
import { legacyLoadInstructorHome } from "./helpers/legacy-instructor-home";
import { restoreSeededDatabase, SEEDED_INSTRUCTORS } from "./seed-support";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/// One instant for the whole file, so both loaders judge every exam at the same time.
const NOW = new Date();

function at(ms: number): Date {
	return new Date(NOW.getTime() + ms);
}

type Kind = "AUTOSAVE" | "SUBMIT" | "FINAL";
type Status =
	| "PENDING_GRADE"
	| "WILL_NOT_GRADE"
	| "GRADED_AUTOMATICALLY"
	| "GRADED_MANUALLY"
	| "PRETEST_FAILED";

/// A question of `type` in the course, published.
async function question(courseId: schema.CourseId, type: QuestionType) {
	return persistedQuestionFactory.create(
		{ course: courseId, slug: tag(`${type}-`), status: "PUBLISHED" },
		{ transient: { type } },
	);
}

/// Writes rows straight to the tables, so each case sets exactly the kind, status, author and time it needs.
function rows(
	examId: schema.ExamId,
	slugs: Record<string, schema.QuestionRefId>,
) {
	return {
		async attempt(
			author: string,
			fields: {
				open?: boolean;
				createdBy?: string;
				preview?: boolean;
				slotKey?: number;
				createdAt?: Date;
			} = {},
		) {
			return prisma.response.create({
				data: {
					publicId: tag("attempt-"),
					authorId: author,
					examId,
					acceptingSubmissions: fields.open ?? false,
					closedAt: fields.open ? null : at(-HOUR),
					createdById: fields.createdBy ?? null,
					preview: fields.preview ?? false,
					slotKey: fields.slotKey ?? 0,
					createdAt: fields.createdAt ?? at(-2 * HOUR),
				},
			});
		},
		async answer(
			attempt: { id: schema.ResponseId },
			slug: string,
			fields: {
				kind?: Kind;
				status?: Status;
				createdBy?: string;
				createdAt?: Date;
				payload?: string;
			} = {},
		) {
			const questionId = slugs[slug];
			if (questionId === undefined) throw new Error(`no question ${slug}`);
			return prisma.submission.create({
				data: {
					publicId: tag("sub-"),
					responseId: attempt.id,
					questionId,
					kind: fields.kind ?? "AUTOSAVE",
					status: fields.status ?? "PENDING_GRADE",
					createdById: fields.createdBy ?? null,
					createdAt: fields.createdAt ?? at(-90 * MINUTE),
					payload: fields.payload ?? "an answer",
				},
			});
		},
		async grade(
			submission: { id: schema.SubmissionId },
			score: string,
			fields: { updatedAt?: Date; text?: string; bot?: boolean } = {},
		) {
			return prisma.feedback.create({
				data: {
					ref: tag("pass-"),
					submissionId: submission.id,
					score,
					...(fields.bot ? { botId: "fixture-bot" } : {}),
					feedback: fields.text ?? "A comment the home must never read.",
					notes: "Private notes the home must never read.",
					updatedAt: fields.updatedAt ?? at(-30 * MINUTE),
				},
			});
		},
		async adjust(
			attempt: { id: schema.ResponseId },
			op: "SET" | "FACTOR" | "OFFSET",
			value: string,
			createdBy: string,
			fields: { question?: string; revoked?: boolean } = {},
		) {
			const questionRefId =
				fields.question === undefined ? null : slugs[fields.question];
			if (questionRefId === undefined)
				throw new Error(`no question ${fields.question}`);
			return prisma.examAdjustment.create({
				data: {
					publicId: tag("adj-"),
					responseId: attempt.id,
					questionRefId,
					op,
					value,
					createdById: createdBy,
					...(fields.revoked
						? { revokedAt: at(-MINUTE), revokedById: createdBy }
						: {}),
				},
			});
		},
		async contest(
			submission: { id: schema.SubmissionId },
			status: "OPEN" | "ACCEPTED" | "REJECTED" = "OPEN",
			createdAt = at(-20 * MINUTE),
		) {
			return prisma.regradeRequest.create({
				data: {
					publicId: tag("regrade-"),
					submissionId: submission.id,
					message: "Please look again.",
					status,
					createdAt,
				},
			});
		},
	};
}

/// An exam of the course with `questions`, the ids of its questions by slug, and its row writers.
async function exam(
	courseId: schema.CourseId,
	questions: { slug: string; id: schema.QuestionRefId }[],
	fields: Parameters<typeof makeExam>[1],
) {
	const created = await makeExam(courseId, {
		questions: questions.map(({ slug }) => ({ slug })),
		...fields,
	});
	const slugs: Record<string, schema.QuestionRefId> = Object.fromEntries(
		questions.map((q) => [q.slug, q.id]),
	);
	return { exam: created, ...rows(created.id, slugs) };
}

/// A question whose document breaks a rule of the mdq spec: a fill-in stem naming a blank it never defines.
async function brokenQuestion(courseId: schema.CourseId) {
	const created = await question(courseId, "fill-in");
	const ref = await prisma.questionRef.findUniqueOrThrow({
		where: { id: created.id },
		select: { latest: { select: { id: true, privatePayload: true } } },
	});
	if (!ref.latest) throw new Error("no version");
	const document = ref.latest.privatePayload as { stem: string };
	await prisma.questionData.update({
		where: { id: ref.latest.id },
		data: {
			privatePayload: { ...document, stem: `${document.stem} [^ghost]` },
		},
	});
	return created;
}

/**
 * Two courses of one instructor with every case the pending count and the
 * home's counters tell apart.
 */
async function makeWorld() {
	const { course, instructor } = await makeCourse();
	const staff = actorOf(instructor);
	const teacher = instructor.username;
	const students = await Promise.all(
		Array.from({ length: 14 }, () => enroll(course.id)),
	);
	const s = (i: number) => {
		const student = students[i];
		if (!student) throw new Error(`no student ${i}`);
		return student.username;
	};
	const [essay, choice, numeric, code, fill] = await Promise.all([
		question(course.id, "essay"),
		question(course.id, "multiple-choice"),
		question(course.id, "numeric"),
		question(course.id, "essay"),
		brokenQuestion(course.id),
	]);
	const all = [essay, choice, numeric, code, fill];

	// A graded exam closed yesterday, grades not released.
	const closed = await exam(course.id, all, {
		status: "COMPLETED",
		scheduledAt: at(-DAY),
		duration: { minutes: 120 },
	});
	{
		const w = closed;
		// Objective answers graded by the bot, the essay waiting.
		const a = await w.attempt(s(0));
		await w.grade(
			await w.answer(a, choice.slug, { status: "GRADED_AUTOMATICALLY" }),
			"1",
			{ bot: true },
		);
		await w.grade(
			await w.answer(a, numeric.slug, { status: "GRADED_AUTOMATICALLY" }),
			"0",
			{ bot: true },
		);
		await w.answer(a, essay.slug);
		// The essay graded, but a newer autosave came after the grade: the newest counts.
		const b = await w.attempt(s(1));
		await w.grade(
			await w.answer(b, essay.slug, { createdAt: at(-100 * MINUTE) }),
			"1",
		);
		await w.answer(b, essay.slug, { createdAt: at(-95 * MINUTE) });
		// Two saves at the same instant: the higher id counts, and it has no grade.
		const c = await w.attempt(s(2));
		const tie = at(-80 * MINUTE);
		await w.grade(await w.answer(c, essay.slug, { createdAt: tie }), "1");
		await w.answer(c, essay.slug, { createdAt: tie });
		// The newest answer will not be graded; the essay graded twice.
		const d = await w.attempt(s(3));
		await w.answer(d, choice.slug, { status: "WILL_NOT_GRADE" });
		const twice = await w.answer(d, essay.slug);
		await w.grade(twice, "1", { updatedAt: at(-50 * MINUTE) });
		await w.grade(twice, "1/2", { updatedAt: at(-40 * MINUTE) });
		// Code sends: one graded, one waiting; and a question whose sends all failed the pretest.
		const e = await w.attempt(s(4));
		await w.grade(
			await w.answer(e, code.slug, {
				kind: "SUBMIT",
				status: "GRADED_AUTOMATICALLY",
				createdAt: at(-100 * MINUTE),
				payload: 'main = text "one"',
			}),
			"1/2",
			{ bot: true },
		);
		await w.answer(e, code.slug, {
			kind: "FINAL",
			createdAt: at(-90 * MINUTE),
			payload: 'main = text "two"',
		});
		await w.answer(e, code.slug, { createdAt: at(-85 * MINUTE) });
		await w.answer(e, numeric.slug, {
			kind: "SUBMIT",
			status: "PRETEST_FAILED",
		});
		// An older send still waiting under a newer graded one: the question waits.
		const sends = await w.attempt(s(12));
		await w.answer(sends, code.slug, {
			kind: "SUBMIT",
			createdAt: at(-100 * MINUTE),
		});
		await w.grade(
			await w.answer(sends, code.slug, {
				kind: "SUBMIT",
				status: "GRADED_AUTOMATICALLY",
				createdAt: at(-90 * MINUTE),
			}),
			"1",
			{ bot: true },
		);
		// A pending essay under a FACTOR 0 is sanctioned, not pending; one under a FACTOR 0.5 stays pending.
		const f = await w.attempt(s(5));
		await w.answer(f, essay.slug);
		await w.answer(f, numeric.slug);
		await w.adjust(f, "FACTOR", "0", teacher, { question: essay.slug });
		await w.adjust(f, "FACTOR", "0.5", teacher, { question: numeric.slug });
		// A SET on the exam fixes the total: nothing pending. A revoked SET counts for nothing.
		const g = await w.attempt(s(6));
		await w.answer(g, essay.slug);
		await w.adjust(g, "SET", "0.8", teacher);
		const h = await w.attempt(s(7));
		await w.answer(h, essay.slug);
		await w.adjust(h, "SET", "0.8", teacher, { revoked: true });
		await w.adjust(h, "OFFSET", "0.1", teacher);
		// The empty attempt: made by the instructor, with a grade on a blank question.
		const empty = await w.attempt(s(8), { createdBy: teacher });
		await w.grade(
			await w.answer(empty, essay.slug, {
				createdBy: teacher,
				status: "GRADED_MANUALLY",
			}),
			"0",
		);
		await w.adjust(empty, "OFFSET", "0.1", teacher);
		// Made by the instructor, then answered by the student: not empty.
		const taken = await w.attempt(s(9), { createdBy: teacher });
		await w.answer(taken, essay.slug, { createdBy: teacher });
		await w.answer(taken, choice.slug);
		// The newest answer by the instructor, an older one by the student.
		const mixed = await w.attempt(s(10));
		await w.answer(mixed, essay.slug, { createdAt: at(-100 * MINUTE) });
		await w.grade(
			await w.answer(mixed, essay.slug, {
				createdBy: teacher,
				createdAt: at(-60 * MINUTE),
				status: "GRADED_MANUALLY",
			}),
			"1/2",
		);
		// The instructor's simulation and an answer to a question the exam no longer has.
		const preview = await w.attempt(teacher, { preview: true });
		await w.answer(preview, essay.slug);
		const other = await question(course.id, "essay");
		await rows(w.exam.id, { [other.slug]: other.id }).answer(
			await w.attempt(s(11)),
			other.slug,
		);
		// Regrade requests: two open, one already answered.
		await w.contest(
			await w.answer(a, fill.slug, { status: "GRADED_MANUALLY" }),
			"OPEN",
			at(-3 * HOUR),
		);
		await w.contest(await w.answer(d, fill.slug), "OPEN", at(-HOUR));
		await w.contest(await w.answer(c, fill.slug), "REJECTED");
	}

	// An exam open now: attempts in progress, one submitted, an exception that runs past the end.
	const open = await exam(course.id, [essay, choice], {
		status: "ONGOING",
		scheduledAt: at(-10 * MINUTE),
		duration: { minutes: 60 },
	});
	{
		const w = open;
		const working = await w.attempt(s(0), {
			open: true,
			createdAt: at(-5 * MINUTE),
		});
		await w.answer(working, essay.slug, { createdAt: at(-MINUTE) });
		const done = await w.attempt(s(1), { createdAt: at(-8 * MINUTE) });
		await w.answer(done, essay.slug, { createdAt: at(-2 * MINUTE) });
		await w.attempt(s(2), { createdBy: teacher, createdAt: at(-MINUTE) });
		// Made by the instructor, answered by the student: a delivery like any other.
		const helped = await w.attempt(s(4), {
			createdBy: teacher,
			createdAt: at(-9 * MINUTE),
		});
		await w.answer(helped, choice.slug, { createdAt: at(-3 * MINUTE) });
		await persistedExamExceptionFactory.create(
			{
				course: course.id,
				exam: w.exam.slug,
				username: s(3),
				extraTime: { minutes: 90 },
			},
			{ transient: { actor: staff.actor } },
		);
	}

	// A closed quiz, everything graded; and an exam whose makeup is still ahead.
	const quiz = await exam(course.id, [choice], {
		type: "QUIZ",
		status: "COMPLETED",
		scheduledAt: at(-2 * DAY),
		duration: { minutes: 30 },
	});
	await quiz.grade(
		await quiz.answer(await quiz.attempt(s(0)), choice.slug, {
			status: "GRADED_AUTOMATICALLY",
		}),
		"1",
		{ bot: true },
	);
	const makeup = await exam(course.id, [choice], {
		status: "COMPLETED",
		scheduledAt: at(-2 * DAY),
		duration: { minutes: 30 },
	});
	await makeup.grade(
		await makeup.answer(await makeup.attempt(s(0)), choice.slug, {
			status: "GRADED_AUTOMATICALLY",
		}),
		"1",
		{ bot: true },
	);
	await persistedExamExceptionFactory.create(
		{
			course: course.id,
			exam: makeup.exam.slug,
			username: s(1),
			extraTime: null,
			scheduledAt: at(DAY),
		},
		{ transient: { actor: staff.actor } },
	);
	// A finished exam with everything graded: ready to release.
	const ready = await exam(course.id, [essay], {
		status: "COMPLETED",
		scheduledAt: at(-3 * DAY),
		duration: { minutes: 30 },
	});
	await ready.grade(
		await ready.answer(await ready.attempt(s(0)), essay.slug),
		"1",
	);
	await ready.attempt(s(1), { createdBy: teacher });
	await ready.grade(
		await ready.answer(
			await ready.attempt(s(2), { createdBy: teacher }),
			essay.slug,
		),
		"1/2",
	);
	// Released already, one answer still pending.
	const released = await exam(course.id, [essay], {
		status: "COMPLETED",
		scheduledAt: at(-4 * DAY),
		duration: { minutes: 30 },
	});
	await prisma.exam.update({
		where: { id: released.exam.id },
		data: { gradesReleasedAt: at(-DAY) },
	});
	await released.answer(await released.attempt(s(0)), essay.slug);
	// A practice exam and a draft: their pending answers never reach the home.
	const practice = await exam(course.id, [essay], {
		type: "PRACTICE",
		status: "ONGOING",
	});
	await practice.answer(await practice.attempt(s(0)), essay.slug);
	await practice.answer(
		await practice.attempt(s(1), { slotKey: Math.floor(NOW.getTime() / 1000) }),
		essay.slug,
	);
	const draft = await exam(course.id, [essay], {
		status: "DRAFT",
		scheduledAt: at(-DAY),
		duration: { minutes: 30 },
	});
	const drafted = await draft.answer(await draft.attempt(s(0)), essay.slug);
	await draft.contest(drafted, "OPEN", at(-2 * HOUR));
	// An exam ahead, with nothing to do yet.
	await exam(course.id, [essay], {
		status: "SCHEDULED",
		scheduledAt: at(3 * DAY),
		duration: { minutes: 30 },
	});

	// A second course of the same instructor, same discipline code shown by edition.
	const second = await db.course.create(
		{
			discipline: course.discipline.slug,
			edition: await secondEdition(),
			instructor: teacher,
			startDate: isoDate.parse("2026-01-01"),
			endDate: isoDate.parse("2030-12-31"),
		},
		FULL_ACCESS,
	);
	const pupil = await enroll(second.id);
	const q2 = await question(second.id, "essay");
	const final = await exam(second.id, [q2], {
		status: "COMPLETED",
		scheduledAt: at(-DAY),
		duration: { minutes: 60 },
	});
	const late = await final.attempt(pupil.username);
	await final.contest(await final.answer(late, q2.slug), "OPEN", at(-4 * HOUR));

	return { course, second, instructor, staff };
}

/// An edition besides the one `makeCourse` uses, so the second course has its own key.
async function secondEdition(): Promise<string> {
	const slug = "2098-1";
	if (await db.edition.findOne({ slug }, FULL_ACCESS)) return slug;
	await db.edition.create(
		{
			slug,
			name: slug,
			startDate: isoDate.parse("2026-01-01"),
			endDate: isoDate.parse("2030-12-31"),
		},
		FULL_ACCESS,
	);
	return slug;
}

test("the home built from the statistics equals the home built from every attempt and grade", async () => {
	const world = await makeWorld();
	const actor = world.instructor as UserActor;

	const legacy = await legacyLoadInstructorHome(actor, NOW);
	const home = await loadInstructorHome(actor, NOW);

	expect(home).toEqual(legacy);
	// The scenario reaches every list it means to compare.
	expect(home.inProgress.length).toBeGreaterThan(0);
	expect(home.toGrade.length).toBeGreaterThan(1);
	expect(home.toRelease.length).toBeGreaterThan(0);
	expect(home.problems).toEqual([expect.objectContaining({ questions: 1 })]);
	expect(home.regrades.length).toBe(3);

	for (const later of [at(2 * HOUR), at(2 * DAY)]) {
		expect(await loadInstructorHome(actor, later)).toEqual(
			await legacyLoadInstructorHome(actor, later),
		);
	}

	const course = await db.course.findOne({ id: world.course.id }, FULL_ACCESS);
	if (!course) throw new Error("no course");
	expect(await loadInstructorHome(actor, NOW, course)).toEqual(
		await legacyLoadInstructorHome(actor, NOW, course),
	);
});

test("each attempt's pending count and emptiness equal the exam result's and isEmptyAttempt's", async () => {
	const world = await makeWorld();
	const [counted] = await db.course.instructorStatistics(
		{ courses: [world.course.id] },
		world.staff,
	);
	if (!counted) throw new Error("no statistics");

	const expected = await legacyAttempts(world.course.id, world.staff);
	const got = new Map(
		counted.exams.flatMap(({ attempts }) =>
			attempts.map(
				({ attempt, pending, empty }) => [attempt, { pending, empty }] as const,
			),
		),
	);
	// Every attempt of a visible graded exam, and none of a practice or draft exam.
	expect(Object.fromEntries(got)).toEqual(Object.fromEntries(expected));
	const counts = [...got.values()];
	expect(counts.filter(({ pending }) => pending > 0).length).toBeGreaterThan(4);
	expect(counts.filter(({ empty }) => empty).length).toBe(3);
});

test("the statistics equal the old home for every instructor of the seed", async () => {
	// Specs that ran before in this worker may have emptied the seed or left
	// instructors of their own, so the seed is put back and only its
	// instructors are compared.
	await restoreSeededDatabase();
	const instructors = await prisma.user.findMany({
		where: { username: { in: SEEDED_INSTRUCTORS }, courses: { some: {} } },
		select: { username: true, name: true, role: true },
	});
	expect(instructors.length).toBeGreaterThan(0);
	for (const instructor of instructors) {
		const actor = instructor as UserActor;
		for (const now of [NOW, at(-30 * DAY), at(30 * DAY)]) {
			expect(
				await loadInstructorHome(actor, now),
				`${instructor.username} at ${now.toISOString()}`,
			).toEqual(await legacyLoadInstructorHome(actor, now));
		}
	}
});

test("only the course's instructor reads its statistics", async () => {
	const world = await makeWorld();
	const student = await enroll(world.course.id);
	const admin = { username: "admin", name: "Admin", role: "ADMIN" as const };
	const other = await makeCourse();

	for (const actor of [
		student as UserActor,
		admin,
		other.instructor as UserActor,
	]) {
		await expect(
			db.course.instructorStatistics({ courses: [world.course.id] }, { actor }),
		).rejects.toBeInstanceOf(NotAllowed);
	}
	// Left out, the courses are the ones the actor teaches: none for the student.
	expect(
		await db.course.instructorStatistics({}, { actor: student as UserActor }),
	).toEqual([]);
	const own = await db.course.instructorStatistics({}, world.staff);
	expect(own.map(({ course }) => course.edition).sort()).toEqual(
		[world.course.edition.slug, world.second.edition.slug].sort(),
	);
});

test("the statistics read no answer payload, no grading text and one document per question", async () => {
	const world = await makeWorld();
	const spy = spyClient();
	try {
		const service = makeCourseService(spy.client);
		spy.statements.length = 0;
		await service.instructorStatistics({}, world.staff);
		const sql = spy.statements.join("\n");

		expect(sql).not.toMatch(column("Submission", "payload|runnerReport"));
		expect(sql).not.toMatch(column("Feedback", "feedback|notes|blanks"));
		expect(sql).not.toMatch(column("RegradeRequest", "message|reply"));
		expect(sql).not.toMatch(column("ExamAdjustment", "notes|reason"));
		expect(sql).not.toMatch(/\bSELECT\s+(\w+\.)?\*/i);
		expect(sql).not.toMatch(/\bpayload\b/);
		// The question documents: one query per course, for the bank's problems.
		const documents = spy.statements.filter((s) =>
			column("QuestionData", "privatePayload").test(s),
		);
		expect(documents).toHaveLength(2);
		expect(sql).not.toMatch(column("QuestionData", "publicPayload"));

		// The spy does see a payload when one is read.
		spy.statements.length = 0;
		await spy.client.submission.findFirst({ select: { payload: true } });
		expect(spy.statements.join("\n")).toMatch(column("Submission", "payload"));
	} finally {
		await spy.client.$disconnect();
	}
});

// Private utilities -----------------------------------------------------------

/// The pending count and emptiness of every attempt of the course's visible graded exams, as the old loader's `examResult` and `isEmptyAttempt` gave them.
async function legacyAttempts(
	courseId: schema.CourseId,
	opts: { actor: UserActor },
): Promise<Map<string, { pending: number; empty: boolean }>> {
	const { examResult, adjustmentsByResponse } = await import(
		"@/services/exam-result"
	);
	const { hiddenFromStudents, isEmptyAttempt } = await import(
		"@/services/exam-state"
	);
	const [exams, attempts, feedback, adjustments] = await Promise.all([
		db.exam.findMany({ course: courseId }, opts),
		db.response.findMany({ course: courseId, practice: false }, opts),
		db.feedback.findMany({ course: courseId }, opts),
		db.examAdjustment.findMany({ course: courseId }, opts),
	]);
	const adjustmentsOf = adjustmentsByResponse(adjustments);
	const found = new Map<string, { pending: number; empty: boolean }>();
	for (const exam of exams) {
		if (exam.type === "PRACTICE" || hiddenFromStudents(exam.status)) continue;
		for (const attempt of attempts.filter((a) => a.exam === exam.slug)) {
			found.set(attempt.publicId, {
				pending: examResult(
					exam.questions,
					attempt.submissions,
					feedback,
					adjustmentsOf.get(attempt.publicId) ?? [],
				).pending,
				empty: isEmptyAttempt(attempt),
			});
		}
	}
	return found;
}

/// Matches a reference to one of the `columns` (alternatives joined by `|`) of `table` in the SQL Prisma writes.
function column(table: string, columns: string): RegExp {
	return new RegExp(`[\`"]${table}[\`"]\\.[\`"](${columns})[\`"]`);
}

/// A client of the test database that keeps the SQL of every statement it runs.
function spyClient() {
	const statements: string[] = [];
	const factory = new PrismaBetterSqlite3({
		url: process.env.DATABASE_URL ?? "file:./dev.db",
	});
	const connect = factory.connect.bind(factory);
	factory.connect = async () => {
		const adapter = await connect();
		const target = adapter as unknown as Record<
			string,
			(query: { sql: string }) => unknown
		>;
		for (const name of ["performIO", "executeIO"]) {
			const original = target[name];
			if (typeof original !== "function") {
				throw new Error(`the adapter has no ${name}`);
			}
			target[name] = function (this: unknown, query: { sql: string }) {
				statements.push(query.sql);
				return original.call(this, query);
			};
		}
		return adapter;
	};
	return { client: new PrismaClient({ adapter: factory }), statements };
}
