/**
 * `serverClockOf` (`src/db/services/answer-edit.service.ts`): the clock of an
 * attempt, read from the batches and gaps its history holds.
 */
import { expect, test } from "@playwright/test";
import { prisma } from "@/db/client";
import { serverClockOf } from "@/db/services/answer-edit.service";
import { toServerTime } from "@/services/answer-edits/clock";
import {
	appendBatch,
	eventBatch,
	historyOf,
	makeWorld,
	sendEvents,
	sendFrom,
	stampBatch,
	stampEvents,
	stampGap,
	type World,
} from "./answer-edit-service-support";

const BASE = Date.UTC(2026, 2, 1, 10, 0, 0);

/// What a browser sends at `perf` on its page clock, when its wall clock agrees with `BASE`.
function envelope(pageId: string, perf: number) {
	return { pageId, sentPerfMs: perf, sentWallMs: BASE + perf };
}

async function clockOf(world: World) {
	const history = await historyOf(world);
	if (!history) throw new Error("Expected a history");
	return prisma.$transaction((tx) => serverClockOf(tx, history.id));
}

test.describe("R8: serverClockOf", () => {
	test("batches and gaps of the attempt build one clock; the fastest request of a page sets its offset", async () => {
		const world = await makeWorld();
		await sendFrom(world, envelope("page-A", 1000), [
			{
				question: world.slugs.text,
				field: "answer",
				batch: appendBatch("", "ab", { batchId: "new-1" }),
			},
		]);
		await sendFrom(world, envelope("page-A", 5000), [
			{
				question: world.slugs.text,
				field: "answer",
				gaps: [{ reason: "storage lost", id: "marker-1" }],
			},
		]);
		// The batch took 400 ms to arrive, the marker 30 ms.
		await stampBatch(world, "new-1", new Date(BASE + 1000 + 400));
		await stampGap(world, "marker-1", new Date(BASE + 5000 + 30));

		const clock = await clockOf(world);

		expect(clock.version).toBe(1);
		const segments = clock.segments.filter((s) => s.key === "page-A");
		expect(segments).toHaveLength(1);
		expect(segments[0]).toMatchObject({
			offsetMs: BASE + 30,
			precision: "exact",
			maxErrorMs: 0,
			fromPerfMs: 1000,
			toPerfMs: 5000,
		});
		expect(toServerTime(clock, "page-A", 2000)?.serverMs).toBe(BASE + 2030);
	});

	test("a batch from before the time axis is approximate, keyed by its session", async () => {
		const world = await makeWorld();
		await sendFrom(world, envelope("page-A", 1000), [
			{
				question: world.slugs.text,
				field: "answer",
				batch: appendBatch("", "ab", {
					batchId: "new-1",
					sessionId: "new-session",
				}),
			},
		]);
		await sendFrom(world, {}, [
			{
				question: world.slugs.text,
				field: "answer",
				batch: appendBatch("ab", "c", {
					batchId: "old-2",
					sessionId: "old-session",
					baseRevision: 1,
					firstSeq: 2,
					timeOriginMs: 20_000,
				}),
			},
		]);
		await stampBatch(world, "new-1", new Date(BASE + 1050));
		// The only edit runs from 20000 to 20001 on the page clock.
		await stampBatch(world, "old-2", new Date(BASE + 30_000));

		const clock = await clockOf(world);

		const exact = clock.segments.filter((s) => s.key === "page-A");
		const approximate = clock.segments.filter((s) => s.key === "old-session");
		expect(exact).toHaveLength(1);
		expect(exact[0]?.precision).toBe("exact");
		expect(approximate).toHaveLength(1);
		expect(approximate[0]).toMatchObject({
			offsetMs: BASE + 30_000 - 20_001,
			precision: "approximate",
			maxErrorMs: 65_000,
		});
		expect(clock.segments.some((s) => s.key === "new-session")).toBe(false);
	});

	test("the text and the code essay of one page share a single segment", async () => {
		const world = await makeWorld();
		await sendFrom(world, envelope("page-A", 1000), [
			{
				question: world.slugs.text,
				field: "answer",
				batch: appendBatch("", "prose", { batchId: "text-1" }),
			},
			{
				question: world.slugs.code,
				field: "answer",
				batch: appendBatch("", "let x", { batchId: "code-1" }),
			},
		]);
		await sendFrom(world, envelope("page-A", 3000), [
			{
				question: world.slugs.code,
				field: "answer",
				batch: appendBatch("let x", ";", {
					batchId: "code-2",
					baseRevision: 1,
					firstSeq: 5,
				}),
			},
		]);

		const clock = await clockOf(world);

		const segments = clock.segments.filter((s) => s.key === "page-A");
		expect(segments).toHaveLength(1);
		expect(segments[0]).toMatchObject({ fromPerfMs: 1000, toPerfMs: 3000 });
	});

	test("an attempt whose requests never carried a pageId gives only session segments", async () => {
		const world = await makeWorld();
		await sendFrom(world, {}, [
			{
				question: world.slugs.text,
				field: "answer",
				gaps: [{ reason: "storage lost", id: "marker-1" }],
			},
			{
				question: world.slugs.code,
				field: "answer",
				batch: appendBatch("", "x", { batchId: "old-1", sessionId: "s-old" }),
			},
		]);

		const clock = await clockOf(world);

		expect(clock.segments.map((s) => s.key)).toEqual(["s-old"]);
	});
});

test.describe("R8: event batches feed the clock", () => {
	test("a page that sent only event batches gets a segment of its own", async () => {
		const world = await makeWorld();
		await sendEvents(world, eventBatch([["blur", 500]], { batchId: "ev-1" }), {
			envelope: envelope("page-E", 1000),
		});
		await stampEvents(world, "ev-1", new Date(BASE + 1000 + 400));

		const clock = await clockOf(world);

		const segments = clock.segments.filter((s) => s.key === "page-E");
		expect(segments).toHaveLength(1);
		expect(segments[0]).toMatchObject({
			offsetMs: BASE + 400,
			precision: "exact",
			maxErrorMs: 0,
			fromPerfMs: 1000,
			toPerfMs: 1000,
		});
		expect(toServerTime(clock, "page-E", 600)?.serverMs).toBe(BASE + 1000);
	});

	test("an event batch that arrived faster than the edit batches of its page sets the offset", async () => {
		const world = await makeWorld();
		await sendFrom(world, envelope("page-A", 1000), [
			{
				question: world.slugs.text,
				field: "answer",
				batch: appendBatch("", "ab", { batchId: "new-1" }),
			},
		]);
		await sendEvents(world, eventBatch([["blur", 4000]], { batchId: "ev-1" }), {
			envelope: envelope("page-A", 5000),
		});
		// The edit batch took 400 ms to arrive, the event batch 30 ms.
		await stampBatch(world, "new-1", new Date(BASE + 1000 + 400));
		await stampEvents(world, "ev-1", new Date(BASE + 5000 + 30));

		const clock = await clockOf(world);

		const segments = clock.segments.filter((s) => s.key === "page-A");
		expect(segments).toHaveLength(1);
		expect(segments[0]).toMatchObject({
			offsetMs: BASE + 30,
			fromPerfMs: 1000,
			toPerfMs: 5000,
		});
	});
});
