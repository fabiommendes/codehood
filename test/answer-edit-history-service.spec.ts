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
import { toServerTime } from "@/services/answer-edits/clock";
import {
	segmentAnswerEdits,
	timeOfClock,
} from "@/services/answer-edits/segments";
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
		if (!field) throw new Error("No stored field");
		const stored = await prisma.answerEditBatch.findMany({
			where: { fieldId: field.id },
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
			{
				reason: "input-lost",
				receivedAt: GAPPED_AT.marker,
				serverMs: GAPPED_AT.marker.getTime(),
			},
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

	test("lists the questions of the attempt that have a history, in exam order", async () => {
		const world = await makeWorld();
		expect((await historyOf(world)).recorded).toEqual([]);
		await seedNormalHistory(world);
		const result = await historyOf(world, { question: world.slugs.code });
		expect(result.state).toBe("none");
		expect(result.recorded).toEqual([world.slugs.text]);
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

test.describe("the server clock", () => {
	test("old batches map to the server clock approximately, keyed by session", async () => {
		const world = await makeWorld();
		await seedNormalHistory(world);
		const result = await historyOf(world);
		expect(result.batches.map((b) => b.clockKey)).toEqual(["s1", "s1"]);
		expect(result.clock.segments).toHaveLength(1);
		expect(result.clock.segments[0]).toMatchObject({
			key: "s1",
			precision: "approximate",
		});
	});

	test("stamped batches map exactly, keyed by page, and the markers get a server time", async () => {
		const world = await makeWorld();
		await seedGappedHistory(world);
		const field = await storedField(world, world.slugs.text);
		if (!field) throw new Error("No stored field");
		// The page sent the first batch at its clock 5000 and the server saw it at GAPPED_AT.typed.
		await prisma.answerEditBatch.updateMany({
			where: { fieldId: field.id, batchId: "gap-1" },
			data: { pageId: "p1", sentPerfMs: 5000 },
		});
		await prisma.answerEditGap.updateMany({
			where: { fieldId: field.id },
			data: { pageId: "p1", sentPerfMs: 65_000 },
		});

		const result = await historyOf(world);

		expect(result.batches[0]?.clockKey).toBe("p1");
		const offset = GAPPED_AT.typed.getTime() - 5000;
		expect(toServerTime(result.clock, "p1", 5000)).toMatchObject({
			serverMs: GAPPED_AT.typed.getTime(),
			precision: "exact",
		});
		// The marker reached the server later than the offset predicts, so the offset stays.
		expect(result.markers[0]?.serverMs).toBe(offset + 65_000);
	});

	test("a marker with no time axis keeps its arrival as its server time", async () => {
		const world = await makeWorld();
		await seedGappedHistory(world);
		const result = await historyOf(world);
		expect(result.markers[0]?.serverMs).toBe(GAPPED_AT.marker.getTime());
	});

	test("the segments read their times through the clock", async () => {
		const world = await makeWorld();
		await seedGappedHistory(world);
		const field = await storedField(world, world.slugs.text);
		if (!field) throw new Error("No stored field");
		await prisma.answerEditBatch.updateMany({
			where: { fieldId: field.id, batchId: "gap-1" },
			data: { pageId: "p1", sentPerfMs: 5000 },
		});
		const result = await historyOf(world);
		const [first] = segmentAnswerEdits({
			...result,
			anchorText: result.field?.text ?? null,
			incomplete: false,
			timeOf: timeOfClock(result.clock),
		}).segments;
		expect(first?.type === "edits" && first.start?.precision).toBe("exact");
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
