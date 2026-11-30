import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedExamFactory } from "@/fixtures/exam.factory";
import type { QuestionDocument } from "@/mdq";
import {
	brasiliaFillIn,
	capitalShortAnswer,
	fibonacciOrdering,
	idempotenceEssay,
	primesSelection,
	protocolsTrueFalse,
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

/// The ways a pending answer leaves for the server without another keystroke.
const departures: Record<string, (page: Page) => Promise<void>> = {
	"the save interval runs out": (page) => page.waitForTimeout(1500),
	"the student leaves the box": (page) => page.getByRole("textbox").blur(),
	"the page is hidden and closed": (page) =>
		page.evaluate(() => {
			Object.defineProperty(document, "visibilityState", {
				configurable: true,
				get: () => "hidden",
			});
			document.dispatchEvent(new Event("visibilitychange"));
			window.dispatchEvent(new Event("pagehide"));
		}),
};

for (const [departure, leave] of Object.entries(departures)) {
	test(`exam page: a numeric box that holds no number yet keeps the saved answer when ${departure}`, async ({
		page,
	}) => {
		const { saved } = await numericExam(
			page,
			`half-typed-${Object.keys(departures).indexOf(departure)}`,
		);
		const box = page.getByRole("textbox");
		await box.fill("12");
		await expect.poll(saved).toBe("12");
		const sent = sentPayloads(page);

		// Emptied and a minus sign, on the way to -5, in one task.
		await box.evaluate((input: HTMLInputElement) => {
			for (const value of ["", "-"]) {
				input.value = value;
				input.dispatchEvent(new InputEvent("input", { bubbles: true }));
			}
		});
		await leave(page);
		await expect(box).toHaveValue("-");
		expect(await saved()).toBe("12");

		// Saves run in order, so a null sent before would be listed first.
		await box.press("End");
		await box.pressSequentially("5");
		await box.blur();
		await expect.poll(saved).toBe("-5");
		expect(sent).not.toContain(null);
	});
}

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

test("exam page: an answer of every typed and objective kind is saved and comes back after a reload", async ({
	page,
}) => {
	const { saved } = await startedExam(page, "every-kind", {
		selection: primesSelection,
		truefalse: protocolsTrueFalse,
		fill: brasiliaFillIn,
		order: fibonacciOrdering,
		essay: idempotenceEssay,
		number: waterNumeric,
	});
	const question = (n: number) =>
		page.getByRole("region", { name: `Question ${n}` });
	const primes = (name: string) =>
		question(1).getByRole("checkbox", { name, exact: true });
	const statement = (name: string) =>
		question(2).getByRole("checkbox", { name });
	const capital = question(3).getByRole("combobox", { name: "Blank 1 of 3" });
	const size = question(3).getByRole("textbox", { name: /Blank 2 of 3/ });
	const river = question(3).getByRole("textbox", { name: "Blank 3 of 3" });
	const lines = question(4).getByRole("list", { name: "Your answer" });
	const essay = question(5).getByRole("textbox");
	const number = question(6).getByRole("textbox");

	await primes("2").check();
	await primes("3").check();
	await primes("5").check();
	await statement("TCP guarantees ordered delivery.").click();
	await statement("UDP guarantees delivery.").click();
	await statement("UDP guarantees delivery.").click();
	await capital.click();
	await page.getByRole("option", { name: "Brasília" }).click();
	await size.fill("2800000");
	await river.fill("Central");
	await question(4).getByRole("button", { name: "Leave out: x = y" }).click();
	await question(4).getByRole("button", { name: "Indent: print(x)" }).click();
	await essay.fill("Same effect when repeated.");
	await number.fill("1000");

	// Each answer as mdq stores it; the lines come in the order shown, which is shuffled.
	await expect.poll(() => saved("selection")).toEqual(["two", "three", "five"]);
	await expect
		.poll(() => saved("truefalse"))
		.toEqual({ "tcp-order": true, "udp-guarantee": false });
	await expect
		.poll(() => saved("fill"))
		.toEqual({ capital: "brasilia", size: "2800000", river: "Central" });
	await expect.poll(() => saved("order")).toContainEqual([1, "print(x)"]);
	expect(await saved("order")).toHaveLength(4);
	await expect.poll(() => saved("essay")).toBe("Same effect when repeated.");
	await expect.poll(() => saved("number")).toBe("1000");
	const order = await lines.ariaSnapshot();

	await page.reload();

	for (const prime of ["2", "3", "5"])
		await expect(primes(prime)).toBeChecked();
	await expect(primes("4")).not.toBeChecked();
	await expect(statement("TCP guarantees ordered delivery.")).toHaveAttribute(
		"aria-checked",
		"true",
	);
	await expect(statement("UDP guarantees delivery.")).toHaveAttribute(
		"aria-checked",
		"false",
	);
	await expect(capital).toHaveText(/Brasília/);
	await expect(size).toHaveValue("2800000");
	await expect(river).toHaveValue("Central");
	await expect(lines).toMatchAriaSnapshot(order);
	await expect(lines.getByText("x = y", { exact: true })).toHaveCount(0);
	await expect(essay).toHaveValue("Same effect when repeated.");
	await expect(number).toHaveValue("1000");
});
