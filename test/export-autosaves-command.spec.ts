import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import { exportAutosaves } from "@/commands/export-autosaves";
import { db, type schema } from "@/db";
import { prisma } from "@/db/client";
import { unsentAutosaveSql } from "@/db/services/grading-job-queue";
import { persistedResponseFactory } from "@/fixtures/response.factory";
import { createRubricScenario } from "@/fixtures/rubric-scenario";
import { loadCourseGrades } from "@/loaders/course-grades";
import { sumCode } from "@/mdq/fixtures";
import {
	type AutosaveLog,
	autosaveLogPath,
	createAutosaveLog,
} from "@/services/autosave-log";
import {
	actorOf,
	enroll,
	makeCourse,
	makeExam,
	makeQuestion,
	tag,
} from "./conditional-write-exam-support";
import { TEST_TMP_DIR } from "./env";

// `manage export-autosaves`: copies the autosaves of the database to the log of
// their exam and deletes the ones nobody needs, leaving every grade, send and
// queue entry as it was.

const DAY = 86_400_000;

/// A writer of its own, over a directory no other spec writes to.
function freshLog() {
	const root = path.join(
		TEST_TMP_DIR,
		`export-${Math.random().toString(36).slice(2, 10)}`,
	);
	return { root, log: createAutosaveLog({ root }) };
}

type Row = { id: schema.SubmissionId; publicId: string; createdAt: Date };

/// A course with an exam of two essay questions, two students with an attempt each, and the instructor's simulation.
async function world() {
	const { course, instructor } = await makeCourse();
	const questions = [
		await makeQuestion(course.id),
		await makeQuestion(course.id),
	];
	const exam = await makeExam(course.id, {
		questions: questions.map((q) => ({ slug: q.slug })),
	});
	const ref = { course: course.id, exam: exam.slug };
	const students = [];
	for (let i = 0; i < 2; i++) {
		const student = await enroll(course.id);
		const attempt = await persistedResponseFactory.create({
			...ref,
			author: student.username,
		});
		students.push({ student, attempt });
	}
	const simulation = await db.response.create(ref, actorOf(instructor));
	const questionIds = new Map<string, schema.QuestionRefId>();
	for (const q of questions) {
		const row = await prisma.questionRef.findFirstOrThrow({
			where: { courseId: course.id, slug: q.slug },
		});
		questionIds.set(q.slug, row.id);
	}

	let clock = Date.now() - 30 * DAY;
	/// Every row gets a later time than the one before it.
	const tick = () => {
		clock += 1_000;
		return new Date(clock);
	};
	const add = (
		response: { id: schema.ResponseId },
		question: string,
		fields: {
			payload: string;
			kind?: "AUTOSAVE" | "SUBMIT" | "FINAL";
			createdAt?: Date;
			createdById?: string;
		},
	): Promise<Row> =>
		prisma.submission.create({
			data: {
				publicId: tag("sub-"),
				responseId: response.id,
				questionId: questionIds.get(question) as schema.QuestionRefId,
				createdAt: fields.createdAt ?? tick(),
				...fields,
			},
		});
	return {
		course,
		instructor,
		exam,
		ref,
		questions,
		students,
		simulation,
		add,
		tick,
	};
}

type World = Awaited<ReturnType<typeof world>>;

interface Pair {
	student: World["students"][number];
	question: string;
	/// The five autosaves, oldest first.
	autosaves: Row[];
	send: Row;
	final: Row;
	manual: Row;
}

/// Five autosaves, the second graded and the third contested, then a send, a final and a manual grade row, all newer than the autosaves.
async function fill(w: World): Promise<Pair[]> {
	const pairs: Pair[] = [];
	for (const student of w.students) {
		for (const q of w.questions) {
			pairs.push({
				student,
				question: q.slug,
				autosaves: [],
				send: undefined as never,
				final: undefined as never,
				manual: undefined as never,
			});
		}
	}
	// Interleaved, so the order of the ids is not the order of one question.
	for (let i = 1; i <= 5; i++) {
		for (const pair of pairs) {
			pair.autosaves.push(
				await w.add(pair.student.attempt, pair.question, {
					payload: `${pair.student.student.username}/${pair.question}/${i}`,
				}),
			);
		}
	}
	for (const pair of pairs) {
		const [, second, third] = pair.autosaves;
		await prisma.feedback.create({
			data: {
				ref: "p1",
				submissionId: second?.id as schema.SubmissionId,
				score: "1",
				graderId: w.instructor.username,
			},
		});
		await prisma.regradeRequest.create({
			data: {
				publicId: tag("rr-"),
				submissionId: third?.id as schema.SubmissionId,
				message: "again",
			},
		});
		pair.send = await w.add(pair.student.attempt, pair.question, {
			payload: "sent",
			kind: "SUBMIT",
		});
		pair.final = await w.add(pair.student.attempt, pair.question, {
			payload: "final",
			kind: "FINAL",
		});
		pair.manual = await w.add(pair.student.attempt, pair.question, {
			payload: "manual",
			createdById: w.instructor.username,
		});
	}
	for (let i = 1; i <= 3; i++) {
		await w.add(w.simulation, w.questions[0]?.slug as string, {
			payload: `simulated ${i}`,
		});
	}
	return pairs;
}

const idsOf = async (examId: number) =>
	(
		await prisma.submission.findMany({
			where: { response: { examId } },
			select: { id: true },
			orderBy: { id: "asc" },
		})
	).map((r) => r.id);

function linesOf(root: string, examId: schema.ExamId) {
	const file = autosaveLogPath(root, examId);
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((l) => JSON.parse(l));
}

test("every autosave of a student's attempt is copied in order of createdAt, the newest of each question included, and nothing else", async () => {
	const w = await world();
	const pairs = await fill(w);
	const { root, log } = freshLog();

	await exportAutosaves({ course: w.course.id }, { log });

	const lines = linesOf(root, w.exam.id);
	const expected = pairs
		.flatMap((p) => p.autosaves.map((row) => ({ row, pair: p })))
		.sort((a, b) => a.row.createdAt.getTime() - b.row.createdAt.getTime());
	expect(lines).toHaveLength(20);
	expect(lines.map((l) => l.submission)).toEqual(
		expected.map((e) => e.row.publicId),
	);
	for (const [i, line] of lines.entries()) {
		const { row, pair } = expected[i] ?? never();
		expect(line).toMatchObject({
			at: row.createdAt.toISOString(),
			response: pair.student.attempt.publicId,
			author: pair.student.student.username,
			question: pair.question,
			kind: "AUTOSAVE",
		});
		expect(typeof line.payload).toBe("string");
	}
	// No line of the simulation, of a send or of a manual grade row.
	expect(lines.some((l) => l.response === w.simulation.publicId)).toBe(false);
	expect(lines.some((l) => l.kind !== "AUTOSAVE")).toBe(false);
	expect(lines.some((l) => l.payload === "manual")).toBe(false);
});

function never(): never {
	throw new Error("unreachable");
}

test("only the autosaves nobody needs are deleted: the newest of each question, those with feedback or a regrade request, sends, finals, manual rows and the simulation stay", async () => {
	const w = await world();
	const pairs = await fill(w);
	const { log } = freshLog();
	const before = await idsOf(w.exam.id);

	const report = await exportAutosaves({ course: w.course.id }, { log });

	const gone = pairs.flatMap((p) => [p.autosaves[0], p.autosaves[3]]);
	const after = await idsOf(w.exam.id);
	expect(before.filter((id) => !after.includes(id)).sort()).toEqual(
		gone.map((r) => r?.id as number).sort(),
	);
	expect(report.total).toMatchObject({ copied: 20, deleted: 8 });
	expect(report.exams.find((e) => e.exam === w.exam.slug)).toMatchObject({
		copied: 20,
		deleted: 8,
	});
	for (const pair of pairs) {
		const [, second, third, , newest] = pair.autosaves;
		for (const kept of [
			second,
			third,
			newest,
			pair.send,
			pair.final,
			pair.manual,
		]) {
			expect(after, kept?.publicId).toContain(kept?.id);
		}
	}
	// The simulation's three autosaves are all still there.
	expect(
		await prisma.submission.count({
			where: { responseId: w.simulation.id },
		}),
	).toBe(3);
});

test("the newest autosave is the one newest by createdAt, whatever its id", async () => {
	const w = await world();
	const [first] = w.students;
	const question = w.questions[0]?.slug as string;
	if (!first) throw new Error("no student");
	const newerButFirst = await w.add(first.attempt, question, {
		payload: "newer time, lower id",
		createdAt: new Date(Date.now() - DAY),
	});
	const olderButSecond = await w.add(first.attempt, question, {
		payload: "older time, higher id",
		createdAt: new Date(Date.now() - 2 * DAY),
	});
	const { log } = freshLog();

	await exportAutosaves({ course: w.course.id }, { log });

	expect(
		await prisma.submission.findUnique({ where: { id: newerButFirst.id } }),
	).not.toBeNull();
	expect(
		await prisma.submission.findUnique({ where: { id: olderButSecond.id } }),
	).toBeNull();
});

test("grades, results and the grading queue are the same before and after", async () => {
	const s = await createRubricScenario();
	const answer = await s.addAnswer();
	const seeded = await s.seedRubric({ items: [{ key: "a", value: "0.5" }] });
	await s.seedPass(answer, seeded, { ref: "p1", keys: ["a"], score: "0.5" });
	for (let i = 0; i < 3; i++) await s.addSubmission(answer);
	const other = await s.addAnswer();
	for (let i = 0; i < 3; i++) await s.addSubmission(other);

	const code = tag("code-");
	await db.question.create(
		{
			course: s.course.id,
			slug: code,
			status: "PUBLISHED",
			version: "1",
			rev: null,
			question: { ...sumCode, meta: { worker: "elm-test" } },
		},
		FULL_ACCESS,
	);
	await db.exam.update(
		{ course: s.course.id, slug: s.exam.slug },
		{ questions: [{ slug: s.main.slug }, { slug: code }] },
		FULL_ACCESS,
	);
	const student = await enroll(s.course.id);
	const attempt = await persistedResponseFactory.create({
		course: s.course.id,
		exam: s.exam.slug,
		author: student.username,
	});
	const response = await prisma.response.findUniqueOrThrow({
		where: { publicId: attempt.publicId },
	});
	const codeRef = await prisma.questionRef.findFirstOrThrow({
		where: { courseId: s.course.id, slug: code },
	});
	const legacy = (payload: string, createdAt: Date) =>
		prisma.submission.create({
			data: {
				publicId: tag("sub-"),
				responseId: response.id,
				questionId: codeRef.id,
				payload,
				createdAt,
			},
		});
	await legacy("c1", new Date(Date.now() - 3 * DAY));
	await legacy("c2", new Date(Date.now() - 2 * DAY));
	await db.response.submit(
		{
			course: s.course.id,
			exam: s.exam.slug,
			question: code,
			payload: "x",
			kind: "SUBMIT",
		},
		{ actor: student },
	);
	// Newer than the send and different from it: the autosave the queue still waits for.
	await legacy("y", new Date(Date.now() + 60_000));

	const now = new Date();
	const photo = async () => ({
		grades: await loadCourseGrades(s.course.id, FULL_ACCESS.actor, now),
		unsent: (
			await prisma.$queryRawUnsafe<{ id: number | bigint }[]>(
				unsentAutosaveSql({ exams: 1, workers: 1 }),
				s.exam.id,
				"elm-test",
			)
		).map((r) => Number(r.id)),
		jobs: await prisma.gradingJob.findMany({
			where: { submission: { response: { examId: s.exam.id } } },
			select: { id: true, state: true, worker: true, submissionId: true },
			orderBy: { id: "asc" },
		}),
		feedback: await prisma.feedback.findMany({
			where: { submission: { response: { examId: s.exam.id } } },
			select: { id: true, score: true, submissionId: true },
			orderBy: { id: "asc" },
		}),
		sends: await prisma.submission.findMany({
			where: {
				response: { examId: s.exam.id },
				kind: { in: ["SUBMIT", "FINAL"] },
			},
			select: { id: true, payload: true, status: true },
			orderBy: { id: "asc" },
		}),
	});
	const before = await photo();
	expect(before.unsent).toHaveLength(1);
	expect(before.jobs).toHaveLength(1);
	const { log } = freshLog();

	const report = await exportAutosaves({ course: s.course.id }, { log });

	expect(report.total.deleted).toBeGreaterThan(0);
	expect(await photo()).toEqual(before);
});

test("a dry run changes nothing and reports what the real run then does", async () => {
	const w = await world();
	await fill(w);
	const { root, log } = freshLog();
	const before = await idsOf(w.exam.id);

	const dry = await exportAutosaves(
		{ course: w.course.id, dryRun: true },
		{ log },
	);

	expect(await idsOf(w.exam.id)).toEqual(before);
	expect(existsSync(autosaveLogPath(root, w.exam.id))).toBe(false);
	expect(dry.total).toMatchObject({ copied: 20, deleted: 8 });
	expect(dry.total.bytes).toBeGreaterThan(0);

	const real = await exportAutosaves({ course: w.course.id }, { log });

	expect(real).toEqual(dry);
});

test("running again copies the surviving autosaves again and deletes nothing more", async () => {
	const w = await world();
	const pairs = await fill(w);
	const { root, log } = freshLog();

	await exportAutosaves({ course: w.course.id }, { log });
	const second = await exportAutosaves({ course: w.course.id }, { log });

	expect(second.total.deleted).toBe(0);
	const counts = new Map<string, number>();
	for (const line of linesOf(root, w.exam.id)) {
		counts.set(line.submission, (counts.get(line.submission) ?? 0) + 1);
	}
	for (const pair of pairs) {
		// The first and fourth were deleted by the first run, so only it copied them.
		const [first, , , fourth] = pair.autosaves;
		expect(counts.get(first?.publicId as string)).toBe(1);
		expect(counts.get(fourth?.publicId as string)).toBe(1);
		for (const i of [1, 2, 4]) {
			expect(counts.get(pair.autosaves[i]?.publicId as string)).toBe(2);
		}
	}
});

test("--course limits the migration to one course: the other keeps its rows and gets no file", async () => {
	const one = await world();
	const two = await world();
	await fill(one);
	await fill(two);
	const { root, log } = freshLog();
	const untouched = await idsOf(two.exam.id);

	await exportAutosaves({ course: one.course.id }, { log });

	expect(existsSync(autosaveLogPath(root, one.exam.id))).toBe(true);
	expect(existsSync(autosaveLogPath(root, two.exam.id))).toBe(false);
	expect(await idsOf(two.exam.id)).toEqual(untouched);
});

test("more deletable autosaves than a batch holds are all deleted, with no limit of bound parameters hit", async () => {
	const w = await world();
	const [first] = w.students;
	if (!first) throw new Error("no student");
	const response = await prisma.response.findUniqueOrThrow({
		where: { publicId: first.attempt.publicId },
	});
	const [question] = w.questions;
	if (!question) throw new Error("no question");
	const questionId = (
		await prisma.questionRef.findFirstOrThrow({
			where: { courseId: w.course.id, slug: question.slug },
		})
	).id;
	const total = 5002;
	const start = Date.now() - 10 * DAY;
	for (let from = 0; from < total; from += 1000) {
		await prisma.submission.createMany({
			data: Array.from({ length: Math.min(1000, total - from) }, (_, k) => ({
				publicId: tag("bulk-"),
				responseId: response.id,
				questionId,
				payload: `text ${from + k}`,
				createdAt: new Date(start + (from + k) * 1_000),
			})),
		});
	}
	const { log } = freshLog();

	const report = await exportAutosaves({ course: w.course.id }, { log });

	expect(report.total).toMatchObject({ copied: 5002, deleted: 5001 });
	expect(
		await prisma.submission.count({ where: { responseId: response.id } }),
	).toBe(1);
});

test("when the copy cannot be made durable nothing of that exam is deleted and the error is raised", async () => {
	const w = await world();
	await fill(w);
	const failing: AutosaveLog = {
		append() {},
		flush: async () => {},
		sync: async () => {
			throw new Error("disk is gone");
		},
		close: async () => {},
	};
	const before = await idsOf(w.exam.id);

	await expect(
		exportAutosaves({ course: w.course.id }, { log: failing }),
	).rejects.toThrow(/disk is gone/);

	expect(await idsOf(w.exam.id)).toEqual(before);
});
