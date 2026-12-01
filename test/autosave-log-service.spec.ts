import { statSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import { AUTOSAVE_ROOT } from "@/config/instance";
import { NotAllowed, NotFound } from "@/core/error";
import type { CourseId } from "@/core/schemas/base";
import { db } from "@/db";
import { persistedResponseFactory } from "@/fixtures/response.factory";
import { persistedUserFactory } from "@/fixtures/user.factory";
import {
	autosaveLog,
	autosaveLogPath,
	readAutosaveLog,
} from "@/services/autosave-log";
import {
	actorOf,
	enroll,
	makeCourse,
	makeExam,
	makeQuestion,
	tag,
} from "./conditional-write-exam-support";

// `response.autosaveLog` hands the reader of the autosave log the attempts of
// an exam that still exist, to whoever may read the answers' edits.

/// An exam with one essay question, two students who answered it and the instructor's simulation of it.
async function world() {
	const { course, instructor } = await makeCourse();
	const question = await makeQuestion(course.id);
	const exam = await makeExam(course.id, {
		questions: [{ slug: question.slug }],
	});
	const ref = { course: course.id, exam: exam.slug };
	const students = [];
	for (const text of ["first", "second"]) {
		const student = await enroll(course.id);
		const attempt = await persistedResponseFactory.create({
			...ref,
			author: student.username,
		});
		await db.response.answer(
			{ ...ref, question: question.slug, payload: text },
			actorOf(student),
		);
		students.push({ student, attempt, text });
	}
	const simulation = await db.response.create(ref, actorOf(instructor));
	await db.response.answer(
		{ ...ref, question: question.slug, payload: "simulated" },
		actorOf(instructor),
	);
	await autosaveLog.flush();
	return { course, instructor, exam, ref, students, simulation, question };
}

type World = Awaited<ReturnType<typeof world>>;

const attemptsOf = (w: World) =>
	Object.fromEntries(
		w.students.map((s) => [s.attempt.publicId, s.student.username]),
	);

test("the instructor of the course gets the exam id and the attempts of the students, without the simulation", async () => {
	const w = await world();

	const { examId, attempts } = await db.response.autosaveLog(
		w.ref,
		actorOf(w.instructor),
	);

	expect(examId).toBe(w.exam.id);
	expect(Object.fromEntries(attempts)).toEqual(attemptsOf(w));
	expect(attempts.has(w.simulation.publicId)).toBe(false);
});

test("SYSTEM gets the same", async () => {
	const w = await world();

	const { examId, attempts } = await db.response.autosaveLog(
		w.ref,
		FULL_ACCESS,
	);

	expect(examId).toBe(w.exam.id);
	expect(Object.fromEntries(attempts)).toEqual(attemptsOf(w));
});

test("an author, an admin and the instructor of another course are refused", async () => {
	const w = await world();
	const admin = await persistedUserFactory.create({ role: "ADMIN" });
	const other = await makeCourse();

	const author = w.students[0]?.student;
	if (!author) throw new Error("no students");
	for (const actor of [
		actorOf(author),
		actorOf(admin),
		actorOf(other.instructor),
	]) {
		await expect(db.response.autosaveLog(w.ref, actor)).rejects.toBeInstanceOf(
			NotAllowed,
		);
	}
});

test("an exam or a course that does not exist is NotFound", async () => {
	const w = await world();

	await expect(
		db.response.autosaveLog(
			{ course: w.course.id, exam: tag("nope-") },
			actorOf(w.instructor),
		),
	).rejects.toBeInstanceOf(NotFound);
	await expect(
		db.response.autosaveLog(
			{ course: 2_000_000_000 as CourseId, exam: w.exam.slug },
			actorOf(w.instructor),
		),
	).rejects.toBeInstanceOf(NotFound);
});

test("deleting an attempt hides its lines from the reader and leaves the file as it was", async () => {
	const w = await world();
	const file = autosaveLogPath(AUTOSAVE_ROOT, w.exam.id);
	const [gone, kept] = w.students;
	if (!gone || !kept) throw new Error("no students");
	const size = statSync(file).size;

	await db.response.delete({ publicId: gone.attempt.publicId }, FULL_ACCESS);

	const { examId, attempts } = await db.response.autosaveLog(
		w.ref,
		actorOf(w.instructor),
	);
	const lines: string[] = [];
	for await (const line of readAutosaveLog(AUTOSAVE_ROOT, examId, {
		attempts,
	})) {
		lines.push(line);
	}
	expect(Object.fromEntries(attempts)).toEqual({
		[kept.attempt.publicId]: kept.student.username,
	});
	expect(lines.map((l) => JSON.parse(l).payload)).toEqual([kept.text]);
	expect(statSync(file).size).toBe(size);
});
