import { FULL_ACCESS } from "@/auth/actor";
import { db, type schema } from "@/db";
import { prisma } from "@/db/client";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedExamFactory } from "@/fixtures/exam.factory";
import {
	capitalChoice,
	capitalShortAnswer,
	capitalShortAnswerManual,
	essay,
	sumCode,
} from "@/mdq/fixtures";
import { courseHref } from "@/urls";
import { expect, type Page, test } from "../fixtures";
import {
	clipboardText,
	copyFrom,
	dragFrom,
	dropInto,
	fillClipboard,
	injected,
	markerOf,
	pasteInto,
	savedAnswer,
	startWarning,
	TEXT,
	typedQuestion,
} from "./clipboard-support";
import { logInAs, resetDatabase, seedUser } from "./helpers";
import { REGRADE_MESSAGE, releasedExam } from "./regrade-setup";
import { gradedExam, NOTES } from "./sanction-support";
import {
	PDF_BYTES,
	PDF_BYTES_V2,
	PNG_BYTES,
	storedFiles,
	uploadExam,
} from "./upload-support";
import { weightedExam } from "./weighted-exam-support";

test.beforeEach(resetDatabase);

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

test("student: take an exam", async ({ page }) => {
	const student = await seedUser({ role: "STUDENT", username: "taker" });
	const course = await persistedCourseFactory.create();
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});

	const choiceQuestion = await db.question.create(
		{
			status: "PUBLISHED",
			version: "1",
			course: course.id,
			slug: "capital-choice",
			question: capitalChoice,
		},
		FULL_ACCESS,
	);
	const typedQuestion = await db.question.create(
		{
			status: "PUBLISHED",
			version: "1",
			course: course.id,
			slug: "capital-typed",
			question: capitalShortAnswer,
		},
		FULL_ACCESS,
	);
	const questions = [{ slug: "capital-choice" }, { slug: "capital-typed" }];

	const now = Date.now();
	// Stored as SCHEDULED: the clock alone makes it open, closed or upcoming.
	const open = await persistedExamFactory.create({
		course: course.id,
		slug: "open-midterm",
		title: "Open midterm",
		type: "EXAM",
		status: "SCHEDULED",
		scheduledAt: new Date(now - 10 * MINUTE),
		duration: { hours: 2 },
		questions,
	});
	const upcoming = await persistedExamFactory.create({
		course: course.id,
		slug: "upcoming-final",
		title: "Upcoming final",
		type: "EXAM",
		status: "SCHEDULED",
		scheduledAt: new Date(now + 3 * DAY),
		duration: { hours: 2 },
		questions,
	});
	const closed = await persistedExamFactory.create({
		course: course.id,
		slug: "closed-quiz",
		title: "Closed quiz",
		type: "QUIZ",
		status: "SCHEDULED",
		scheduledAt: new Date(now - 3 * DAY),
		duration: { hours: 1 },
		questions,
	});

	await logInAs(page, student);

	await test.step("the Exams tab labels each exam by the clock, never by the stored status", async () => {
		await page.goto(`${href}/exams`);

		await expect(page.getByRole("main").getByText(open.title)).toBeVisible();
		await expect(
			page.getByRole("main").getByText(upcoming.title),
		).toBeVisible();
		await expect(page.getByRole("main").getByText(closed.title)).toBeVisible();

		// A closed exam the student never attempted is "Missed" to them.
		await expect(page.getByText("Missed", { exact: true })).toBeVisible();
		await expect(page.getByText("Closed", { exact: true })).toHaveCount(0);
		// The section headings already say open and upcoming; no badge repeats them.
		await expect(
			section(page, "Open").getByText("Open", { exact: true }),
		).toHaveCount(1);
		await expect(
			section(page, "Upcoming").getByText("Upcoming", { exact: true }),
		).toHaveCount(1);

		for (const raw of ["SCHEDULED", "ONGOING", "COMPLETED"]) {
			await expect(page.getByText(raw, { exact: true })).toHaveCount(0);
		}
		// Date-times use a 24-hour clock.
		await expect(page.getByText(/\b(AM|PM)\b/)).toHaveCount(0);
	});

	await test.step("an upcoming exam says when it opens and offers no way to start", async () => {
		await page.goto(`${href}/exams/${upcoming.slug}`);

		await expect(page.getByText("Opens").first()).toBeVisible();
		await expect(page.getByText("Upcoming", { exact: true })).toBeVisible();
		await expect(page.getByText(/\b(AM|PM)\b/)).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Start exam" })).toHaveCount(
			0,
		);
	});

	await test.step("a closed exam the student never started says so and offers no way to start", async () => {
		await page.goto(`${href}/exams/${closed.slug}`);

		await expect(page.getByText("You did not take this quiz.")).toBeVisible();
		await expect(page.getByText("Missed", { exact: true })).toBeVisible();
		await expect(page.getByText("Closed", { exact: true })).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Start exam" })).toHaveCount(
			0,
		);
	});

	await test.step("an open exam offers Start exam and nothing to answer yet", async () => {
		await page.goto(`${href}/exams/${open.slug}`);

		await expect(page.getByText("Open", { exact: true })).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Start exam" }),
		).toBeVisible();
		await expect(page.getByRole("radio", { name: "Brasília" })).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Submit exam" })).toHaveCount(
			0,
		);
	});

	await test.step("starting shows the questions in answer mode, Submit exam and the time left", async () => {
		await page.getByRole("button", { name: "Start exam" }).click();

		await expect(page.getByText(capitalChoice.stem)).toBeVisible();
		await expect(page.getByText(capitalShortAnswer.stem)).toBeVisible();
		await expect(page.getByRole("radio", { name: "Brasília" })).toBeEnabled();
		await expect(page.getByRole("textbox")).toBeEnabled();
		await expect(
			page.getByRole("button", { name: "Submit exam" }),
		).toBeVisible();
		await expect(page.getByText(/\bleft\b/).first()).toBeVisible();
		await expect(page.getByRole("button", { name: "Start exam" })).toHaveCount(
			0,
		);
	});

	await test.step("answers save as they change and survive a reload", async () => {
		await page.getByRole("radio", { name: "Rio de Janeiro" }).check();
		await page.getByRole("radio", { name: "Brasília" }).check();
		await page.getByRole("textbox").fill("Brasília");

		// The latest submission per question holds the answer the student left.
		await expect
			.poll(() => latestAnswer(student.username, open.id, choiceQuestion.id))
			.toEqual("brasilia");
		await expect
			.poll(() => latestAnswer(student.username, open.id, typedQuestion.id))
			.toEqual("Brasília");

		await page.reload();

		await expect(page.getByRole("radio", { name: "Brasília" })).toBeChecked();
		await expect(page.getByRole("textbox")).toHaveValue("Brasília");
		await expect(
			page.getByRole("button", { name: "Submit exam" }),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Start exam" })).toHaveCount(
			0,
		);
	});

	await test.step("cancelling the confirmation keeps the attempt open", async () => {
		await page.getByRole("button", { name: "Submit exam" }).click();

		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		await expect(dialog).toContainText(/(can|won)['’]t/);
		await dialog.getByRole("button", { name: /cancel/i }).click();

		await expect(dialog).toBeHidden();
		await expect(page.getByRole("radio", { name: "Brasília" })).toBeEnabled();
		await expect(page.getByText("Submitted")).toHaveCount(0);
		expect(await acceptingSubmissions(student.username, open.id)).toBe(true);
	});

	await test.step("confirming submits the exam and locks the answers", async () => {
		await page.getByRole("button", { name: "Submit exam" }).click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /submit|confirm/i })
			.click();

		await expect(page.getByText("Submitted").first()).toBeVisible();
		await expect(
			page.getByText("Awaiting grading", { exact: true }),
		).toBeVisible();
		await expect(page.getByText("Open", { exact: true })).toHaveCount(0);
		await expect(page.getByRole("radio", { name: "Brasília" })).toBeDisabled();
		await expect(page.getByRole("radio", { name: "Brasília" })).toBeChecked();
		await expect(page.getByRole("textbox")).toHaveCount(0);
		await expect(page.getByText("Your answer: Brasília")).toBeVisible();
		await expect(page.getByRole("button", { name: "Submit exam" })).toHaveCount(
			0,
		);
		expect(await acceptingSubmissions(student.username, open.id)).toBe(false);
	});

	await test.step("reopening the submitted exam still shows the saved answers, read-only", async () => {
		await page.reload();

		await expect(page.getByText("Submitted").first()).toBeVisible();
		await expect(
			page.getByText("Awaiting grading", { exact: true }),
		).toBeVisible();
		await expect(page.getByRole("radio", { name: "Brasília" })).toBeChecked();
		await expect(page.getByRole("textbox")).toHaveCount(0);
		await expect(page.getByText("Your answer: Brasília")).toBeVisible();
		await expect(page.getByRole("button", { name: "Start exam" })).toHaveCount(
			0,
		);
	});

	// "Missed" is about the viewer's own attempt, so it is not the exam's label.
	await test.step("the instructor sees the same closed exam as Closed, never Missed", async () => {
		await page.context().clearCookies();
		await logInAs(page, course.instructor);

		await page.goto(`${href}/exams`);
		await expect(page.getByText("Missed", { exact: true })).toHaveCount(0);

		await page.goto(`${href}/exams/${closed.slug}`);
		await expect(page.getByText("Closed", { exact: true })).toBeVisible();
		await expect(page.getByText("Missed", { exact: true })).toHaveCount(0);
	});
});

test("student: see my grades and feedback", async ({ page }) => {
	const student = await seedUser({ role: "STUDENT", username: "graded" });
	const other = await seedUser({ role: "STUDENT", username: "bystander" });
	const course = await persistedCourseFactory.create();
	for (const who of [student, other]) {
		await db.enrollment.create(
			{ course: course.id, username: who.username },
			FULL_ACCESS,
		);
	}
	const grader = course.instructor.username;
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: grader,
		edition: course.edition.slug,
	});

	for (const [slug, question] of [
		["q-capital", capitalChoice],
		["q-planet", planetChoice],
		["q-typed", capitalShortAnswerManual],
	] as const) {
		await db.question.create(
			{ course: course.id, slug, status: "PUBLISHED", version: "1", question },
			FULL_ACCESS,
		);
	}

	/// Opens an exam, has the student answer and finish it, then closes the exam.
	async function sitExam(
		slug: string,
		title: string,
		answers: [string, unknown][],
	) {
		const exam = await persistedExamFactory.create({
			course: course.id,
			slug,
			title,
			type: "EXAM",
			status: "ONGOING",
			questions: answers.map(([question]) => ({ slug: question })),
		});
		const submissions: Record<string, string> = {};
		for (const [question, payload] of answers) {
			const response = await db.response.submit(
				// biome-ignore lint/suspicious/noExplicitAny: payloads of several question types
				{ course: course.id, exam: slug, question, payload: payload as any },
				{ actor: student },
			);
			submissions[question] = response.submissions.at(-1)?.publicId ?? "";
		}
		await db.response.finish(
			{ course: course.id, exam: slug },
			{ actor: student },
		);
		// Closing graded the objective answers; the passes the test writes next
		// are an instructor revising them, so the automatic ones are the oldest.
		await prisma.feedback.updateMany({
			where: {
				ref: "auto",
				submission: { publicId: { in: Object.values(submissions) } },
			},
			data: { updatedAt: new Date(Date.now() - 24 * 60 * MINUTE) },
		});
		await prisma.exam.update({
			where: { id: exam.id },
			data: { status: "COMPLETED" },
		});
		return { exam, submissions };
	}

	/// One grading pass; `minutesAgo` fixes the order passes were written in.
	async function grade(
		submission: string,
		ref: string,
		score: string,
		feedback: string,
		by: { grader: string } | { bot: string },
		minutesAgo: number,
	) {
		const pass = await db.feedback.create(
			{ submission: { publicId: submission }, ref, score, feedback, ...by },
			FULL_ACCESS,
		);
		await prisma.feedback.update({
			where: { id: pass.id },
			data: { updatedAt: new Date(Date.now() - minutesAgo * MINUTE) },
		});
	}

	const release = (examId: schema.ExamId) =>
		prisma.exam.update({
			where: { id: examId },
			data: { gradesReleasedAt: new Date(Date.now() - 60 * MINUTE) },
		});

	// The midterm: one answer the instructor graded, one a bot graded and the
	// instructor revised, one nobody has graded yet.
	const midterm = await sitExam("midterm", "Midterm", [
		["q-capital", "brasilia"],
		["q-planet", "mercury"],
		["q-typed", "Brasilia, DF"],
	]);
	await grade(
		midterm.submissions["q-capital"] ?? "",
		"pass-1",
		"1",
		"Well argued",
		{ grader },
		30,
	);
	await grade(
		midterm.submissions["q-planet"] ?? "",
		"bot-1",
		"0",
		"Bot: output mismatch",
		{ bot: "autograder" },
		50,
	);
	await grade(
		midterm.submissions["q-planet"] ?? "",
		"pass-2",
		"1/2",
		"Partial credit: mention the orbit",
		{ grader },
		20,
	);

	// A recap that is fully graded and released, and a final whose grades exist
	// but are not released.
	const recap = await sitExam("recap", "Recap", [["q-capital", "brasilia"]]);
	await grade(
		recap.submissions["q-capital"] ?? "",
		"pass-1",
		"1",
		"Spot on",
		{ grader },
		10,
	);
	await release(recap.exam.id);

	const final = await sitExam("final", "Final", [["q-capital", "rio"]]);
	await grade(
		final.submissions["q-capital"] ?? "",
		"pass-1",
		"3/4",
		"Hidden until release",
		{ grader },
		10,
	);

	await logInAs(page, student);

	await test.step("before grades are released the attempt says so and shows no score", async () => {
		await page.goto(`${href}/exams/${midterm.exam.slug}`);

		await expect(page.getByText("Submitted").first()).toBeVisible();
		await expect(
			page.getByText("Awaiting grading", { exact: true }),
		).toBeVisible();
		await expect(page.getByText(/results are not out yet/i)).toBeVisible();
		await expect(page.getByText(/\d+%/)).toHaveCount(0);
		await expect(page.getByText("Well argued")).toHaveCount(0);
		await expect(page.getByText("Your score")).toHaveCount(0);
	});

	await test.step("with one question still pending there is no total and no zero", async () => {
		await release(midterm.exam.id);
		await page.reload();

		await expect(page.getByText("Your score")).toHaveCount(0);
		await expect(page.getByText("Waiting to be graded")).toHaveCount(1);
		await expect(page.getByText(/\b0%/)).toHaveCount(0);
		await expect(page.getByText("Graded", { exact: true })).toBeVisible();
		await expect(
			page.getByText("Awaiting grading", { exact: true }),
		).toHaveCount(0);
	});

	await test.step("each graded question shows its score and its comments, newest first", async () => {
		await expect(page.getByText("100%")).toBeVisible();
		await expect(page.getByText("Well argued")).toBeVisible();
		await expect(page.getByText("50%")).toBeVisible();
		await expect(page.getByText(/Partial credit|output mismatch/)).toHaveText([
			/Partial credit: mention the orbit/,
			/Bot: output mismatch/,
		]);
	});

	await test.step("the student's answers stay visible, read-only", async () => {
		await expect(page.getByRole("radio", { name: "Brasília" })).toBeChecked();
		await expect(page.getByRole("radio", { name: "Brasília" })).toBeDisabled();
		await expect(page.getByRole("radio", { name: "Mercury" })).toBeChecked();
		await expect(page.getByRole("radio", { name: "Mercury" })).toBeDisabled();
		// Reviewed with its marks: the typed answer sits in a disabled field.
		await expect(page.getByRole("textbox")).toBeDisabled();
		await expect(page.getByRole("textbox")).toHaveValue("Brasilia, DF");
	});

	await test.step("once the last question is graded the total appears", async () => {
		await grade(
			midterm.submissions["q-typed"] ?? "",
			"pass-1",
			"1/2",
			"Say the state",
			{ grader },
			5,
		);
		await page.reload();

		await expect(page.getByText(/Your score.*67%/)).toBeVisible();
		await expect(page.getByText("Waiting to be graded")).toHaveCount(0);
		await expect(page.getByText("Say the state")).toBeVisible();
	});

	await test.step("the Exams tab shows the total of each released exam and nothing for an unreleased one", async () => {
		await page.goto(`${href}/exams`);

		const past = section(page, "Past exams and grades");
		await expect(past.getByText("Midterm")).toBeVisible();
		await expect(past.getByText("Recap")).toBeVisible();
		await expect(past.getByText("Final")).toBeVisible();
		await expect(past.getByText("67%")).toBeVisible();
		await expect(past.getByText("100%")).toBeVisible();
		// Only the two released exams show a percentage; the final shows none.
		await expect(past.getByText(/\d+%/)).toHaveCount(2);
		await expect(page.getByText("75%")).toHaveCount(0);
		// A score says the exam is graded; a row without one says why.
		await expect(
			past.getByRole("link").filter({ hasText: "Midterm" }),
		).not.toContainText("Graded");
		await expect(
			past.getByRole("link").filter({ hasText: "Final" }),
		).toContainText("Awaiting grading");
	});

	await test.step("another student sees none of these grades", async () => {
		await page.context().clearCookies();
		await logInAs(page, other);
		await page.goto(`${href}/exams/${midterm.exam.slug}`);

		await expect(page.getByText("You did not take this exam")).toBeVisible();
		await expect(page.getByText(/\d+%/)).toHaveCount(0);
		await expect(page.getByText("Well argued")).toHaveCount(0);
	});
});

test("student: ask for a regrade", async ({ page }) => {
	const world = await releasedExam("rg-student", 1);
	const [student] = world.students;
	if (!student) throw new Error("no student");
	await logInAs(page, student);
	await page.goto(world.examUrl);

	await test.step("a justification that is too short is refused", async () => {
		await page.getByRole("button", { name: "Request regrade" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Justification").fill("Too short");
		await dialog.getByRole("button", { name: "Send" }).click();

		await expect(
			dialog.getByText("The justification must have at least 10 characters."),
		).toBeVisible();
		await expect(page.getByText("Regrade requested")).toHaveCount(0);
	});

	await test.step("a real justification opens the request, which can be withdrawn", async () => {
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Justification").fill(REGRADE_MESSAGE);
		await dialog.getByRole("button", { name: "Send" }).click();

		await expect(dialog).toBeHidden();
		await expect(page.getByText("Regrade requested")).toBeVisible();
		await expect(page.getByText(REGRADE_MESSAGE)).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Request regrade" }),
		).toHaveCount(0);

		await page.getByRole("button", { name: "Withdraw" }).click();

		await expect(page.getByText("Regrade requested")).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "Request regrade" }),
		).toBeVisible();
	});

	await test.step("the instructor's refusal shows with the reply, and nothing more can be asked", async () => {
		await page.getByRole("button", { name: "Request regrade" }).click();
		await page
			.getByRole("dialog")
			.getByLabel("Justification")
			.fill(REGRADE_MESSAGE);
		await page
			.getByRole("dialog")
			.getByRole("button", { name: "Send" })
			.click();
		await expect(page.getByText("Regrade requested")).toBeVisible();

		const request = await db.regradeRequest.findMany(
			{ course: world.course.id },
			FULL_ACCESS,
		);
		expect(request).toHaveLength(1);
		await db.regradeRequest.reject(
			{ publicId: request[0]?.publicId ?? "" },
			{ reply: "The accepted spelling is in the answer key." },
			{ actor: world.teacher },
		);
		await page.reload();

		await expect(page.getByText("Regrade rejected")).toBeVisible();
		await expect(
			page.getByText("The accepted spelling is in the answer key."),
		).toBeVisible();
		await expect(page.getByText("Regrade requested")).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "Request regrade" }),
		).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Withdraw" })).toHaveCount(0);
	});

	await test.step("the home page lists the answered request with the question's title", async () => {
		await page.goto("/");

		const answers = page.locator("section").filter({
			has: page.getByRole("heading", { name: "Regrade answers", exact: true }),
		});
		const item = answers.getByRole("link").filter({ hasText: "Regrade exam" });
		await expect(item).toContainText("Typed capital");
		await expect(item).not.toContainText("q-short");
		await expect(item).toContainText("Regrade rejected");
	});
});

/**
 * Interface the steps rely on, on `exams/<slug>` once the grades are out:
 *
 * - When the attempt has an adjustment on the whole exam, a region named
 *   "Grade adjustments" with "Original total" and "Final total", each followed
 *   by a percentage, and one list item per adjustment, in the order SET,
 *   FACTOR, OFFSET, holding the label and the reason the instructor wrote.
 * - Labels: "Grade replaced by 80%", "Penalty ×0.5", "Bonus +10", "Zeroed".
 * - A badge with the label of the adjustment on each question that has one.
 * - For an attempt the instructor created, "You did not take this exam" in
 *   place of the questions.
 * - "Request regrade" on an answer unless an adjustment lowers the exam or
 *   that question.
 */
test("student: see the adjustments to my grade", async ({ page }) => {
	const world = await gradedExam("adjust-stu");
	const { ana, bia, caio, davi } = world;
	const eli = await lateStudent(world, "adjust-stu-eli", BOTH_RIGHT);
	const fay = await lateStudent(world, "adjust-stu-fay", null);
	const ivy = await lateStudent(world, "adjust-stu-ivy", BOTH_RIGHT);
	const jon = await lateStudent(world, "adjust-stu-jon", BOTH_RIGHT);
	const lia = await lateStudent(world, "adjust-stu-lia", BOTH_RIGHT);
	const gina = await lateStudent(world, "adjust-stu-gina", {
		"q-first": "brasilia",
		"q-second": "rio",
	});
	const hugo = await lateStudent(world, "adjust-stu-hugo", {
		"q-first": "brasilia",
	});
	const adjust = (
		student: { username: string },
		adjustment: { op: "SET" | "FACTOR" | "OFFSET"; value: string },
		reason: string,
		question?: string,
	) =>
		db.examAdjustment
			.create(
				{
					course: world.course.id,
					exam: world.exam.slug,
					usernames: [student.username],
					...adjustment,
					...(question ? { question } : {}),
					reason,
					notes: NOTES,
				},
				{ actor: world.teacher },
			)
			.then((rows) => rows[0]?.publicId ?? "");
	const revoke = (publicId: string) =>
		db.examAdjustment.revoke(
			{ course: world.course.id, exam: world.exam.slug, publicId },
			{ actor: world.teacher },
		);
	// Created out of the order they apply in: SET, then the factors, then the offsets.
	const participation = await adjust(
		ana,
		{ op: "OFFSET", value: "0.1" },
		"Class participation",
	);
	await adjust(ana, { op: "FACTOR", value: "0.5" }, "Late project");
	await adjust(ana, { op: "SET", value: "0.8" }, "Make-up exam");
	await adjust(ana, { op: "FACTOR", value: "0.9" }, "Missed lab");
	await adjust(bia, { op: "OFFSET", value: "0.1" }, "Bonus on a full grade");
	const copied = await adjust(
		caio,
		{ op: "FACTOR", value: "0.5" },
		"Copied a neighbour",
	);
	await adjust(
		davi,
		{ op: "FACTOR", value: "0" },
		"Copied one answer",
		"q-first",
	);
	await adjust(
		eli,
		{ op: "FACTOR", value: "0.5" },
		"Half credit for the second",
		"q-second",
	);
	await adjust(fay, { op: "SET", value: "0.7" }, "Grade of the project");
	await adjust(ivy, { op: "SET", value: "0.8" }, "Make-up grade");
	await adjust(ivy, { op: "FACTOR", value: "0" }, "Cheated on the make-up");
	await adjust(jon, { op: "SET", value: "0.145" }, "Weighted project grade");
	await adjust(lia, { op: "FACTOR", value: "1.1" }, "Curve");
	await adjust(lia, { op: "OFFSET", value: "-0.1" }, "Late submission");

	// The instructor changes a grade by hand: on a real answer, and on a question the student left blank.
	const second = (
		await db.response.findMany(
			{
				course: world.course.id,
				exam: world.exam.slug,
				author: gina.username,
			},
			FULL_ACCESS,
		)
	)
		.flatMap((response) => response.submissions)
		.find((submission) => submission.question === "q-second");
	await db.feedback.create(
		{
			submission: { publicId: second?.publicId ?? "" },
			ref: "manual-1",
			score: "1",
			feedback: "Accepted in class",
			grader: world.teacher.username,
		},
		FULL_ACCESS,
	);
	await prisma.feedback.updateMany({
		where: { ref: "auto", submission: { publicId: second?.publicId ?? "" } },
		data: { updatedAt: new Date(Date.now() - 24 * 60 * MINUTE) },
	});
	await db.manualGrade.gradeUnanswered(
		{
			course: world.course.id,
			exam: world.exam.slug,
			author: hugo.username,
			question: "q-second",
			score: "1",
			comment: "Counted in class",
		},
		{ actor: world.teacher },
	);

	const adjustments = () =>
		page.getByRole("region", { name: "Grade adjustments" });
	const requestRegrade = () =>
		page.getByRole("button", { name: "Request regrade" });
	/// Opens the exam page as `student` and checks the instructor's private notes are nowhere in it.
	const visit = async (student: { username: string }) => {
		await logInAs(page, student);
		await page.goto(world.examUrl);
		await expect(
			page.getByRole("heading", { name: world.exam.title }).first(),
		).toBeVisible();
	};
	const keepsNotesPrivate = async () => {
		await expect(page.getByText(NOTES)).toHaveCount(0);
		expect(await page.content()).not.toContain(NOTES);
	};

	await test.step("before the release nothing shows the adjustments or a final total", async () => {
		await visit(ana);

		await expect(adjustments()).toHaveCount(0);
		await expect(page.getByText(/Original total|Final total/)).toHaveCount(0);
		for (const text of [
			"Class participation",
			"Make-up exam",
			"Bonus +10",
			"Grade replaced by 80%",
		]) {
			await expect(page.getByText(text)).toHaveCount(0);
		}
		await keepsNotesPrivate();
	});

	await test.step("before the release a student who did not take the exam reads so, with no grade", async () => {
		await visit(fay);

		await expect(page.getByText(/did not take this exam/i)).toBeVisible();
		await expect(page.getByText(/results are not out yet/i)).toHaveCount(0);
		await expect(page.getByText(/\d+%/)).toHaveCount(0);
		await keepsNotesPrivate();
	});

	await world.release();

	await test.step("after the release every adjustment is listed in order, between the original and the final total", async () => {
		await visit(ana);

		await expect(adjustments()).toBeVisible();
		await expect(adjustments()).toContainText(/Original total\s*100%/);
		await expect(adjustments()).toContainText(/Final total\s*46%/);
		const lines = adjustments().getByRole("listitem");
		await expect(lines).toHaveCount(4);
		await expect(lines).toContainText([
			"Grade replaced by 80%",
			"Penalty ×0.5",
			"Penalty ×0.9",
			"Bonus +10",
		]);
		await expect(lines.nth(0)).toContainText("Make-up exam");
		await expect(lines.nth(1)).toContainText("Late project");
		await expect(lines.nth(2)).toContainText("Missed lab");
		await expect(lines.nth(3)).toContainText("Class participation");
		await keepsNotesPrivate();
	});

	await test.step("a bonus over a full grade ends at 100%, and the grade can still be contested", async () => {
		await visit(bia);

		await expect(adjustments()).toContainText(/Original total\s*100%/);
		await expect(adjustments()).toContainText(/Final total\s*100%/);
		await expect(adjustments()).toContainText("Bonus +10");
		await expect(adjustments()).toContainText("Bonus on a full grade");
		await expect(adjustments()).not.toContainText("110%");
		await expect(requestRegrade().first()).toBeVisible();
		await keepsNotesPrivate();
	});

	await test.step("a penalty on the whole exam leaves nothing to contest", async () => {
		await visit(caio);

		await expect(adjustments()).toContainText("Penalty ×0.5");
		await expect(adjustments()).toContainText("Copied a neighbour");
		await expect(adjustments()).toContainText(/Final total\s*50%/);
		await expect(requestRegrade()).toHaveCount(0);
		await keepsNotesPrivate();
	});

	await test.step("a zeroed question is marked, and only the other one can be contested", async () => {
		await visit(davi);

		await expect(page.getByText("Zeroed", { exact: true })).toHaveCount(1);
		await expect(adjustments()).toHaveCount(0);
		await expect(requestRegrade()).toHaveCount(1);
		await keepsNotesPrivate();
	});

	await test.step("a question with a factor of 0.5 is marked with its own penalty", async () => {
		await visit(eli);

		await expect(page.getByText("Penalty ×0.5", { exact: true })).toHaveCount(
			1,
		);
		await expect(page.getByText("Zeroed", { exact: true })).toHaveCount(0);
		await expect(requestRegrade()).toHaveCount(1);
		await keepsNotesPrivate();
	});

	await test.step("a student who did not take the exam reads so, with the replaced grade and no answers", async () => {
		await visit(fay);

		await expect(page.getByText(/You did not take this exam/)).toBeVisible();
		await expect(adjustments()).toContainText("Grade replaced by 70%");
		await expect(adjustments()).toContainText("Grade of the project");
		await expect(adjustments()).toContainText(/Final total\s*70%/);
		await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
		await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
		await expect(page.getByText("Correct.")).toHaveCount(0);
		await expect(requestRegrade()).toHaveCount(0);
		await keepsNotesPrivate();
	});

	await test.step("a replacement and a zero together give 0%, and both lines are listed", async () => {
		await visit(ivy);

		await expect(adjustments()).toContainText(/Original total\s*100%/);
		await expect(adjustments()).toContainText(/Final total\s*0%/);
		const lines = adjustments().getByRole("listitem");
		await expect(lines).toHaveCount(2);
		await expect(lines).toContainText(["Grade replaced by 80%", "Zeroed"]);
		await expect(lines.nth(0)).toContainText("Make-up grade");
		await expect(lines.nth(1)).toContainText("Cheated on the make-up");
		await keepsNotesPrivate();
	});

	await test.step("a replaced grade can still be contested, and the header card and the final total round alike", async () => {
		await visit(jon);

		await expect(requestRegrade().first()).toBeVisible();
		await expect(adjustments()).toContainText("Grade replaced by 14.5%");
		await expect(adjustments()).toContainText(/Final total\s*15%/);
		// The header card and the final total: the same text, as `formatScore` writes it.
		await expect(page.getByText("15%", { exact: true })).toHaveCount(2);
		await expect(page.getByText("14%", { exact: true })).toHaveCount(0);
	});

	await test.step("a factor above 1 reads as a bonus and a negative offset as a penalty", async () => {
		await visit(lia);

		const lines = adjustments().getByRole("listitem");
		await expect(lines).toContainText(["Bonus ×1.1", "Penalty −10"]);
		await expect(adjustments()).toContainText(/Final total\s*100%/);
	});

	await test.step("a question graded by hand shows the new score and the comment on a real answer", async () => {
		await visit(gina);

		await expect(
			page
				.getByRole("region", { name: "Question 2" })
				.getByLabel("Rio de Janeiro"),
		).toBeChecked();
		await expect(page.getByText(/Score\s*100%/)).toHaveCount(2);
		await expect(page.getByText("Accepted in class")).toBeVisible();
		await expect(page.getByText("100%", { exact: true }).first()).toBeVisible();
		await expect(adjustments()).toHaveCount(0);
		await keepsNotesPrivate();
	});

	await test.step("a blank question graded by hand shows the score and the comment, and no answer", async () => {
		await visit(hugo);

		await expect(page.getByRole("radio", { checked: true })).toHaveCount(1);
		await expect(page.getByText(/Score\s*100%/)).toHaveCount(2);
		await expect(page.getByText("Counted in class")).toBeVisible();
		await expect(page.getByText(/did not take this exam/i)).toHaveCount(0);
		await expect(page.getByText("100%", { exact: true }).first()).toBeVisible();
		await keepsNotesPrivate();
	});

	await test.step("the adjusted total shows on the student's home and on the course's exams list", async () => {
		await logInAs(page, fay);

		await page.goto("/");
		const results = section(page, "New results");
		await expect(results.getByText("Honour exam")).toBeVisible();
		await expect(results.getByText("70%", { exact: true })).toBeVisible();

		await page.goto(`${world.href}/exams`);
		const past = section(page, "Past exams and grades");
		await expect(past.getByText("Honour exam")).toBeVisible();
		await expect(past.getByText("70%", { exact: true })).toBeVisible();
	});

	await test.step("after the instructor revokes an adjustment its line goes away and the total comes back", async () => {
		await revoke(participation);
		await visit(ana);

		const lines = adjustments().getByRole("listitem");
		await expect(lines).toHaveCount(3);
		await expect(lines).toContainText([
			"Grade replaced by 80%",
			"Penalty ×0.5",
			"Penalty ×0.9",
		]);
		await expect(page.getByText("Class participation")).toHaveCount(0);
		await expect(page.getByText("Bonus +10")).toHaveCount(0);
		await expect(adjustments()).toContainText(/Final total\s*36%/);
	});

	await test.step("after the penalty on the whole exam is revoked the student can ask for a regrade again", async () => {
		await revoke(copied);
		await visit(caio);

		await expect(adjustments()).toHaveCount(0);
		await expect(page.getByText("Copied a neighbour")).toHaveCount(0);
		await expect(requestRegrade().first()).toBeVisible();
	});
});

/// The choice ids that answer both questions of `gradedExam` rightly.
const BOTH_RIGHT = { "q-first": "brasilia", "q-second": "brasilia" };

/// Enrols a student of the closed exam of `gradedExam`, who answers the questions of `answers` (slug to choice id) and never starts when it is `null`.
async function lateStudent(
	world: Awaited<ReturnType<typeof gradedExam>>,
	username: string,
	answers: Record<string, string> | null,
) {
	const student = await seedUser({ role: "STUDENT", username });
	await db.enrollment.create(
		{ course: world.course.id, username },
		FULL_ACCESS,
	);
	if (!answers) return student;
	// The exam is reopened for the arrangement only.
	await prisma.exam.update({
		where: { id: world.exam.id },
		data: { status: "ONGOING" },
	});
	for (const [question, payload] of Object.entries(answers)) {
		await db.response.submit(
			{
				course: world.course.id,
				exam: world.exam.slug,
				question,
				payload,
			},
			{ actor: student },
		);
	}
	await db.response.finish(
		{ course: world.course.id, exam: world.exam.slug },
		{ actor: student },
	);
	await prisma.exam.update({
		where: { id: world.exam.id },
		data: { status: "COMPLETED" },
	});
	return student;
}

//
// Utilities
//

/// The `<section>` wrapping the heading `title`, as on the exams list.
function section(page: Page, title: string) {
	return page.locator("section").filter({
		has: page.getByRole("heading", { name: title, exact: true }),
	});
}

/// The payload of the newest submission `username` made to `questionId` in the exam.
async function latestAnswer(
	username: string,
	examId: number,
	questionId: number,
): Promise<unknown> {
	const response = await prisma.response.findFirst({
		where: { authorId: username, examId },
	});
	if (!response) return null;
	const full = await db.response.findOne(
		{ publicId: response.publicId },
		FULL_ACCESS,
	);
	const mine = (full?.submissions ?? []).filter(
		(s) => s.questionId === questionId,
	);
	return mine.at(-1)?.payload ?? null;
}

/// Whether the student's attempt at the exam still takes answers, `undefined` when there is none.
async function acceptingSubmissions(
	username: string,
	examId: number,
): Promise<boolean | undefined> {
	const response = await prisma.response.findFirst({
		where: { authorId: username, examId },
	});
	return response?.acceptingSubmissions;
}

/// A second multiple-choice question, so the midterm has two radio groups.
const planetChoice = {
	type: "multiple-choice" as const,
	id: "closest-planet",
	stem: "Which planet is closest to the Sun?",
	choices: [
		{ id: "mercury", text: "Mercury", score: 1 },
		{ id: "venus", text: "Venus", score: 0 },
	],
};

test("student: see my course grades", async ({ page }) => {
	const teacher = await seedUser({
		role: "INSTRUCTOR",
		username: "grades-prof",
	});
	const student = await seedUser({ role: "STUDENT", username: "grades-mine" });
	const other = await seedUser({ role: "STUDENT", username: "grades-other" });
	const course = await persistedCourseFactory.create({
		instructor: teacher.username,
	});
	for (const who of [student, other]) {
		await db.enrollment.create(
			{ course: course.id, username: who.username },
			FULL_ACCESS,
		);
	}
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	const opts = { actor: teacher };
	await db.gradeColumn.create(
		{
			course: course.id,
			slug: "assignments",
			title: "Assignments",
			kind: "NUMBER",
			position: 0,
			values: [
				{ username: student.username, value: 87.456 },
				{ username: other.username, value: 12 },
			],
		},
		opts,
	);
	await db.gradeColumn.create(
		{
			course: course.id,
			slug: "final",
			title: "Final grade",
			kind: "LABEL",
			position: 1,
			values: [{ username: other.username, value: "SS" }],
		},
		opts,
	);
	await db.gradeColumn.create(
		{
			course: course.id,
			slug: "bonus",
			title: "Extra credit",
			kind: "NUMBER",
			position: 2,
			values: [{ username: student.username, value: 5 }],
		},
		opts,
	);
	for (const slug of ["assignments", "final"]) {
		await db.gradeColumn.release({ course: course.id, slug }, opts);
	}
	await logInAs(page, student);

	const list = page.getByRole("list", { name: "Grades", exact: true });

	await test.step("the course home lists the released grades with my own values", async () => {
		await page.goto(href);

		await expect(
			page.getByRole("heading", { level: 2, name: "Grades", exact: true }),
		).toBeVisible();
		await expect(list.getByRole("listitem")).toHaveCount(2);
		await expect(list.getByRole("listitem").nth(0)).toContainText(
			"Assignments",
		);
		await expect(list.getByRole("listitem").nth(0)).toContainText("87.46");
		await expect(list.getByRole("listitem").nth(1)).toContainText(
			"Final grade",
		);
		await expect(list.getByRole("listitem").nth(1)).toContainText("No grade");
		await expect(list).not.toContainText("12");
		await expect(page.getByText("Extra credit")).toHaveCount(0);
	});

	await test.step("a grade released later shows up with my value", async () => {
		await db.gradeColumn.release({ course: course.id, slug: "bonus" }, opts);
		await page.reload();

		await expect(list.getByRole("listitem")).toHaveCount(3);
		await expect(list.getByRole("listitem").nth(2)).toContainText(
			"Extra credit",
		);
		await expect(list.getByRole("listitem").nth(2)).toContainText("5");
	});
});

test("student: Answer an exam with the extra time I was granted", async ({
	page,
}) => {
	const student = await seedUser({ role: "STUDENT", username: "extra-time" });
	const classmate = await seedUser({ role: "STUDENT", username: "no-extra" });
	const course = await persistedCourseFactory.create();
	for (const who of [student, classmate]) {
		await db.enrollment.create(
			{ course: course.id, username: who.username },
			FULL_ACCESS,
		);
	}
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	const question = await db.question.create(
		{
			status: "PUBLISHED",
			version: "1",
			course: course.id,
			slug: "capital-choice",
			question: capitalChoice,
		},
		FULL_ACCESS,
	);
	// The class's window closed 20 minutes ago; 30 extra minutes leave 10.
	const exam = await persistedExamFactory.create({
		course: course.id,
		slug: "late-midterm",
		title: "Late midterm",
		type: "EXAM",
		status: "SCHEDULED",
		scheduledAt: new Date(Date.now() - 80 * MINUTE),
		duration: { hours: 1 },
		questions: [{ slug: "capital-choice" }],
	});
	await db.examException.create(
		{
			course: course.id,
			exam: exam.slug,
			username: student.username,
			extraTime: { minutes: 30 },
		},
		FULL_ACCESS,
	);

	await logInAs(page, student);
	await page.goto(`${href}/exams/${exam.slug}`);

	await test.step("the exam page shows the student's own extra time", async () => {
		await expect(page.getByText(/30 min for you/)).toBeVisible();
		await expect(page.getByText("Open", { exact: true })).toBeVisible();
	});

	await test.step("the exam is open for them: they start it and the answer is accepted after the class's deadline", async () => {
		await page.getByRole("button", { name: "Start exam" }).click();
		await page.getByRole("radio", { name: "Brasília" }).check();

		await expect
			.poll(() => latestAnswer(student.username, exam.id, question.id))
			.toEqual("brasilia");
		await expect(page.getByRole("radio", { name: "Brasília" })).toBeChecked();
	});

	await test.step("a classmate with no exception sees the same exam closed and cannot start it", async () => {
		await page.context().clearCookies();
		await logInAs(page, classmate);
		await page.goto(`${href}/exams/${exam.slug}`);

		await expect(page.getByText("Missed", { exact: true })).toBeVisible();
		await expect(page.getByText(/for you/)).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Start exam" })).toHaveCount(
			0,
		);
	});
});

test("student: run my code answer before submitting", async ({ page }) => {
	const student = await seedUser({ role: "STUDENT", username: "coder" });
	const course = await persistedCourseFactory.create();
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	await db.question.create(
		{
			status: "PUBLISHED",
			version: "1",
			course: course.id,
			slug: "sum-two",
			question: {
				type: "essay",
				content: "code",
				highlight: "javascript",
				stem: "Print the sum of 1 and 2.",
				tags: [],
			},
		},
		FULL_ACCESS,
	);
	const questions = [{ slug: "sum-two" }];
	const practice = await persistedExamFactory.create({
		course: course.id,
		slug: "practice-code",
		type: "PRACTICE",
		status: "ONGOING",
		questions,
	});
	const quiz = await persistedExamFactory.create({
		course: course.id,
		slug: "quiz-code",
		type: "QUIZ",
		status: "ONGOING",
		allowCodeRun: false,
		questions,
	});
	const savedCode = async (exam: string) => {
		const [attempt] = await db.response.findMany(
			{ course: course.id, exam, author: student.username },
			FULL_ACCESS,
		);
		return attempt?.submissions.at(-1)?.payload ?? null;
	};
	const editor = page.locator("[data-code-runner] .cm-content");

	await logInAs(page, student);

	await test.step("a practice exam gives an editor and Run, and the output shows under the code", async () => {
		await page.goto(`${href}/exams/${practice.slug}`);
		await page.getByRole("button", { name: /^Start/ }).click();

		await expect(editor).toBeVisible();
		await editor.fill("console.log(1 + 2)");
		await page.getByRole("button", { name: "Run" }).click();

		await expect(
			page.locator("[data-code-runner] .xterm-accessibility-tree"),
		).toContainText("3");
	});

	await test.step("only the code is saved, with the time of the save under the editor", async () => {
		await expect
			.poll(() => savedCode(practice.slug))
			.toBe("console.log(1 + 2)");
		await expect(page.locator("[data-code-footer]")).toContainText(
			/Saved at \d\d:\d\d/,
		);
	});

	await test.step("reopening the page brings the saved code back", async () => {
		await page.reload();

		await expect(editor).toContainText("console.log(1 + 2)");
	});

	await test.step("submitting a practice exam closes the attempt without an error", async () => {
		await page.getByRole("button", { name: "Submit practice exam" }).click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /submit|confirm/i })
			.click();

		await expect
			.poll(async () => {
				const [attempt] = await db.response.findMany(
					{ course: course.id, exam: practice.slug, author: student.username },
					FULL_ACCESS,
				);
				return attempt?.acceptingSubmissions;
			})
			.toBe(false);
		await expect(page.getByText("Resource not found")).toHaveCount(0);
	});

	await test.step("a quiz that turns code execution off does not run code, and the answer is still written and saved", async () => {
		await page.goto(`${href}/exams/${quiz.slug}`);
		await page.getByRole("button", { name: /^Start/ }).click();

		await expect(
			page.getByText("The professor disabled code execution in this exam."),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Run" })).toBeDisabled();
		await editor.fill("console.log(3)");
		await expect.poll(() => savedCode(quiz.slug)).toBe("console.log(3)");
	});
});

test("student: see what each question is worth", async ({ page }) => {
	const world = await weightedExam("wt-ana");
	await logInAs(page, world.student);

	await test.step("answering, each question shows its number and its points out of 100", async () => {
		await page.goto(world.examUrl);
		await page.getByRole("button", { name: "Start exam" }).click();

		const heavy = page.getByRole("region", { name: "Question 1" });
		await expect(heavy).toContainText("Q1");
		await expect(heavy).toContainText("75/100");
		await expect(
			page.getByRole("region", { name: "Question 2" }),
		).toContainText("25/100");
	});

	await test.step("after the release the review keeps the labels and the total is weighted", async () => {
		await world.closeExam();
		await page.goto(world.examUrl);

		await expect(
			page.getByRole("region", { name: "Question 1" }),
		).toContainText("75/100");
		await expect(page.getByText("25%").first()).toBeVisible();
	});
});

/**
 * Interface the steps rely on, on `exams/<slug>` for a student with no attempt
 * in a closed exam:
 *
 * - Before the grades are released, no question text is on the page.
 * - After the release, each question's stem is visible as plain text.
 * - Any answer field present is disabled and unmarked; no review, and no
 *   buttons "Start exam" or "Submit exam".
 */
test("student: read the questions of an exam I missed", async ({ page }) => {
	const teacher = await seedUser({
		role: "INSTRUCTOR",
		username: "missed-prof",
	});
	const student = await seedUser({ role: "STUDENT", username: "missed-stu" });
	const course = await persistedCourseFactory.create({
		instructor: teacher.username,
	});
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	await db.question.create(
		{
			status: "PUBLISHED",
			version: "1",
			course: course.id,
			slug: "missed-capital",
			question: capitalChoice,
		},
		FULL_ACCESS,
	);
	const exam = await persistedExamFactory.create({
		course: course.id,
		slug: "missed-exam",
		title: "Missed exam",
		type: "EXAM",
		status: "SCHEDULED",
		scheduledAt: new Date(Date.now() - 3 * DAY),
		duration: { hours: 1 },
		questions: [{ slug: "missed-capital" }],
	});
	await logInAs(page, student);

	await test.step("before the release the page shows no question", async () => {
		await page.goto(`${href}/exams/${exam.slug}`);

		await expect(page.getByText("You did not take this exam.")).toBeVisible();
		await expect(page.getByText(capitalChoice.stem)).toHaveCount(0);
	});

	await test.step("after the release the questions are listed to be read, with nothing to answer", async () => {
		await db.exam.releaseGrades(
			{ course: course.id, slug: exam.slug },
			{ actor: teacher },
		);
		await page.reload();

		await expect(page.getByText(capitalChoice.stem)).toBeVisible();
		for (const role of ["radio", "checkbox", "textbox"] as const) {
			await expect(page.getByRole(role, { disabled: false })).toHaveCount(0);
		}
		await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
		await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
		await expect(page.getByText("Correct.")).toHaveCount(0);
		for (const name of ["Start exam", "Submit exam"]) {
			await expect(page.getByRole("button", { name })).toHaveCount(0);
		}
	});
});

test("student: answer an exam question with files", async ({ page }) => {
	const { student, exam, href } = await uploadExam("upl");
	const sent = () => storedFiles(student.username, exam.id);
	const diagram = page.getByRole("listitem").filter({ hasText: "diagram.pdf" });
	const photo = page.getByRole("listitem").filter({ hasText: "stack.png" });

	await logInAs(page, student);
	await page.goto(`${href}/exams/${exam.slug}`);
	await page.getByRole("button", { name: "Start exam" }).click();
	const chooser = page.getByLabel("Choose files");

	await test.step("the question says what it accepts and that nothing was sent", async () => {
		await expect(
			page.getByText("Draw the call stack of factorial(3) and upload it."),
		).toBeVisible();
		await expect(
			page.getByText("Up to 2 files; 1 MB each; accepted: .pdf, .png."),
		).toBeVisible();
		await expect(page.getByText("No files sent yet.")).toBeVisible();
	});

	await test.step("a program is refused with the reason, and nothing is stored", async () => {
		await chooser.setInputFiles({
			name: "virus.exe",
			mimeType: "application/octet-stream",
			buffer: Buffer.from("MZ"),
		});

		await expect(
			page.getByText("virus.exe is not an accepted type (.pdf, .png).").first(),
		).toBeVisible();
		expect(await sent()).toEqual([]);
	});

	await test.step("a file over the size limit is refused with the reason", async () => {
		await chooser.setInputFiles({
			name: "huge.pdf",
			mimeType: "application/pdf",
			buffer: Buffer.alloc(2 * 1024 * 1024, 1),
		});

		await expect(
			page.getByText("huge.pdf is larger than 1 MB.").first(),
		).toBeVisible();
		expect(await sent()).toEqual([]);
	});

	await test.step("a PDF and an image are sent and listed with their sizes", async () => {
		await chooser.setInputFiles([
			{ name: "diagram.pdf", mimeType: "application/pdf", buffer: PDF_BYTES },
			{ name: "stack.png", mimeType: "image/png", buffer: PNG_BYTES },
		]);

		// Only a stored file has a button to remove it.
		await expect(
			diagram.getByRole("button", { name: "Remove diagram.pdf" }),
		).toBeVisible();
		await expect(
			photo.getByRole("button", { name: "Remove stack.png" }),
		).toBeVisible();
		await expect(page.getByText("virus.exe is not")).toHaveCount(0);
		await expect(page.getByText("No files sent yet.")).toHaveCount(0);
		await expect.poll(sent).toEqual([
			{ name: "diagram.pdf", size: PDF_BYTES.length },
			{ name: "stack.png", size: PNG_BYTES.length },
		]);
	});

	await test.step("a third file is refused while two are kept", async () => {
		await chooser.setInputFiles({
			name: "extra.pdf",
			mimeType: "application/pdf",
			buffer: PDF_BYTES,
		});

		await expect(
			page.getByText(/Only 2 files are allowed/).first(),
		).toBeVisible();
		expect((await sent()).map((f) => f.name)).toEqual([
			"diagram.pdf",
			"stack.png",
		]);
	});

	await test.step("sending a file with the same name replaces it", async () => {
		await chooser.setInputFiles({
			name: "diagram.pdf",
			mimeType: "application/pdf",
			buffer: PDF_BYTES_V2,
		});

		await expect.poll(sent).toEqual([
			{ name: "diagram.pdf", size: PDF_BYTES_V2.length },
			{ name: "stack.png", size: PNG_BYTES.length },
		]);
		await expect(
			page.getByRole("listitem").filter({ hasText: "diagram.pdf" }),
		).toHaveCount(1);
	});

	await test.step("removing a file takes it off the list, and the rest survive a reload", async () => {
		await page.getByRole("button", { name: "Remove stack.png" }).click();

		await expect(photo).toHaveCount(0);
		await expect
			.poll(sent)
			.toEqual([{ name: "diagram.pdf", size: PDF_BYTES_V2.length }]);

		await page.reload();

		await expect(diagram).toBeVisible();
		await expect(photo).toHaveCount(0);
	});

	await test.step("clearing asks first, then removes every file", async () => {
		let asked = "";
		page.once("dialog", (dialog) => {
			asked = dialog.message();
			void dialog.dismiss();
		});
		await page.getByRole("button", { name: "Clear answer" }).click();
		await expect.poll(() => asked).toContain("Remove every file");
		await expect(diagram).toBeVisible();
		expect(await sent()).toHaveLength(1);

		page.once("dialog", (dialog) => void dialog.accept());
		await page.getByRole("button", { name: "Clear answer" }).click();

		await expect(diagram).toHaveCount(0);
		await expect(page.getByText("No files sent yet.")).toBeVisible();
		await expect.poll(sent).toEqual([]);
	});

	await test.step("a clear that fails never deletes a file sent afterwards", async () => {
		await chooser.setInputFiles({
			name: "diagram.pdf",
			mimeType: "application/pdf",
			buffer: PDF_BYTES,
		});
		await expect(diagram).toBeVisible();

		// Offline for the clear, whichever route it takes.
		const failing = /\/files\/diagram\.pdf$|\/_actions\//;
		await page.route(failing, (route) => route.abort());
		page.once("dialog", (dialog) => void dialog.accept());
		await page.getByRole("button", { name: "Clear answer" }).click();
		await page.unroute(failing);

		await chooser.setInputFiles({
			name: "stack.png",
			mimeType: "image/png",
			buffer: PNG_BYTES,
		});
		await expect(photo).toBeVisible();
		await page.waitForTimeout(4000);
		await expect(photo).toBeVisible();
		expect((await sent()).map((f) => f.name)).toContain("stack.png");

		await page.reload();

		await expect(photo).toBeVisible();
		expect((await sent()).map((f) => f.name)).toContain("stack.png");
	});
});

test("student: drop a file on an upload question of an exam that blocks pasting", async ({
	page,
}) => {
	const { student, exam, href } = await uploadExam("upl-drop");
	await prisma.exam.update({
		where: { id: exam.id },
		data: { blockPaste: true },
	});
	await logInAs(page, student);
	await page.goto(`${href}/exams/${exam.slug}`);
	await page.getByRole("button", { name: /^Start/ }).click();
	await expect(page.getByText(TEXT.noticePaste)).toBeVisible();

	await test.step("the file picker takes a dropped file, which is no paste", async () => {
		const picker = page
			.getByRole("region", { name: "Question 1" })
			.locator("input[type=file]");
		const prevented = await picker.evaluate((node) => {
			const data = new DataTransfer();
			data.items.add(
				new File(["%PDF-1.4"], "stack.pdf", { type: "application/pdf" }),
			);
			const event = new DragEvent("drop", {
				bubbles: true,
				cancelable: true,
				dataTransfer: data,
			});
			node.dispatchEvent(event);
			return event.defaultPrevented;
		});

		expect(prevented).toBe(false);
		await expect(page.getByText(TEXT.toastPaste)).toHaveCount(0);
	});
});

test("student: answer an exam that blocks copying and pasting", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const student = await seedUser({ role: "STUDENT", username: "locked-in" });
	const released = await seedUser({ role: "STUDENT", username: "paste-ok" });
	const course = await persistedCourseFactory.create();
	for (const who of [student, released]) {
		await db.enrollment.create(
			{ course: course.id, username: who.username },
			FULL_ACCESS,
		);
	}
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	const stem = "Explain why the sky is blue.";
	await typedQuestion(course.id, "sky", "Sky", stem);
	await db.question.create(
		{
			course: course.id,
			slug: "sum",
			status: "PUBLISHED",
			version: "1",
			question: sumCode,
		},
		FULL_ACCESS,
	);
	const exam = await persistedExamFactory.create({
		course: course.id,
		slug: "locked-quiz",
		title: "Locked quiz",
		type: "QUIZ",
		status: "ONGOING",
		blockCopy: true,
		blockPaste: true,
		questions: [{ slug: "sky" }, { slug: "sum" }],
	});
	// The instructor released the paste for one student; the copy stays blocked for them.
	await db.examException.create(
		{
			course: course.id,
			exam: exam.slug,
			username: released.username,
			allowPaste: true,
		},
		FULL_ACCESS,
	);
	const answer = page
		.getByRole("region", { name: "Question 1" })
		.getByRole("textbox");
	const editor = page
		.getByRole("region", { name: "Question 2" })
		.locator(".cm-content");
	const statement = page.getByText(stem, { exact: true });

	await logInAs(page, student);
	await page.goto(`${href}/exams/${exam.slug}`);
	await page.getByRole("button", { name: /^Start/ }).click();

	await test.step("the top of the exam says that copying and pasting are blocked", async () => {
		await expect(statement).toBeVisible();
		await expect(
			page.getByText(TEXT.noticeBoth, { exact: true }),
		).toBeVisible();
	});

	await test.step("copying the statement is refused and the clipboard keeps only the notice", async () => {
		await fillClipboard(page, "untouched");
		await copyFrom(page, statement);

		await expect(page.getByText(TEXT.toastCopy, { exact: true })).toBeVisible();
		await expect.poll(() => clipboardText(page)).toBe(startWarning());
	});

	await test.step("pasting into the answer is refused and the field stays empty", async () => {
		await fillClipboard(page, "text from another window");
		await pasteInto(page, answer);

		await expect(
			page.getByText(TEXT.toastPaste, { exact: true }),
		).toBeVisible();
		await expect(answer).toHaveValue("");
	});

	await test.step("pasting into a code answer is refused and the editor keeps its template", async () => {
		await expect(page.getByText(TEXT.toastPaste)).toHaveCount(0, {
			timeout: 10_000,
		});
		await fillClipboard(page, "return 42");
		await pasteInto(page, editor);

		await expect(
			page.getByText(TEXT.toastPaste, { exact: true }),
		).toBeVisible();
		await expect(editor).toContainText("pass");
		await expect(editor).not.toContainText("return 42");
	});

	await test.step("dropping text dragged from another window is refused, in a text box and in a code editor", async () => {
		const toast = page.getByText(TEXT.toastPaste, { exact: true });
		for (const field of [answer, editor]) {
			// The toast of the step before must be gone, so this one is new.
			await expect(toast).toHaveCount(0, { timeout: 10_000 });
			await dropInto(field, "text from another window");
			await expect(toast).toBeVisible();
		}
		await expect(answer).toHaveValue("");
		await expect(editor).not.toContainText("text from another window");
	});

	await test.step("typing by hand still works and is saved", async () => {
		await answer.fill("Light scatters in the air.");

		await expect
			.poll(() => savedAnswer(course.id, exam.slug, student.username, "sky"))
			.toBe("Light scatters in the air.");
	});

	await test.step("a classmate released from the paste block pastes, and the notice only warns about copying", async () => {
		await page.context().clearCookies();
		await logInAs(page, released);
		await page.goto(`${href}/exams/${exam.slug}`);
		await page.getByRole("button", { name: /^Start/ }).click();

		await expect(
			page.getByText(TEXT.noticeCopy, { exact: true }),
		).toBeVisible();
		await expect(page.getByText(TEXT.noticeBoth, { exact: true })).toHaveCount(
			0,
		);

		await fillClipboard(page, "text from my notes");
		await pasteInto(page, answer);
		await expect(answer).toHaveValue("text from my notes");
		await expect(page.getByText(TEXT.toastPaste)).toHaveCount(0);

		await fillClipboard(page, "untouched");
		await copyFrom(page, statement);
		await expect(page.getByText(TEXT.toastCopy, { exact: true })).toBeVisible();
		await expect.poll(() => clipboardText(page)).toBe(startWarning());
	});
});

test("student: move my own text between the answers of an exam that blocks copying and pasting", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const student = await seedUser({ role: "STUDENT", username: "mover" });
	const course = await persistedCourseFactory.create();
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	const stem = "Describe the water cycle.";
	for (const [slug, question] of [
		["cycle", essay({ id: "cycle", stem, content: "plain" })],
		[
			"rain",
			essay({
				id: "rain",
				stem: "Where does rain come from?",
				content: "plain",
			}),
		],
		["sum", sumCode],
	] as const) {
		await db.question.create(
			{ course: course.id, slug, status: "PUBLISHED", version: "1", question },
			FULL_ACCESS,
		);
	}
	const exam = await persistedExamFactory.create({
		course: course.id,
		slug: "moving-quiz",
		title: "Moving quiz",
		type: "QUIZ",
		status: "ONGOING",
		blockCopy: true,
		blockPaste: true,
		questions: [{ slug: "cycle" }, { slug: "rain" }, { slug: "sum" }],
	});
	const first = page
		.getByRole("region", { name: "Question 1" })
		.getByRole("textbox");
	const second = page
		.getByRole("region", { name: "Question 2" })
		.getByRole("textbox");
	const editor = page
		.getByRole("region", { name: "Question 3" })
		.locator(".cm-content");
	const statement = page.getByText(stem, { exact: true });
	const toastPaste = page.getByText(TEXT.toastPaste, { exact: true });
	const saved = (question: string) =>
		savedAnswer(course.id, exam.slug, student.username, question);
	const written = "Water evaporates.\nIt falls as rain.";

	await logInAs(page, student);
	await page.goto(`${href}/exams/${exam.slug}`);
	await page.getByRole("button", { name: /^Start/ }).click();
	await expect(page.getByText(TEXT.noticeBoth, { exact: true })).toBeVisible();

	await test.step("text cut from an answer pastes back into it and into another answer, with no notice", async () => {
		await first.fill(written);
		await first.focus();
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.press("ControlOrMeta+x");
		await expect(first).toHaveValue("");

		await pasteInto(page, first);
		await expect(first).toHaveValue(written);
		await pasteInto(page, second);
		await expect(second).toHaveValue(written);

		await expect(toastPaste).toHaveCount(0);
		await expect.poll(() => saved("cycle")).toBe(written);
		await expect.poll(() => saved("rain")).toBe(written);
	});

	await test.step("the code editor takes typing", async () => {
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.type("# typed by hand");
		await page.keyboard.press("Escape");

		await expect(editor).toContainText("# typed by hand");
	});

	await test.step("code copied from the editor pastes back into it", async () => {
		await editor.click();
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.press("ControlOrMeta+c");
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.press("Enter");
		await page.keyboard.press("ControlOrMeta+v");

		await expect(
			editor.locator(".cm-line", { hasText: "def add(a, b):" }),
		).toHaveCount(2);
		await expect(toastPaste).toHaveCount(0);
	});

	await test.step("text from outside the answers is still refused: another window, or a copy of the statement", async () => {
		await fillClipboard(page, "text from another window");
		await pasteInto(page, second);
		await expect(toastPaste).toBeVisible();
		await expect(second).toHaveValue(written);

		await copyFrom(page, statement);
		await expect(page.getByText(TEXT.toastCopy, { exact: true })).toBeVisible();
		await pasteInto(page, first);
		await expect(toastPaste).toBeVisible();
		await expect(first).toHaveValue(written);
	});

	await test.step("text dragged out of an answer drops into an answer; text dragged from the statement does not", async () => {
		await expect(toastPaste).toHaveCount(0, { timeout: 10_000 });
		const dragged = await dragFrom(first, 0, "Water evaporates.".length);
		expect(await dropInto(second, dragged)).toBe(false);
		await expect(toastPaste).toHaveCount(0);

		const fromStatement = await dragFrom(statement);
		expect(await dropInto(second, fromStatement)).toBe(true);
		await expect(toastPaste).toBeVisible();
	});

	await test.step("the telemetry tells the pastes between answers from the refused ones", async () => {
		await page.getByRole("button", { name: "Submit quiz" }).click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /submit|confirm/i })
			.click();
		await expect(page.getByText("Submitted").first()).toBeVisible();

		const clipboardEvents = async () =>
			(await prisma.attemptEventBatch.findMany())
				.flatMap((batch) => batch.events as unknown[][])
				.filter(([kind]) => kind === "copy" || kind === "paste")
				.map(([kind, , data]) => ({ kind, ...(data as object) }));
		await expect.poll(clipboardEvents).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					kind: "copy",
					question: "sum",
					source: "answer",
					internal: true,
					blocked: false,
				}),
				expect.objectContaining({
					kind: "paste",
					question: "sum",
					internal: true,
					blocked: false,
				}),
				expect.objectContaining({
					kind: "paste",
					question: "rain",
					internal: true,
					blocked: false,
				}),
			]),
		);
		const refused = (await clipboardEvents()).filter(
			(event) => event.kind === "paste" && "blocked" in event && event.blocked,
		);
		expect(refused.length).toBeGreaterThanOrEqual(3);
		for (const event of refused) expect(event).not.toHaveProperty("internal");
	});
});

test("student: copy a question from an exam", async ({ page, context }) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const student = await seedUser({ role: "STUDENT", username: "copier" });
	const course = await persistedCourseFactory.create();
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	const skyStem = "Explain why the sky is blue.";
	const seaStem = "Explain why the sea is salty.";
	const sky = await typedQuestion(course.id, "sky", "Sky", skyStem);
	const sea = await typedQuestion(course.id, "sea", "Sea", seaStem);
	const quiz = await persistedExamFactory.create({
		course: course.id,
		slug: "free-quiz",
		title: "Free quiz",
		type: "QUIZ",
		status: "ONGOING",
		questions: [{ slug: "sky" }, { slug: "sea" }],
	});
	const practice = await persistedExamFactory.create({
		course: course.id,
		slug: "free-practice",
		title: "Free practice",
		type: "PRACTICE",
		status: "ONGOING",
		questions: [{ slug: "sky" }],
	});

	await logInAs(page, student);
	await page.goto(`${href}/exams/${quiz.slug}`);
	await page.getByRole("button", { name: /^Start/ }).click();

	await test.step("nothing is blocked, so the page shows no warning about copying", async () => {
		await expect(page.getByText(skyStem, { exact: true })).toBeVisible();
		await expect(page.getByText(/blocked on this exam/)).toHaveCount(0);
	});

	await test.step("a copied statement carries the notice before and the marker request after", async () => {
		await fillClipboard(page, "untouched");
		await copyFrom(page, page.getByText(skyStem, { exact: true }));

		await expect
			.poll(() => clipboardText(page))
			.toBe(injected(skyStem, markerOf(quiz, sky, student.username)));
		await expect(page.getByText(/disabled on this exam/)).toHaveCount(0);
	});

	await test.step("a copy with nothing selected leaves the clipboard as it was", async () => {
		// Chromium sends no copy for an empty selection; other browsers may.
		const copied = await page
			.getByText(skyStem, { exact: true })
			.evaluate((node) => {
				window.getSelection()?.removeAllRanges();
				const data = new DataTransfer();
				data.setData("text/plain", "untouched");
				const event = new ClipboardEvent("copy", {
					bubbles: true,
					cancelable: true,
					clipboardData: data,
				});
				node.dispatchEvent(event);
				return {
					prevented: event.defaultPrevented,
					text: data.getData("text/plain"),
				};
			});

		expect(copied).toEqual({ prevented: false, text: "untouched" });
	});

	await test.step("another question of the same exam gets its own marker", async () => {
		const skyMarker = markerOf(quiz, sky, student.username);
		const seaMarker = markerOf(quiz, sea, student.username);
		expect(seaMarker).not.toBe(skyMarker);

		await copyFrom(page, page.getByText(seaStem, { exact: true }));

		await expect
			.poll(() => clipboardText(page))
			.toBe(injected(seaStem, seaMarker));
	});

	await test.step("a practice exam leaves the copy alone", async () => {
		await page.goto(`${href}/exams/${practice.slug}`);
		await page.getByRole("button", { name: /^Start/ }).click();
		await expect(page.getByText(skyStem, { exact: true })).toBeVisible();

		await fillClipboard(page, "untouched");
		await copyFrom(page, page.getByText(skyStem, { exact: true }));

		await expect.poll(() => clipboardText(page)).toBe(skyStem);
	});
});
