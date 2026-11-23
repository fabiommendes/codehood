/**
 * What the dev seed (`src/db/bootstrap.ts`) holds for the edit history (RFC
 * `dev/rfc/historico-de-edicao-de-respostas-abertas.md`). It reads the
 * seeded database `test/run.ts` prepares, from a private copy of it (see
 * `beforeAll`), and looks only at the courses of the seeded instructors.
 *
 * The spec names no slugs, so each situation is found by what it is, not by
 * where it lives.
 */
import { expect, test } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import type { PrismaClient } from "@/db/client";
import {
	segmentAnswerEdits,
	timeOfClock,
} from "@/services/answer-edits/segments";
import {
	openSeededDatabase,
	type SeededDatabase,
	seededCourses,
} from "./seed-support";

let seeded: SeededDatabase;
let prisma: PrismaClient;

test.beforeAll(() => {
	seeded = openSeededDatabase();
	prisma = seeded.prisma;
});

test.afterAll(() => seeded.close());

/// Every attempt of the seeded courses that has a history, with its exam.
function seededHistories() {
	return prisma.answerEditHistory.findMany({
		where: { response: { exam: { course: seededCourses } } },
		include: {
			response: { include: { exam: { include: { course: true } } } },
			fields: { include: { batches: true, gaps: true } },
		},
	});
}

/// The summary the instructor reads of one seeded history.
async function summaryOfHistory(
	history: Awaited<ReturnType<typeof seededHistories>>[number],
) {
	const { exam } = history.response;
	const summary = await db.answerEdit.summary(
		{
			course: exam.course.id,
			exam: exam.slug,
			author: history.response.authorId,
		},
		{ ...FULL_ACCESS, tx: prisma },
	);
	return { history, exam, summary };
}

async function allSummaries() {
	return Promise.all((await seededHistories()).map(summaryOfHistory));
}

test("the seeded database is there", async () => {
	const courses = await prisma.course.count({ where: seededCourses });
	expect(courses).toBeGreaterThan(0);
});

test("R36: some attempt has a normal history with a paste and a large insertion", async () => {
	const found = (await allSummaries()).filter(
		({ exam, summary }) =>
			exam.answerHistory !== false &&
			summary.enabled &&
			summary.questions.some(
				({ summary: s }) =>
					s.state === "complete" &&
					s.pastes.count > 0 &&
					s.largeInsertions.length > 0,
			),
	);
	expect(found.length).toBeGreaterThan(0);
});

test("R36: the exam with histories follows at least two essay questions (text and code)", async () => {
	const exams = (await allSummaries()).filter(({ summary }) =>
		summary.questions.some(({ summary: s }) => s.state !== "none"),
	);
	expect(exams.length).toBeGreaterThan(0);
	expect(exams.some(({ summary }) => summary.questions.length >= 2)).toBe(true);
});

test("an attempt at the Elm exam has a complete history with a paste on its code question", async () => {
	const elm = (await allSummaries()).filter(
		({ exam }) => exam.slug === "test-03",
	);
	const code = elm.flatMap(({ summary }) =>
		summary.questions.filter(({ question }) => question === "elm-soma"),
	);
	expect(
		code.some(
			({ summary }) => summary.state === "complete" && summary.pastes.count > 0,
		),
	).toBe(true);
});

test("R36: some attempt has a gap by rebase", async () => {
	const found = (await allSummaries()).filter(({ summary }) =>
		summary.questions.some(({ summary: s }) =>
			s.gaps.some((gap) => gap.type === "rebase"),
		),
	);
	expect(found.length).toBeGreaterThan(0);
});

test("R36: some attempt has a gap by marker", async () => {
	const found = (await allSummaries()).filter(({ summary }) =>
		summary.questions.some(({ summary: s }) =>
			s.gaps.some((gap) => gap.type === "marker"),
		),
	);
	expect(found.length).toBeGreaterThan(0);
});

test("some attempt has a history that starts from text it did not see", async () => {
	const found = (await allSummaries()).filter(({ summary }) =>
		summary.questions.some(({ summary: s }) =>
			s.gaps.some((gap) => gap.type === "start"),
		),
	);
	expect(found.length).toBeGreaterThan(0);
});

test("some answer has a full wipe, and some a replay on approximate times", async () => {
	const histories = await seededHistories();
	const reads = await Promise.all(
		histories.flatMap((history) =>
			history.fields
				.filter((field) => field.batches.length > 0)
				.map(async (field) => {
					const question = await prisma.questionRef.findUniqueOrThrow({
						where: { id: field.questionId },
					});
					const read = await db.answerEdit.history(
						{
							course: history.response.exam.course.id,
							exam: history.response.exam.slug,
							attempt: history.response.publicId,
							question: question.slug,
						},
						{ ...FULL_ACCESS, tx: prisma },
					);
					return segmentAnswerEdits({
						batches: read.batches,
						markers: read.markers,
						blankText: read.blankText,
						anchorText: read.field?.text ?? null,
						answerText: read.answerText,
						incomplete: read.state === "incomplete",
						timeOf: timeOfClock(read.clock),
					}).segments;
				}),
		),
	);
	expect(
		reads.some((segments) =>
			segments.some((s) => s.type === "edits" && s.derived === "wipe"),
		),
	).toBe(true);
	expect(
		reads.some((segments) =>
			segments.some(
				(s) => s.type === "edits" && s.start?.precision === "approximate",
			),
		),
	).toBe(true);
});

test("R36: some attempt has an incomplete history", async () => {
	const found = (await allSummaries()).filter(({ summary }) =>
		summary.questions.some(({ summary: s }) => s.state === "incomplete"),
	);
	expect(found.length).toBeGreaterThan(0);
});

test("R36: an exam switched off keeps the history recorded before", async () => {
	const found = (await allSummaries()).filter(
		({ exam, summary }) =>
			exam.answerHistory === false &&
			summary.enabled === false &&
			summary.questions.some(
				({ summary: s }) => s.firstAt !== null && s.activeMs > 0,
			),
	);
	expect(found.length).toBeGreaterThan(0);
});

test("R36: a practice exam on the default has an attempt without history", async () => {
	const attempts = await prisma.response.findMany({
		where: {
			exam: { type: "PRACTICE", answerHistory: null, course: seededCourses },
		},
		include: { editHistory: true },
	});
	expect(attempts.length).toBeGreaterThan(0);
	expect(attempts.every((attempt) => attempt.editHistory === null)).toBe(true);
});

test("R36: the batches went through the service, so the totals add up", async () => {
	const histories = await seededHistories();
	expect(histories.length).toBeGreaterThan(0);
	for (const history of histories) {
		const batches = history.fields.flatMap((field) => field.batches);
		const sum = (pick: (batch: (typeof batches)[number]) => number) =>
			batches.reduce((total, batch) => total + pick(batch), 0);
		expect(history.editCount).toBe(sum((b) => b.editCount));
		expect(history.byteCount).toBe(sum((b) => b.byteCount));
		for (const field of history.fields) {
			expect(field.revision).toBe(field.batches.length);
			expect(field.nextSeq).toBe(
				field.batches.reduce((total, batch) => total + batch.editCount, 0),
			);
		}
	}
});
