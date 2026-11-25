import { expect, test } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import { checkJson } from "@/commands/check-json";
import { NotAllowed } from "@/core/error";
import { db } from "@/db";
import { prisma } from "@/db/client";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedQuestionFactory } from "@/fixtures/question.factory";
import { persistedUserFactory } from "@/fixtures/user.factory";
import { LEGACY, type LegacyVersion } from "./legacy-questions";
import { openSeededDatabase } from "./seed-support";
import { resetDatabase } from "./stories/helpers";

// `manage check-json`: every row of every Json column against the shape the
// code stores in it, failing rows by table, column and id, exit 1 on any.

/// Creates an essay question, then overwrites its stored version with
/// `legacy`, as a database written by 0.2 holds it. Returns the version id.
async function legacyQuestion(
	courseId: number,
	slug: string,
	legacy: LegacyVersion,
): Promise<number> {
	const question = await persistedQuestionFactory.create(
		{ course: courseId as never, slug },
		{ transient: { type: "essay" } },
	);
	const row = await prisma.questionData.findFirstOrThrow({
		where: { refId: question.id },
	});
	await prisma.questionData.update({
		where: { id: row.id },
		data: {
			publicPayload: legacy.publicPayload,
			privatePayload: legacy.privatePayload,
		},
	});
	return row.id;
}

test("the seeded database passes", async () => {
	const seeded = openSeededDatabase();
	try {
		const result = await checkJson({ ...FULL_ACCESS, tx: seeded.prisma });

		expect(result.output).toContain("Every Json column is valid.");
		expect(result.exitCode).toBe(0);
	} finally {
		await seeded.close();
	}
});

test.describe("on the worker's database", () => {
	test.beforeEach(resetDatabase);

	test("0.2 versions are reported by column and id and fail the command, then pass after the upgrade", async () => {
		const course = await persistedCourseFactory.create();
		const ids = [
			await legacyQuestion(course.id, "mc", LEGACY.multipleChoice),
			await legacyQuestion(course.id, "essay", LEGACY.essay),
			await legacyQuestion(course.id, "fill", LEGACY.fillIn),
		];
		await persistedQuestionFactory.create(
			{ course: course.id as never, slug: "current" },
			{ transient: { type: "essay" } },
		);

		const report = await db.jsonColumn.check({}, FULL_ACCESS);
		const before = await checkJson(FULL_ACCESS);

		const privateIds = report.failures
			.filter((f) => f.column === "QuestionData.privatePayload")
			.map((f) => f.id);
		expect(privateIds).toEqual(ids);
		expect(
			report.failures.every((f) => f.column.startsWith("QuestionData.")),
		).toBe(true);
		expect(before.exitCode).toBe(1);
		for (const id of ids) {
			expect(before.output).toContain(`QuestionData.privatePayload #${id}: `);
		}

		await db.question.upgradeLegacyVersions({}, FULL_ACCESS);
		const after = await checkJson(FULL_ACCESS);

		expect(after.exitCode).toBe(0);
		expect(after.output).toContain("Every Json column is valid.");
	});

	test("rows are read in batches and past the list limit only counted", async () => {
		const course = await persistedCourseFactory.create();
		const ids: number[] = [];
		for (let i = 0; i < 5; i++) {
			ids.push(await legacyQuestion(course.id, `q${i}`, LEGACY.essay));
		}

		const report = await db.jsonColumn.check(
			{ batchSize: 2, listLimit: 3 },
			FULL_ACCESS,
		);

		const counts = report.columns.find(
			(c) => c.column === "QuestionData.privatePayload",
		);
		expect(counts).toEqual({
			column: "QuestionData.privatePayload",
			rows: 5,
			failed: 5,
		});
		expect(
			report.failures
				.filter((f) => f.column === "QuestionData.privatePayload")
				.map((f) => f.id),
		).toEqual(ids.slice(0, 3));
	});

	test("only the system may run the check", async () => {
		const instructor = await persistedUserFactory.create({
			role: "INSTRUCTOR",
		});

		await expect(
			db.jsonColumn.check({}, { actor: instructor }),
		).rejects.toThrow(NotAllowed);
	});
});
