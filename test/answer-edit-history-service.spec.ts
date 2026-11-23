/**
 * `db.answerEdit.history`: the stored history of one answer, read whole for
 * the replay (RFC `dev/rfc/replay-de-uma-resposta-e-registro-de-suspeitas.md`,
 * "Leitura do histórico"). The edits leave as stored; the segments and the
 * replay run on the reader's side.
 */
import { expect, test } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import { NotAllowed, NotFound } from "@/core/error";
import { db } from "@/db";
import { prisma } from "@/db/client";
import { persistedUserFactory } from "@/fixtures/user.factory";
import { segmentAnswerEdits } from "@/services/answer-edits/segments";
import {
	GAPPED_AT,
	makeWorld,
	NORMAL_FIRST_AT,
	NORMAL_LAST_AT,
	otherAttempt,
	seedGappedHistory,
	seedNormalHistory,
	storedField,
	type World,
} from "./answer-edit-service-support";

function historyOf(
	world: World,
	options: {
		actor?: Parameters<typeof db.answerEdit.history>[1]["actor"];
		attempt?: string;
		question?: string;
	} = {},
) {
	return db.answerEdit.history(
		{
			course: world.course.id,
			exam: world.exam.slug,
			attempt: options.attempt ?? world.attempt.publicId,
			question: options.question ?? world.slugs.text,
		},
		{ actor: options.actor ?? world.instructor },
	);
}

async function failure(call: Promise<unknown>): Promise<unknown> {
	try {
		await call;
		return null;
	} catch (error) {
		return error;
	}
}

test.describe("who may read", () => {
	test("the owner of the course and SYSTEM read", async () => {
		const world = await makeWorld();
		await seedNormalHistory(world);
		expect((await historyOf(world)).state).toBe("complete");
		expect((await historyOf(world, { actor: FULL_ACCESS.actor })).state).toBe(
			"complete",
		);
	});

	test("the author, another student and another instructor may not", async () => {
		const world = await makeWorld();
		await seedNormalHistory(world);
		const student = await persistedUserFactory.create({ role: "STUDENT" });
		const instructor = await persistedUserFactory.create({
			role: "INSTRUCTOR",
		});
		for (const actor of [world.student, student, instructor]) {
			expect(await failure(historyOf(world, { actor }))).toBeInstanceOf(
				NotAllowed,
			);
		}
	});
});

test.describe("what is read", () => {
	test("the batches in revision order, with the edits as stored", async () => {
		const world = await makeWorld();
		const { text } = await seedNormalHistory(world);
		const field = await storedField(world, world.slugs.text);
		const stored = await prisma.answerEditBatch.findMany({
			where: { fieldId: field?.id },
			orderBy: { revision: "asc" },
		});

		const result = await historyOf(world);

		expect(result.question).toBe(world.slugs.text);
		expect(result.author).toBe(world.student.username);
		expect(result.blankText).toBe("");
		expect(result.answerText).toBe(text);
		expect(result.field).toMatchObject({
			text,
			revision: 2,
			incompleteAt: null,
		});
		expect(result.batches.map((b) => b.revision)).toEqual([1, 2]);
		expect(result.batches.map((b) => b.receivedAt)).toEqual([
			NORMAL_FIRST_AT,
			NORMAL_LAST_AT,
		]);
		expect(result.batches.map((b) => b.edits)).toEqual(
			stored.map((b) => b.edits),
		);
		expect(result.batches[0]).toMatchObject({
			batchId: "normal-1",
			sessionId: "s1",
			timeOriginMs: 1000,
			version: 1,
		});
	});

	test("the markers and the base of each batch, enough for the segments", async () => {
		const world = await makeWorld();
		await seedGappedHistory(world);

		const result = await historyOf(world);

		expect(result.markers).toEqual([
			{ reason: "input-lost", receivedAt: GAPPED_AT.marker },
		]);
		expect(result.batches[1]).toMatchObject({
			baseReason: "rebase",
			baseText: "The slow brown fox",
			gapBefore: "The quick brown fox",
		});
		const segments = segmentAnswerEdits({
			...result,
			anchorText: result.field?.text ?? null,
			incomplete: result.state === "incomplete",
			timeOf: () => null,
		}).segments;
		expect(
			segments.map((s) => (s.type === "gap" ? `gap:${s.reason}` : s.kind)),
		).toEqual(["typing", "gap:rebase", "typing", "gap:final"]);
	});

	test("a question with no history reads as none", async () => {
		const world = await makeWorld();
		const result = await historyOf(world, { question: world.slugs.code });
		expect(result).toMatchObject({
			state: "none",
			field: null,
			batches: [],
			markers: [],
			answerText: null,
		});
	});

	test("a reached limit reads as incomplete", async () => {
		const world = await makeWorld();
		await seedNormalHistory(world);
		await prisma.answerEditHistory.update({
			where: { responseId: world.attempt.id },
			data: { incompleteAt: new Date() },
		});
		expect((await historyOf(world)).state).toBe("incomplete");
	});

	test("the attempt is the one named, not the author's first", async () => {
		const world = await makeWorld();
		await seedNormalHistory(world);
		const other = await otherAttempt(world);
		const result = await historyOf(world, {
			attempt: other.attempt.publicId,
		});
		expect(result.author).toBe(other.student.username);
		expect(result.state).toBe("none");
	});
});

test.describe("what is not found", () => {
	test("an attempt that does not exist, or belongs to another exam", async () => {
		const world = await makeWorld();
		const elsewhere = await makeWorld();
		expect(
			await failure(historyOf(world, { attempt: "no-such-attempt" })),
		).toBeInstanceOf(NotFound);
		expect(
			await failure(historyOf(world, { attempt: elsewhere.attempt.publicId })),
		).toBeInstanceOf(NotFound);
	});

	test("a question the exam does not carry, or one with no history field", async () => {
		const world = await makeWorld();
		for (const question of [world.slugs.outside, world.slugs.choice]) {
			expect(await failure(historyOf(world, { question }))).toBeInstanceOf(
				NotFound,
			);
		}
	});
});
