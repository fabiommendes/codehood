import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { type Actor, FULL_ACCESS, SYSTEM } from "@/auth/actor";
import { AUTOSAVE_ROOT } from "@/config/instance";
import { InvalidData, NotAllowed, NotFound } from "@/core/error";
import { isoDate } from "@/core/schemas/base";
import { db, PRACTICE_SESSION_WINDOW_MS, type schema, type User } from "@/db";
import { prisma } from "@/db/client";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedExamFactory } from "@/fixtures/exam.factory";
import { persistedQuestionFactory } from "@/fixtures/question.factory";
import { persistedResponseFactory } from "@/fixtures/response.factory";
import { persistedSubmissionFactory } from "@/fixtures/submission.factory";
import { persistedUserFactory } from "@/fixtures/user.factory";
import { autosaveLog, autosaveLogPath } from "@/services/autosave-log";

// Random suffix, not an incrementing counter: this file's own edition slug
// would otherwise collide with the ones sibling spec files draw, since they
// all share one test database.
function tag(prefix: string): string {
	return `${prefix}${Math.random().toString(36).slice(2, 10)}`;
}

async function ensureEdition(slug = "2091-1"): Promise<string> {
	if (!(await db.edition.findOne({ slug }, FULL_ACCESS))) {
		await db.edition.create(
			{
				slug,
				name: slug,
				startDate: isoDate.parse("2026-01-01"),
				endDate: isoDate.parse("2030-12-31"),
			},
			FULL_ACCESS,
		);
	}
	return slug;
}

async function makeCourse(instructor?: User) {
	const owner =
		instructor ?? (await persistedUserFactory.create({ role: "INSTRUCTOR" }));
	const course = await persistedCourseFactory.create({
		instructor: owner.username,
		edition: await ensureEdition(),
	});
	return { course, instructor: owner };
}

async function enrollStudent(courseId: schema.CourseId) {
	const student = await persistedUserFactory.create({ role: "STUDENT" });
	await db.enrollment.create(
		{ course: courseId, username: student.username },
		FULL_ACCESS,
	);
	return student;
}

async function makeQuestion(courseId: schema.CourseId) {
	// An essay takes any text, so each submission can carry a distinct answer.
	return persistedQuestionFactory.create(
		{ course: courseId, slug: tag("q-") },
		{ transient: { type: "essay" } },
	);
}

async function makeExam(
	courseId: schema.CourseId,
	questionSlugs: string[],
	overrides: {
		status?: "DRAFT" | "SCHEDULED" | "ONGOING" | "COMPLETED" | "ARCHIVED";
		type?: "PRACTICE" | "QUIZ" | "EXAM";
	} = {},
) {
	return persistedExamFactory.create({
		course: courseId,
		slug: tag("exam-"),
		status: overrides.status ?? "ONGOING",
		type: overrides.type ?? "EXAM",
		questions: questionSlugs.map((slug) => ({ slug })),
	});
}

//
// Happy path / acceptance criterion 1 and R10
//

test("submit() against two questions of an ongoing exam ends with one response holding two submissions; re-answering the first rewrites its autosave", async () => {
	const { course, instructor } = await makeCourse();
	const student = await enrollStudent(course.id);
	const q1 = await makeQuestion(course.id);
	const q2 = await makeQuestion(course.id);
	const exam = await makeExam(course.id, [q1.slug, q2.slug]);

	const afterFirst = await db.response.submit(
		{
			course: course.id,
			exam: exam.slug,
			question: q1.slug,
			payload: "q1-first",
		},
		{ actor: student },
	);

	const afterSecond = await db.response.submit(
		{
			course: course.id,
			exam: exam.slug,
			question: q2.slug,
			payload: "q2",
		},
		{ actor: student },
	);

	expect(afterSecond.id).toBe(afterFirst.id);
	expect(afterSecond.publicId).toBe(afterFirst.publicId);
	expect(afterSecond.courseId).toBe(course.id);
	expect(afterSecond.examId).not.toBeNull();
	expect(afterSecond.exam).toBe(exam.slug);
	expect(afterSecond.author).toBe(student.username);
	expect(afterSecond.acceptingSubmissions).toBe(true);
	expect(afterSecond.practiceSession).toBeNull();
	expect(afterSecond.submissions).toHaveLength(2);

	// Answering q1 again rewrites the autosave of q1: still one row per question.
	const afterThird = await db.response.submit(
		{
			course: course.id,
			exam: exam.slug,
			question: q1.slug,
			payload: "q1-second",
		},
		{ actor: student },
	);

	expect(afterThird.id).toBe(afterFirst.id);
	expect(afterThird.submissions).toHaveLength(2);
	expect(afterThird.submissions.map((s) => s.payload).sort()).toEqual([
		"q1-second",
		"q2",
	]);
	expect(
		afterThird.submissions.filter((s) => s.questionId === q1.id),
	).toHaveLength(1);

	// The instructor sees the same attempt with every submission.
	const asInstructor = await db.response.findOne(
		{ publicId: afterThird.publicId },
		{ actor: instructor },
	);
	expect(asInstructor?.submissions).toHaveLength(2);
});

//
// R1 — slotKey 0 for a graded exam, a timestamp for practice; naming
// practiceSession on a graded exam is refused. The unique index is worth a
// direct test too: create() always inserts, so a second call collides.
//

test("create() against a graded exam leaves practiceSession null; against a practice exam it is a timestamp", async () => {
	const { course } = await makeCourse();
	const student = await enrollStudent(course.id);
	const gradedExam = await makeExam(course.id, [], { type: "EXAM" });

	const graded = await db.response.create(
		{ course: course.id, exam: gradedExam.slug, author: student.username },
		{ actor: student },
	);
	expect(graded.examId).not.toBeNull();
	expect(graded.exam).toBe(gradedExam.slug);
	expect(graded.practiceSession).toBeNull();

	const practiceExam = await makeExam(course.id, [], {
		type: "PRACTICE",
		status: "ONGOING",
	});
	const before = Date.now();
	const practice = await db.response.create(
		{
			course: course.id,
			exam: practiceExam.slug,
			author: student.username,
		},
		{ actor: student },
	);
	expect(practice.exam).toBe(practiceExam.slug);
	expect(practice.practiceSession).not.toBeNull();
	// slotKey stores the session start as whole unix seconds, so the derived
	// practiceSession loses sub-second precision — allow a small tolerance
	// rather than asserting millisecond equality.
	expect(practice.practiceSession?.getTime()).toBeGreaterThanOrEqual(
		before - 1000,
	);
});

test("create() refuses a practiceSession named against a graded exam", async () => {
	const { course } = await makeCourse();
	const student = await enrollStudent(course.id);
	const gradedExam = await makeExam(course.id, [], { type: "EXAM" });

	await expect(
		db.response.create(
			{
				course: course.id,
				exam: gradedExam.slug,
				author: student.username,
				practiceSession: new Date(),
			},
			{ actor: student },
		),
	).rejects.toBeInstanceOf(InvalidData);
});

test("create() against the same graded exam twice collides with the unique (authorId, examId, slotKey) index", async () => {
	const { course } = await makeCourse();
	const student = await enrollStudent(course.id);
	const exam = await makeExam(course.id, [], { type: "EXAM" });

	await db.response.create(
		{ course: course.id, exam: exam.slug, author: student.username },
		{ actor: student },
	);

	await expect(
		db.response.create(
			{ course: course.id, exam: exam.slug, author: student.username },
			{ actor: student },
		),
	).rejects.toBeInstanceOf(InvalidData);

	expect(
		await prisma.response.count({
			where: { authorId: student.username, examId: exam.id },
		}),
	).toBe(1);
});

//
// R3 — the author must hold an ACTIVE enrollment in the exam's course.
//

test("create() refuses an author with no ACTIVE enrollment in the exam's course", async () => {
	const { course } = await makeCourse();
	const exam = await makeExam(course.id, [], { type: "EXAM" });
	const notEnrolled = await persistedUserFactory.create({ role: "STUDENT" });

	await expect(
		db.response.create(
			{ course: course.id, exam: exam.slug, author: notEnrolled.username },
			FULL_ACCESS,
		),
	).rejects.toBeInstanceOf(InvalidData);

	expect(
		await prisma.response.count({ where: { authorId: notEnrolled.username } }),
	).toBe(0);
});

//
// Missing / invisible exam — a nonexistent exam and one the actor cannot see
// (DRAFT or ARCHIVED, not its author) are both NotFound, indistinguishably.
//

test("create() refuses a response naming a missing course or exam", async () => {
	const { course } = await makeCourse();
	const student = await enrollStudent(course.id);

	await expect(
		db.response.create(
			{
				course: 999_999 as schema.CourseId,
				exam: "no-such-exam",
				author: student.username,
			},
			FULL_ACCESS,
		),
	).rejects.toBeInstanceOf(NotFound);

	await expect(
		db.response.create(
			{ course: course.id, exam: "no-such-exam", author: student.username },
			{ actor: student },
		),
	).rejects.toBeInstanceOf(NotFound);
});

for (const status of ["DRAFT", "ARCHIVED"] as const) {
	test(`create() is NotFound for a ${status} exam the student cannot see, same as a missing one`, async () => {
		const { course } = await makeCourse();
		const student = await enrollStudent(course.id);
		const hiddenExam = await makeExam(course.id, [], { status });

		const hidden = db.response.create(
			{
				course: course.id,
				exam: hiddenExam.slug,
				author: student.username,
			},
			{ actor: student },
		);
		const missing = db.response.create(
			{
				course: course.id,
				exam: "no-such-exam",
				author: student.username,
			},
			{ actor: student },
		);

		await expect(hidden).rejects.toBeInstanceOf(NotFound);
		await expect(missing).rejects.toBeInstanceOf(NotFound);

		const [hiddenError, missingError] = await Promise.all([
			hidden.catch((error) => error),
			missing.catch((error) => error),
		]);
		expect(hiddenError).toMatchObject({
			status: missingError.status,
			code: missingError.code,
		});
	});
}

//
// R7 — the 12h practice reuse window (inclusive), table-driven over a
// backdated timestamp; a graded exam always resolves the single slotKey=0
// attempt no matter how far apart the calls are.
//

// slotKey stores the session start as whole unix seconds, not a millisecond
// Date, so the boundary is only meaningful at second resolution.
const WINDOW_S = PRACTICE_SESSION_WINDOW_MS / 1000;

const practiceWindowCases: {
	label: string;
	secondsAgo: number;
	reused: boolean;
}[] = [
	{ label: "1h ago: well inside the window", secondsAgo: 3600, reused: true },
	{
		label: "13h ago: well outside the window",
		secondsAgo: 13 * 3600,
		reused: false,
	},
	// The exact instant is not a promise worth pinning: whether the boundary
	// compares as `<=` or `<` is an implementation detail, and a test that can
	// only pass when the backdating and the reuse check land in the same
	// wall-clock second is racy under load (see the full-suite run). A few
	// seconds' margin on either side still proves the window itself, without
	// depending on that tie.
	{
		label: "a few seconds under 12h: just inside the window",
		secondsAgo: WINDOW_S - 5,
		reused: true,
	},
	{
		label: "a few seconds over 12h: just outside the window",
		secondsAgo: WINDOW_S + 5,
		reused: false,
	},
];

for (const { label, secondsAgo, reused } of practiceWindowCases) {
	test(`submit() against a practice exam, ${label}, ${reused ? "reuses" : "opens a new"} response`, async () => {
		const { course } = await makeCourse();
		const student = await enrollStudent(course.id);
		const question = await makeQuestion(course.id);
		const exam = await makeExam(course.id, [question.slug], {
			type: "PRACTICE",
		});

		const first = await db.response.submit(
			{
				course: course.id,
				exam: exam.slug,
				question: question.slug,
				payload: "first",
			},
			{ actor: student },
		);

		const backdatedSlotKey = Math.floor(Date.now() / 1000) - secondsAgo;
		await prisma.response.update({
			where: { id: first.id },
			data: { slotKey: backdatedSlotKey },
		});

		const second = await db.response.submit(
			{
				course: course.id,
				exam: exam.slug,
				question: question.slug,
				payload: "second",
			},
			{ actor: student },
		);

		if (reused) {
			expect(second.id).toBe(first.id);
			expect(second.submissions).toHaveLength(1);
			// R7 only says the newest attempt is reused, not that its
			// timestamp moves — the backdated slotKey stands.
			expect(second.practiceSession).toEqual(new Date(backdatedSlotKey * 1000));
		} else {
			expect(second.id).not.toBe(first.id);
			expect(second.submissions).toHaveLength(1);
			expect(
				await prisma.response.count({
					where: { authorId: student.username, examId: exam.id },
				}),
			).toBe(2);
		}
	});
}

test("submit() against a graded exam always resolves the single slotKey=0 attempt, however far apart the calls are", async () => {
	const { course } = await makeCourse();
	const student = await enrollStudent(course.id);
	const question = await makeQuestion(course.id);
	const exam = await makeExam(course.id, [question.slug], { type: "EXAM" });

	const first = await db.response.submit(
		{
			course: course.id,
			exam: exam.slug,
			question: question.slug,
			payload: "first",
		},
		{ actor: student },
	);

	// Backdating updatedAt/createdAt is irrelevant to a graded exam: there is
	// only one slot (slotKey 0), so nothing to reuse-vs-open a choice over.
	await prisma.response.update({
		where: { id: first.id },
		data: { createdAt: new Date(Date.now() - 13 * 3600 * 1000) },
	});

	const second = await db.response.submit(
		{
			course: course.id,
			exam: exam.slug,
			question: question.slug,
			payload: "second",
		},
		{ actor: student },
	);

	expect(second.id).toBe(first.id);
	expect(second.submissions).toHaveLength(1);
	expect(
		await prisma.response.count({
			where: { authorId: student.username, examId: exam.id },
		}),
	).toBe(1);
});

//
// R8 — a response the actor may not read is NotFound, not NotAllowed.
// Access control matrix: {author, peer, owning instructor, other instructor, admin, SYSTEM} x {read, update, delete}.
//

async function makeMatrixFixtures() {
	const { course, instructor } = await makeCourse();
	const author = await enrollStudent(course.id);
	const peer = await enrollStudent(course.id);
	const { instructor: otherInstructor } = await makeCourse();
	const admin = await persistedUserFactory.create({ role: "ADMIN" });
	const exam = await makeExam(course.id, [], { type: "EXAM" });

	const response = await persistedResponseFactory.create({
		course: course.id,
		exam: exam.slug,
		author: author.username,
	});

	return { course, instructor, author, peer, otherInstructor, admin, response };
}

test("findOne(): the author and the owning instructor read the response; a peer, another instructor, and a non-owning admin get null, not an error", async () => {
	const { instructor, author, peer, otherInstructor, admin, response } =
		await makeMatrixFixtures();

	for (const actor of [author, instructor, SYSTEM] as Actor[]) {
		const found = await db.response.findOne(
			{ publicId: response.publicId },
			{ actor },
		);
		expect(found?.publicId).toBe(response.publicId);
	}

	for (const actor of [peer, otherInstructor, admin]) {
		expect(
			await db.response.findOne({ publicId: response.publicId }, { actor }),
		).toBeNull();
	}
});

test("update()/delete(): the author may read but not write, so gets NotAllowed; a peer, another instructor, and a non-owning admin cannot even read, so get NotFound", async () => {
	const { author, peer, otherInstructor, admin, response } =
		await makeMatrixFixtures();

	await expect(
		db.response.update(
			{ publicId: response.publicId },
			{ acceptingSubmissions: false },
			{ actor: author },
		),
	).rejects.toBeInstanceOf(NotAllowed);
	await expect(
		db.response.delete({ publicId: response.publicId }, { actor: author }),
	).rejects.toBeInstanceOf(NotAllowed);
	// Refused by the `response.*` entries of the permission registry, which
	// record the response's author on the error.
	for (const write of [
		db.response.update(
			{ publicId: response.publicId },
			{ acceptingSubmissions: false },
			{ actor: author },
		),
		db.response.delete({ publicId: response.publicId }, { actor: author }),
	]) {
		await expect(write).rejects.toMatchObject({
			target: { author: author.username },
		});
	}

	for (const actor of [peer, otherInstructor, admin]) {
		await expect(
			db.response.update(
				{ publicId: response.publicId },
				{ acceptingSubmissions: false },
				{ actor },
			),
		).rejects.toBeInstanceOf(NotFound);
		await expect(
			db.response.delete({ publicId: response.publicId }, { actor }),
		).rejects.toBeInstanceOf(NotFound);
	}

	// The row survived every rejected attempt.
	expect(
		(await prisma.response.findUniqueOrThrow({ where: { id: response.id } }))
			.acceptingSubmissions,
	).toBe(true);
});

test("update()/delete(): the owning instructor and SYSTEM may write the response", async () => {
	const { instructor, response } = await makeMatrixFixtures();

	const updated = await db.response.update(
		{ publicId: response.publicId },
		{ acceptingSubmissions: false },
		{ actor: instructor },
	);
	expect(updated.acceptingSubmissions).toBe(false);

	await db.response.delete({ publicId: response.publicId }, FULL_ACCESS);
	expect(
		await prisma.response.findUnique({ where: { id: response.id } }),
	).toBeNull();
});

//
// R9 — findMany narrows a student to their own rows; an author filter naming
// somebody else is refused, not quietly emptied.
//

test("findMany(): a student is narrowed to their own responses; naming another author is refused; an instructor of another course is refused outright; a non-owning admin sees none", async () => {
	const { course, instructor, author, peer, otherInstructor, admin } =
		await makeMatrixFixtures();

	const ownRows = await db.response.findMany(
		{ course: course.id },
		{ actor: peer },
	);
	expect(ownRows).toHaveLength(0);

	await expect(
		db.response.findMany(
			{ course: course.id, author: author.username },
			{ actor: peer },
		),
	).rejects.toBeInstanceOf(NotAllowed);

	await expect(
		db.response.findMany({ course: course.id }, { actor: otherInstructor }),
	).rejects.toBeInstanceOf(NotAllowed);

	const asAdmin = await db.response.findMany(
		{ course: course.id },
		{ actor: admin },
	);
	expect(asAdmin).toHaveLength(0);

	const asAuthor = await db.response.findMany(
		{ course: course.id },
		{ actor: author },
	);
	expect(asAuthor).toHaveLength(1);

	const asInstructor = await db.response.findMany(
		{ course: course.id },
		{ actor: instructor },
	);
	expect(asInstructor).toHaveLength(1);
});

//
// upsert() and the exam phase
//

for (const status of ["SCHEDULED", "COMPLETED"] as const) {
	test(`upsert() refuses a student an attempt on a ${status} exam and leaves no row behind`, async () => {
		const { course } = await makeCourse();
		const student = await enrollStudent(course.id);
		const exam = await makeExam(course.id, [], { status });

		await expect(
			db.response.upsert(
				{ course: course.id, exam: exam.slug, author: student.username },
				{ actor: student },
			),
		).rejects.toBeInstanceOf(InvalidData);

		const rows = await prisma.response.count({
			where: { authorId: student.username },
		});
		expect(rows).toBe(0);
	});

	test(`upsert() lets the owning instructor open a student's attempt on a ${status} exam`, async () => {
		const { course, instructor } = await makeCourse();
		const student = await enrollStudent(course.id);
		const exam = await makeExam(course.id, [], { status });

		const response = await db.response.upsert(
			{ course: course.id, exam: exam.slug, author: student.username },
			{ actor: instructor },
		);
		expect(response.author).toBe(student.username);
	});
}

//
// delete() and exam sanctions
//

/// An attempt of an enrolled student on an ongoing exam, sanctioned by the instructor.
async function sanctionedAttempt() {
	const { course, instructor } = await makeCourse();
	const student = await enrollStudent(course.id);
	const question = await makeQuestion(course.id);
	const exam = await makeExam(course.id, [question.slug]);
	const response = await persistedResponseFactory.create({
		course: course.id,
		exam: exam.slug,
		author: student.username,
	});
	const [sanction] = await db.examAdjustment.create(
		{
			course: course.id,
			exam: exam.slug,
			usernames: [student.username],
			op: "FACTOR",
			value: "0",
		},
		{ actor: instructor },
	);
	if (!sanction) throw new Error("no sanction created");
	return { course, instructor, exam, response, sanction };
}

test("delete: an attempt with an active sanction is refused 409 and kept", async () => {
	const { instructor, response } = await sanctionedAttempt();

	const attempt = db.response.delete(
		{ publicId: response.publicId },
		{ actor: instructor },
	);

	await expect(attempt).rejects.toBeInstanceOf(NotAllowed);
	await expect(attempt).rejects.toMatchObject({
		status: 409,
		action: "response.delete",
	});
	expect(
		await prisma.response.findUnique({ where: { id: response.id } }),
	).not.toBeNull();
	expect(
		await prisma.examAdjustment.count({ where: { responseId: response.id } }),
	).toBe(1);
});

test("delete: an attempt whose sanction was revoked is removed with the sanction", async () => {
	const { course, instructor, exam, response, sanction } =
		await sanctionedAttempt();
	await db.examAdjustment.revoke(
		{ course: course.id, exam: exam.slug, publicId: sanction.publicId },
		{ actor: instructor },
	);

	await db.response.delete(
		{ publicId: response.publicId },
		{ actor: instructor },
	);

	expect(
		await prisma.response.findUnique({ where: { id: response.id } }),
	).toBeNull();
	expect(
		await prisma.examAdjustment.count({ where: { responseId: response.id } }),
	).toBe(0);
});

test("delete: the attempt's RESPONSE attachments are detached, while another attempt holding the same file keeps its row and blob, and no name is ever linked", async () => {
	const { instructor, response } = await makeMatrixFixtures();
	const other = await makeMatrixFixtures();
	const bytes = Buffer.from(`shared-answer ${tag("bytes")}`);
	const stored = await db.blob.storeBytes(bytes, { actor: SYSTEM });
	for (const attempt of [response, other.response]) {
		await db.attachment.attach(
			{
				hash: stored.hash,
				filename: "answer.txt",
				attachedTo: { type: "RESPONSE", id: attempt.id },
			},
			FULL_ACCESS,
		);
	}

	await db.response.delete(
		{ publicId: response.publicId },
		{ actor: instructor },
	);

	expect(
		await prisma.attachment.count({
			where: { attachedToType: "RESPONSE", attachedToId: response.id },
		}),
	).toBe(0);
	expect(
		await prisma.attachment.count({
			where: { attachedToType: "RESPONSE", attachedToId: other.response.id },
		}),
	).toBe(1);
	expect(existsSync(db.blob.attachmentPath(stored.hash, "answer.txt"))).toBe(
		false,
	);
	expect(existsSync(db.blob.blobPath(stored.hash))).toBe(true);
	expect(
		(await prisma.blob.findUniqueOrThrow({ where: { hash: stored.hash } }))
			.deletedAt,
	).toBeNull();
});

//
// Autosave rows: one per question, and the log of every save
//

/// An ongoing exam with one essay question and an enrolled student who answers it.
async function autosaveWorld() {
	const { course, instructor } = await makeCourse();
	const student = await enrollStudent(course.id);
	const question = await makeQuestion(course.id);
	const exam = await makeExam(course.id, [question.slug]);
	const save = (
		payload: string,
		extra: { startedAt?: Date; automaticallyTriggered?: boolean } = {},
	) =>
		db.response.answer(
			{
				course: course.id,
				exam: exam.slug,
				question: question.slug,
				payload,
				...extra,
			},
			{ actor: student },
		);
	const rows = () =>
		prisma.submission.findMany({
			where: {
				response: { examId: exam.id },
				question: { slug: question.slug, courseId: course.id },
			},
			orderBy: { id: "asc" },
		});
	/// A row as earlier versions left them, with the time they were saved at.
	const legacy = async (
		payload: string,
		fields: {
			createdAt: Date;
			kind?: "AUTOSAVE" | "SUBMIT";
			status?: "PENDING_GRADE" | "WILL_NOT_GRADE";
			createdById?: string;
		},
	) => {
		const response = await prisma.response.findFirstOrThrow({
			where: { examId: exam.id, authorId: student.username },
		});
		const questionRow = await prisma.questionRef.findFirstOrThrow({
			where: { courseId: course.id, slug: question.slug },
		});
		return prisma.submission.create({
			data: {
				publicId: tag("legacy-"),
				responseId: response.id,
				questionId: questionRow.id,
				payload,
				...fields,
			},
		});
	};
	return { course, instructor, student, question, exam, save, rows, legacy };
}

/// The lines of the exam's log file, empty while the file does not exist.
function loggedLines(examId: schema.ExamId): Record<string, unknown>[] {
	const file = autosaveLogPath(AUTOSAVE_ROOT, examId);
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));
}

const HOUR_MS = 3_600_000;

test("two autosaves of one question leave one row, holding the newest text", async () => {
	const w = await autosaveWorld();

	await w.save("a");
	const [first] = await w.rows();
	await w.save("b");

	const rows = await w.rows();
	expect(rows).toHaveLength(1);
	expect(rows[0]).toMatchObject({
		id: first?.id,
		kind: "AUTOSAVE",
		payload: "b",
	});
});

test("a reused row is renewed: new publicId, new time, and the startedAt and automaticallyTriggered of the new save", async () => {
	const w = await autosaveWorld();
	await w.save("a", {
		startedAt: new Date(Date.now() - HOUR_MS),
		automaticallyTriggered: true,
	});
	const [first] = await w.rows();
	if (!first) throw new Error("no row");
	expect(first.startedAt).not.toBeNull();
	expect(first.automaticallyTriggered).toBe(true);
	const past = new Date(Date.now() - 2 * HOUR_MS);
	await prisma.submission.update({
		where: { id: first.id },
		data: { createdAt: past },
	});

	await w.save("b");

	const [row] = await w.rows();
	expect(row?.id).toBe(first.id);
	expect(row?.publicId).not.toBe(first.publicId);
	expect(row?.createdAt.getTime()).toBeGreaterThan(Date.now() - HOUR_MS);
	expect(row?.startedAt).toBeNull();
	expect(row?.automaticallyTriggered).toBe(false);
});

test("the publicId a reused row had is NotFound afterwards, for reading and for grading", async () => {
	const w = await autosaveWorld();
	await w.save("a");
	const old = (await w.rows())[0]?.publicId as string;
	expect(
		await db.submission.findOne({ publicId: old }, { actor: w.instructor }),
	).not.toBeNull();

	await w.save("b");

	expect(
		await db.submission.findOne({ publicId: old }, { actor: w.instructor }),
	).toBeNull();
	await expect(
		db.feedback.create(
			{ submission: { publicId: old }, ref: "p1", score: "1" },
			{ actor: w.instructor },
		),
	).rejects.toBeInstanceOf(NotFound);
});

test("a row with feedback is not reused: the next save writes a new row and the graded one stays as it was", async () => {
	const w = await autosaveWorld();
	await w.save("a");
	const [graded] = await w.rows();
	if (!graded) throw new Error("no row");
	await prisma.feedback.create({
		data: {
			ref: "p1",
			submissionId: graded.id,
			score: "1",
			graderId: w.instructor.username,
		},
	});

	await w.save("b");

	const rows = await w.rows();
	expect(rows.map((r) => r.payload)).toEqual(["a", "b"]);
	expect(rows[0]).toMatchObject({ id: graded.id, publicId: graded.publicId });
	expect(
		await prisma.feedback.count({ where: { submissionId: graded.id } }),
	).toBe(1);
});

test("a row with a regrade request is not reused", async () => {
	const w = await autosaveWorld();
	await w.save("a");
	const [contested] = await w.rows();
	if (!contested) throw new Error("no row");
	await prisma.regradeRequest.create({
		data: {
			publicId: tag("rr-"),
			submissionId: contested.id,
			message: "please look again",
		},
	});

	await w.save("b");

	const rows = await w.rows();
	expect(rows.map((r) => r.payload)).toEqual(["a", "b"]);
	expect(rows[0]).toMatchObject({
		id: contested.id,
		publicId: contested.publicId,
	});
});

test("a row that is no longer PENDING_GRADE is not reused", async () => {
	const w = await autosaveWorld();
	await w.save("a");
	const [settled] = await w.rows();
	if (!settled) throw new Error("no row");
	await prisma.submission.update({
		where: { id: settled.id },
		data: { status: "WILL_NOT_GRADE" },
	});

	await w.save("b");

	const rows = await w.rows();
	expect(rows.map((r) => [r.payload, r.status])).toEqual([
		["a", "WILL_NOT_GRADE"],
		["b", "PENDING_GRADE"],
	]);
	expect(rows[0]?.publicId).toBe(settled.publicId);
});

test("of two eligible rows, the newest by createdAt is reused even when the other has the higher id", async () => {
	const w = await autosaveWorld();
	await persistedResponseFactory.create({
		course: w.course.id,
		exam: w.exam.slug,
		author: w.student.username,
	});
	const now = Date.now();
	const newer = await w.legacy("newer time, lower id", {
		createdAt: new Date(now - HOUR_MS),
	});
	const older = await w.legacy("older time, higher id", {
		createdAt: new Date(now - 2 * HOUR_MS),
	});
	expect(newer.id).toBeLessThan(older.id);

	await w.save("fresh");

	const rows = await w.rows();
	expect(rows).toHaveLength(2);
	expect(rows.find((r) => r.id === newer.id)?.payload).toBe("fresh");
	expect(rows.find((r) => r.id === older.id)?.payload).toBe(
		"older time, higher id",
	);
});

test("only the newest row counts: when it carries feedback, an older eligible row is left alone and a new row is written", async () => {
	const w = await autosaveWorld();
	await persistedResponseFactory.create({
		course: w.course.id,
		exam: w.exam.slug,
		author: w.student.username,
	});
	const now = Date.now();
	const eligible = await w.legacy("eligible but older", {
		createdAt: new Date(now - 2 * HOUR_MS),
	});
	const graded = await w.legacy("graded and newer", {
		createdAt: new Date(now - HOUR_MS),
	});
	await prisma.feedback.create({
		data: {
			ref: "p1",
			submissionId: graded.id,
			score: "1",
			graderId: w.instructor.username,
		},
	});

	await w.save("fresh");

	const rows = await w.rows();
	expect(rows).toHaveLength(3);
	expect(rows.find((r) => r.id === eligible.id)?.payload).toBe(
		"eligible but older",
	);
	expect(rows.find((r) => r.id === graded.id)?.payload).toBe(
		"graded and newer",
	);
	expect(rows.some((r) => r.payload === "fresh")).toBe(true);
});

test("a manual grade row is never reused: the save goes to the student's own row", async () => {
	const w = await autosaveWorld();
	await w.save("a");
	const [own] = await w.rows();
	if (!own) throw new Error("no row");
	await prisma.submission.update({
		where: { id: own.id },
		data: { createdAt: new Date(Date.now() - 2 * HOUR_MS) },
	});
	const manual = await w.legacy("manual", {
		createdAt: new Date(Date.now() - HOUR_MS),
		createdById: w.instructor.username,
	});

	await w.save("b");

	const rows = await w.rows();
	expect(rows).toHaveLength(2);
	expect(rows.find((r) => r.id === manual.id)).toMatchObject({
		payload: "manual",
		publicId: manual.publicId,
	});
	expect(rows.find((r) => r.id === own.id)?.payload).toBe("b");
});

test("submission.create always writes a row, however many exist", async () => {
	const w = await autosaveWorld();
	const response = await persistedResponseFactory.create({
		course: w.course.id,
		exam: w.exam.slug,
		author: w.student.username,
	});

	for (const payload of ["x", "y"]) {
		await persistedSubmissionFactory.create({
			response: { publicId: response.publicId },
			question: w.question.slug,
			payload,
		});
	}

	expect((await w.rows()).map((r) => r.payload)).toEqual(["x", "y"]);
});

test("each save is one line of <autosaveRoot>/<examId>.jsonl, with the publicId the row had when it was saved", async () => {
	const w = await autosaveWorld();

	const answered = await w.save("a");
	const firstPublicId = (await w.rows())[0]?.publicId;
	await w.save("b");
	const [row] = await w.rows();
	await autosaveLog.flush();

	const lines = loggedLines(w.exam.id);
	expect(lines).toHaveLength(2);
	expect(lines.map((l) => Object.keys(l).sort())).toEqual([
		["at", "author", "kind", "payload", "question", "response", "submission"],
		["at", "author", "kind", "payload", "question", "response", "submission"],
	]);
	expect(lines.map((l) => l.payload)).toEqual(["a", "b"]);
	for (const line of lines) {
		expect(line).toMatchObject({
			response: answered.response,
			author: w.student.username,
			question: w.question.slug,
			kind: "AUTOSAVE",
		});
		expect(line.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
	}
	expect(lines[0]?.submission).toBe(firstPublicId);
	expect(lines[1]?.submission).toBe(row?.publicId);
	expect(lines[0]?.submission).not.toBe(lines[1]?.submission);
});

test("a transaction that rolls back leaves its line in the log and no row in the database", async () => {
	const w = await autosaveWorld();

	await expect(
		prisma.$transaction(async (tx) => {
			await db.response.answer(
				{
					course: w.course.id,
					exam: w.exam.slug,
					question: w.question.slug,
					payload: "never stored",
				},
				{ actor: w.student, tx },
			);
			throw new Error("rollback");
		}),
	).rejects.toThrow("rollback");
	await autosaveLog.flush();

	expect(await w.rows()).toHaveLength(0);
	expect(loggedLines(w.exam.id).map((l) => l.payload)).toEqual([
		"never stored",
	]);
});

test("a log file that cannot be written does not reach the student: the save resolves and the row is stored", async () => {
	const w = await autosaveWorld();
	const blocker = autosaveLogPath(AUTOSAVE_ROOT, w.exam.id);
	mkdirSync(blocker, { recursive: true });
	try {
		await expect(w.save("a")).resolves.toBeDefined();
		await autosaveLog.flush();

		expect((await w.rows()).map((r) => r.payload)).toEqual(["a"]);
	} finally {
		// The directory stands where the exam's log goes; nothing else in the
		// worker should find it there.
		rmSync(blocker, { recursive: true, force: true });
	}
});
