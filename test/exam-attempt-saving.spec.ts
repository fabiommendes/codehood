import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedExamFactory } from "@/fixtures/exam.factory";
import type { QuestionDocument } from "@/mdq";
import {
	capitalShortAnswer,
	idempotenceEssay,
	waterNumeric,
} from "@/mdq/fixtures";
import { courseHref } from "@/urls";
import { expect, type Page, test } from "./fixtures";
import { savedAnswer } from "./stories/clipboard-support";
import { logInAs, seedUser } from "./stories/helpers";

/**
 * When the exam page sends a student's answers: a typed answer waits for a
 * pause, whatever it holds, and only the Clear button empties it at once.
 *
 * Each test builds its own course, student and open exam.
 */

/// An open exam with one numeric question, and an enrolled student signed in on its page.
async function numericExam(page: Page, username: string) {
	const student = await seedUser({ role: "STUDENT", username });
	const course = await persistedCourseFactory.create();
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	await db.question.create(
		{
			status: "PUBLISHED",
			version: "1",
			course: course.id,
			slug: "water",
			question: waterNumeric,
		},
		FULL_ACCESS,
	);
	const exam = await persistedExamFactory.create({
		course: course.id,
		slug: "numeric-quiz",
		title: "Numeric quiz",
		type: "QUIZ",
		status: "ONGOING",
		questions: [{ slug: "water" }],
	});
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	await logInAs(page, student);
	await page.goto(`${href}/exams/${exam.slug}`);
	await page.getByRole("button", { name: /^Start/ }).click();
	const saved = () =>
		savedAnswer(course.id, exam.slug, student.username, "water");
	return { saved };
}

/// The payloads of the answer saves the page sends, in order.
function sentPayloads(page: Page): unknown[] {
	const sent: unknown[] = [];
	page.on("request", (request) => {
		if (request.method() !== "POST") return;
		if (!request.url().includes("/_actions/exam.answer")) return;
		sent.push((request.postDataJSON() as { payload?: unknown }).payload);
	});
	return sent;
}

test("exam page: a numeric box emptied on the way to another number never saves the answer as null", async ({
	page,
}) => {
	const { saved } = await numericExam(page, "numeric-typist");
	const box = page.getByRole("textbox");
	await box.fill("12");
	await expect.poll(saved).toBe("12");
	const sent = sentPayloads(page);

	// Two backspaces and a digit in one task, so no timer runs in between.
	await box.evaluate((input: HTMLInputElement) => {
		for (const value of ["1", "", "7"]) {
			input.value = value;
			input.dispatchEvent(new InputEvent("input", { bubbles: true }));
		}
	});

	await expect.poll(saved).toBe("7");
	expect(sent).not.toContain(null);
});

test("exam page: Clear empties a numeric answer at once", async ({ page }) => {
	const { saved } = await numericExam(page, "numeric-clearer");
	const box = page.getByRole("textbox");
	await box.fill("12");
	await expect.poll(saved).toBe("12");
	const sent = sentPayloads(page);

	await page.getByRole("button", { name: "Clear answer" }).click();

	await expect(box).toHaveValue("");
	await expect.poll(() => sent).toEqual([null]);
	await expect.poll(saved).toBeNull();
});

/// An open exam with the given questions, the student signed in and the attempt started.
async function startedExam(
	page: Page,
	username: string,
	questions: Record<string, QuestionDocument>,
) {
	const student = await seedUser({ role: "STUDENT", username });
	const course = await persistedCourseFactory.create();
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	for (const [slug, question] of Object.entries(questions)) {
		await db.question.create(
			{ status: "PUBLISHED", version: "1", course: course.id, slug, question },
			FULL_ACCESS,
		);
	}
	const exam = await persistedExamFactory.create({
		course: course.id,
		slug: "typed-quiz",
		title: "Typed quiz",
		type: "QUIZ",
		status: "ONGOING",
		questions: Object.keys(questions).map((slug) => ({ slug })),
	});
	const url = `${courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	})}/exams/${exam.slug}`;
	await logInAs(page, student);
	await page.goto(url);
	await page.getByRole("button", { name: /^Start/ }).click();
	await expect(page.getByRole("button", { name: "Submit quiz" })).toBeVisible();
	const saved = (slug: string) =>
		savedAnswer(course.id, exam.slug, student.username, slug);
	return { url, saved };
}

test("exam page: text typed before the island hydrates is saved once it does", async ({
	page,
}) => {
	const { url, saved } = await startedExam(page, "early-typist", {
		essay: idempotenceEssay,
		short: capitalShortAnswer,
		number: waterNumeric,
	});
	// Holds the island's scripts, so the boxes are server markup while typed in.
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route("**/_astro/**/*.js", async (route) => {
		await held;
		await route.continue();
	});
	await page.goto(url, { waitUntil: "commit" });
	const box = (n: number) =>
		page.getByRole("region", { name: `Question ${n}` }).getByRole("textbox");
	await box(1).fill("Same effect when repeated.");
	await box(2).fill("Brasília");
	await box(3).fill("1000");

	release();
	await page.waitForFunction(
		() => document.querySelector("astro-island[ssr]") === null,
	);

	await expect.poll(() => saved("essay")).toBe("Same effect when repeated.");
	await expect.poll(() => saved("short")).toBe("Brasília");
	await expect.poll(() => saved("number")).toBe("1000");
	await expect(box(1)).toHaveValue("Same effect when repeated.");
	await expect(box(2)).toHaveValue("Brasília");
	await expect(box(3)).toHaveValue("1000");
});
