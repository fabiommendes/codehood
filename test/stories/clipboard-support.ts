/**
 * Arrangement and browser helpers for the stories about copying, pasting and
 * the telemetry of an attempt.
 *
 * Texts the screens must show are collected in {@link TEXT}, so a story and
 * the screen it drives agree in one place.
 */
import type { Locator, Page } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import type { AttemptEventTuple } from "@/core/schemas/attempt-event";
import { db, type Exam, type schema } from "@/db";
import { prisma } from "@/db/client";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedExamFactory } from "@/fixtures/exam.factory";
import { capitalShortAnswerManual } from "@/mdq/fixtures";
import { copyWarnings } from "@/services/clipboard";
import { copyMarker } from "@/services/copy-marker";
import { courseHref } from "@/urls";
import { seedUser } from "./helpers";

/// Visible texts the screens of this feature carry, in the English build the tests run against.
export const TEXT = {
	/// The notice on top of an exam the student is answering.
	noticeBoth: "Copying and pasting are blocked on this exam.",
	noticeCopy: "Copying is blocked on this exam.",
	noticePaste: "Pasting is blocked on this exam.",
	/// The toasts that follow a refused action.
	toastCopy: "Copying is disabled on this exam",
	toastPaste: "Pasting is disabled on this exam",
	/// The alerts of an answer, on the attempt and on the grading page.
	alertWeak: "Answer contains the warning copied from the statement",
	alertMarker: (marker: string) =>
		`Answer contains the copy marker (${marker})`,
	/// The telemetry block of an attempt.
	telemetryOff: "Telemetry not collected",
} as const;

/**
 * Creates a manually graded short-answer question of the course.
 *
 * The slug is the id of the question document, so it is unique per course.
 */
export async function typedQuestion(
	course: schema.CourseId,
	slug: string,
	title: string,
	stem: string,
) {
	return db.question.create(
		{
			course,
			slug,
			status: "PUBLISHED",
			version: "1",
			question: { ...capitalShortAnswerManual, id: slug, title, stem },
		},
		FULL_ACCESS,
	);
}

/// The marker the page puts after a statement copied by `username` from this question of this exam.
export function markerOf(
	exam: Pick<Exam, "id">,
	question: { id: number },
	username: string,
): string {
	return copyMarker({
		examId: exam.id,
		questionId: question.id,
		username,
	});
}

/// What the clipboard holds after a student copies one paragraph of statement from an exam that injects the warnings.
export function injected(stem: string, marker: string): string {
	const { start, end } = copyWarnings(marker);
	return [start, stem, end].join("\n\n");
}

/// The text of the first warning, which is all a blocked copy leaves on the clipboard.
export function startWarning(): string {
	return copyWarnings("0000").start;
}

/// Puts `text` on the real clipboard of the page.
export async function fillClipboard(page: Page, text: string): Promise<void> {
	await page.evaluate((value) => navigator.clipboard.writeText(value), text);
}

/// What the real clipboard of the page holds.
export function clipboardText(page: Page): Promise<string> {
	return page.evaluate(() => navigator.clipboard.readText());
}

/// Selects everything inside `element` and presses the copy shortcut.
export async function copyFrom(page: Page, element: Locator): Promise<void> {
	await element.evaluate((node) => {
		const range = document.createRange();
		range.selectNodeContents(node);
		const selection = window.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
	});
	await page.keyboard.press("ControlOrMeta+c");
}

/// Focuses `field` and presses the paste shortcut.
export async function pasteInto(page: Page, field: Locator): Promise<void> {
	await field.focus();
	await page.keyboard.press("ControlOrMeta+v");
}

/**
 * Starts a drag of the text selected in `field`, the way the browser does when the student drags a selection.
 *
 * Selects `start` to `end` of a text box, or everything inside any other element, and returns the dragged text.
 * The browser fills the drag with the selection, which the page reads while the event bubbles.
 */
export async function dragFrom(
	field: Locator,
	start = 0,
	end?: number,
): Promise<string> {
	return field.evaluate(
		(node, [from, to]) => {
			let text: string;
			if (node instanceof HTMLTextAreaElement) {
				node.focus();
				node.setSelectionRange(from, to ?? node.value.length);
				text = node.value.slice(from, to ?? node.value.length);
			} else {
				const range = document.createRange();
				range.selectNodeContents(node);
				const selection = window.getSelection();
				selection?.removeAllRanges();
				selection?.addRange(range);
				text = selection?.toString() ?? "";
			}
			const data = new DataTransfer();
			data.setData("text/plain", text);
			node.dispatchEvent(
				new DragEvent("dragstart", {
					bubbles: true,
					cancelable: true,
					dataTransfer: data,
				}),
			);
			return text;
		},
		[start, end] as const,
	);
}

/// Drops `text` on `field` the way a drag from another window does, with no clipboard involved; true when the page cancelled the drop.
export async function dropInto(field: Locator, text: string): Promise<boolean> {
	return field.evaluate((node, value) => {
		const data = new DataTransfer();
		data.setData("text/plain", value);
		const box = node.getBoundingClientRect();
		const init = {
			bubbles: true,
			cancelable: true,
			dataTransfer: data,
			clientX: box.left + 4,
			clientY: box.top + 4,
		};
		let prevented = false;
		for (const type of ["dragenter", "dragover", "drop"]) {
			const event = new DragEvent(type, init);
			node.dispatchEvent(event);
			if (type === "drop") prevented = event.defaultPrevented;
		}
		return prevented;
	}, text);
}

/// The last answer the student saved to `question`, or `null`.
export async function savedAnswer(
	course: schema.CourseId,
	exam: string,
	username: string,
	question: string,
): Promise<unknown> {
	const [attempt] = await db.response.findMany(
		{ course, exam, author: username },
		FULL_ACCESS,
	);
	const asked = await db.question.findOne(
		{ course, slug: question },
		FULL_ACCESS,
	);
	return (
		attempt?.submissions
			.filter((entry) => entry.questionId === asked?.id)
			.at(-1)?.payload ?? null
	);
}

/// A course of a fresh instructor, with the segments its pages live under.
export async function courseOf(instructor: string) {
	const course = await persistedCourseFactory.create({ instructor });
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	return { course, href };
}

/// What one student does on an exam: the answers they leave and what their browser reported.
export interface Sitting {
	username: string;
	/// Answer text by question slug.
	answers: Record<string, string>;
	/// Attempt events, sent as one batch from one page load.
	events?: readonly AttemptEventTuple[];
}

/**
 * Has the student answer the exam, send the events of their page and finish the attempt.
 *
 * The exam must be open and the student enrolled. The events go through the
 * service the page uses, so they reach the attempt the way a browser's do.
 */
export async function sit(
	course: schema.CourseId,
	exam: string,
	sitting: Sitting,
): Promise<void> {
	const actor = await db.user.findOne(
		{ username: sitting.username },
		FULL_ACCESS,
	);
	if (!actor) throw new Error(`no user ${sitting.username}`);
	let attempt = "";
	for (const [question, payload] of Object.entries(sitting.answers)) {
		const response = await db.response.submit(
			{ course, exam, question, payload },
			{ actor },
		);
		attempt = response.publicId;
	}
	if (sitting.events) {
		await db.answerEdit.append(
			{
				course,
				exam,
				attempt,
				fields: [],
				pageId: `page-${sitting.username}`,
				sentPerfMs: 90_000,
				sentWallMs: Date.now(),
				events: {
					version: 1,
					batchId: `events-${sitting.username}`,
					events: [...sitting.events],
				},
			},
			{ actor },
		);
	}
	await db.response.finish({ course, exam }, { actor });
}

/// Enrolls a new student with a display name.
export async function enrolled(
	course: schema.CourseId,
	username: string,
	name: string,
) {
	const student = await seedUser({ role: "STUDENT", username, name });
	await db.enrollment.create({ course, username }, FULL_ACCESS);
	return student;
}

/// Opens an exam of the course, with the questions, for the stories to fill and close.
export function openExam(
	course: schema.CourseId,
	slug: string,
	title: string,
	questions: readonly string[],
) {
	return persistedExamFactory.create({
		course,
		slug,
		title,
		type: "EXAM",
		status: "ONGOING",
		questions: questions.map((question) => ({ slug: question })),
	});
}

/// Closes the exam for the class, as the clock does once the window is over.
export async function closeExam(exam: Pick<Exam, "id">): Promise<void> {
	await prisma.exam.update({
		where: { id: exam.id },
		data: { status: "COMPLETED" },
	});
}
