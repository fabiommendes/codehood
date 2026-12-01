/**
 * `db.answerEdit.append`, the `events` key of the request: how an event batch
 * is stored and answered (spec `dev/specs/telemetria-e-copiar-colar.md`, R3,
 * R11, R12). Reading the events back is in `attempt-events-service-read.spec.ts`.
 */
import { expect, test } from "@playwright/test";
import {
	ANSWER_HISTORY_LATE_MS as LATE,
	MAX_ANSWER_HISTORY_ATTEMPT_EDITS,
	MAX_ANSWER_HISTORY_REQUEST_BYTES,
	MAX_ATTEMPT_EVENT_BYTES,
	MAX_ATTEMPT_EVENTS,
} from "@/core/constants";
import { MAX_ATTEMPT_EVENTS_PER_BATCH } from "@/core/schemas/attempt-event";
import { prisma } from "@/db/client";
import {
	appendBatch,
	eventBatch,
	eventRows,
	GRACE,
	historyOf,
	itemOfBytes,
	MINUTE,
	makeWorld,
	sendEvents,
	storedEventBatches,
	storedField,
	T0,
	type World,
} from "./answer-edit-service-support";

/// A few plain events, as a page sends them.
const SOME_EVENTS = [
	["load", 10],
	["blur", 2000],
	["focus", 2500],
] as const;

/// A text-essay item the history takes.
function textItem(world: World, text = "abc") {
	return {
		question: world.slugs.text,
		field: "answer",
		batch: appendBatch("", text),
	};
}

/// `count` blur and focus events, one per millisecond.
function manyEvents(count: number) {
	return Array.from({ length: count }, (_, i) => [
		i % 2 === 0 ? "blur" : "focus",
		i,
	]);
}

test.describe("R11: storing an event batch", () => {
	test("a request with only events creates the history and stores the batch with the clock readings of the request", async () => {
		const world = await makeWorld();
		const batch = eventBatch(SOME_EVENTS, { batchId: "ev-1" });

		const result = await sendEvents(world, batch, {
			envelope: { pageId: "page-A", sentPerfMs: 4321, sentWallMs: 1.8e12 },
		});

		expect(result.enabled).toBe(true);
		expect(result.results).toEqual([]);
		expect(result.events).toEqual({ batchId: "ev-1", kind: "accepted" });
		const rows = await storedEventBatches(world);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			batchId: "ev-1",
			pageId: "page-A",
			sentPerfMs: 4321,
			clientSentAt: new Date(1.8e12),
			version: 1,
			events: SOME_EVENTS,
			eventCount: 3,
			lateMs: null,
		});
		expect(rows[0]?.byteCount).toBeGreaterThan(0);
	});

	test("the totals of the history follow the stored event batches, apart from the edit totals", async () => {
		const world = await makeWorld();
		await sendEvents(world, eventBatch(SOME_EVENTS), {
			envelope: { pageId: "page-A" },
		});
		await sendEvents(world, eventBatch([["hidden", 3000]]), {
			envelope: { pageId: "page-A" },
		});

		const rows = await storedEventBatches(world);
		const history = await historyOf(world);
		expect(rows).toHaveLength(2);
		expect(history?.eventCount).toBe(4);
		expect(history?.eventByteCount).toBe(
			rows.reduce((sum, r) => sum + r.byteCount, 0),
		);
		expect(history?.eventsIncompleteAt).toBeNull();
		expect(history?.editCount).toBe(0);
		expect(history?.byteCount).toBe(0);
		expect(history?.incompleteAt).toBeNull();
	});

	test("events travel beside the fields of the same request, and both are stored", async () => {
		const world = await makeWorld();

		const result = await sendEvents(
			world,
			eventBatch(SOME_EVENTS, { batchId: "ev-1" }),
			{ envelope: { pageId: "page-A" }, fields: [textItem(world)] },
		);

		expect(result.results).toMatchObject([{ kind: "accepted" }]);
		expect(result.events).toEqual({ batchId: "ev-1", kind: "accepted" });
		expect((await storedField(world))?.text).toBe("abc");
		expect(await storedEventBatches(world)).toHaveLength(1);
		const history = await historyOf(world);
		expect(history?.editCount).toBe(3);
		expect(history?.eventCount).toBe(3);
	});

	test("a request without events answers without an events key", async () => {
		const world = await makeWorld();

		const result = await sendEvents(world, undefined, {
			fields: [textItem(world)],
		});

		expect(result.results).toMatchObject([{ kind: "accepted" }]);
		expect(result.events).toBeUndefined();
		expect(await storedEventBatches(world)).toEqual([]);
	});

	test("an event that carries the copied text keeps no text: extra keys of data are dropped before storing", async () => {
		const world = await makeWorld();
		const secret = "the-copied-statement-text";
		const batch = eventBatch(
			[
				[
					"copy",
					500,
					{
						source: "statement",
						length: 25,
						blocked: false,
						question: "q1",
						text: secret,
						html: `<p>${secret}</p>`,
					},
				],
				["resize", 900, { width: 800, height: 600, title: secret }],
			],
			{ batchId: "ev-copy" },
		);

		const result = await sendEvents(world, batch, {
			envelope: { pageId: "page-A" },
		});

		expect(result.events?.kind).toBe("accepted");
		const rows = await storedEventBatches(world);
		expect(JSON.stringify(rows[0]?.events)).not.toContain(secret);
		expect(rows[0]?.events).toEqual([
			[
				"copy",
				500,
				{ source: "statement", length: 25, blocked: false, question: "q1" },
			],
			["resize", 900, { width: 800, height: 600 }],
		]);
	});
});

test.describe("R12: idempotence and reused ids", () => {
	test("sending the same batch again, even with another envelope, stores nothing and answers accepted", async () => {
		const world = await makeWorld();
		const batch = eventBatch(SOME_EVENTS, { batchId: "ev-1" });
		await sendEvents(world, batch, {
			envelope: { pageId: "page-A", sentPerfMs: 100, sentWallMs: 1.8e12 },
		});
		const before = await eventRows(world);

		const again = await sendEvents(world, batch, {
			envelope: { pageId: "page-B", sentPerfMs: 999, sentWallMs: 1.9e12 },
		});

		expect(again.events).toEqual({ batchId: "ev-1", kind: "accepted" });
		expect(await eventRows(world)).toEqual(before);
	});

	test("the same batchId with other content is a reused-id conflict and the stored batch stays", async () => {
		const world = await makeWorld();
		await sendEvents(world, eventBatch(SOME_EVENTS, { batchId: "ev-1" }), {
			envelope: { pageId: "page-A" },
		});
		const before = await eventRows(world);

		const other = await sendEvents(
			world,
			eventBatch([["offline", 10]], { batchId: "ev-1" }),
			{ envelope: { pageId: "page-A" } },
		);

		expect(other.events).toEqual({
			batchId: "ev-1",
			kind: "conflict",
			reason: "reused-id",
		});
		expect(await eventRows(world)).toEqual(before);
	});

	test("the same batchId with the same events in another order is not the same content", async () => {
		const world = await makeWorld();
		await sendEvents(
			world,
			eventBatch(
				[
					["blur", 5],
					["focus", 6],
				],
				{ batchId: "ev-1" },
			),
			{
				envelope: { pageId: "page-A" },
			},
		);

		const swapped = await sendEvents(
			world,
			eventBatch(
				[
					["focus", 6],
					["blur", 5],
				],
				{ batchId: "ev-1" },
			),
			{ envelope: { pageId: "page-A" } },
		);

		expect(swapped.events).toMatchObject({
			kind: "conflict",
			reason: "reused-id",
		});
	});

	test("a batch id is only unique inside one attempt", async () => {
		const world = await makeWorld();
		const other = await makeWorld();
		const batch = eventBatch(SOME_EVENTS, { batchId: "ev-1" });

		const a = await sendEvents(world, batch, { envelope: { pageId: "p" } });
		const b = await sendEvents(other, batch, { envelope: { pageId: "p" } });

		expect(a.events?.kind).toBe("accepted");
		expect(b.events?.kind).toBe("accepted");
	});

	test("a repeat of a stored batch after the window closed is still accepted and changes nothing", async () => {
		const world = await makeWorld({ startAtT0: true });
		const batch = eventBatch(SOME_EVENTS, { batchId: "ev-1" });
		await sendEvents(world, batch, {
			envelope: { pageId: "page-A" },
			now: new Date(T0.getTime() + MINUTE),
		});
		const before = await eventRows(world);
		const deadline = T0.getTime() + 60 * MINUTE;

		const retry = await sendEvents(world, batch, {
			envelope: { pageId: "page-A" },
			now: new Date(deadline + GRACE + LATE * 10),
		});

		expect(retry.events).toEqual({ batchId: "ev-1", kind: "accepted" });
		expect(await eventRows(world)).toEqual(before);
	});
});

test.describe("R11: an invalid batch does not touch the fields", () => {
	const cases: [string, (id: string) => unknown, string][] = [
		[
			"an unknown kind",
			(id) => eventBatch([["teleport", 10]], { batchId: id }),
			"bad-1",
		],
		[
			"a perfMs that is not an integer",
			(id) => eventBatch([["blur", 1.5]], { batchId: id }),
			"bad-2",
		],
		["no events", (id) => eventBatch([], { batchId: id }), "bad-3"],
		[
			"a version the server does not know",
			(id) => ({ ...eventBatch(SOME_EVENTS, { batchId: id }), version: 2 }),
			"bad-4",
		],
		[
			"a copy without its data",
			(id) => eventBatch([["copy", 10]], { batchId: id }),
			"bad-5",
		],
		[
			"a negative perfMs",
			(id) => eventBatch([["blur", -1]], { batchId: id }),
			"bad-6",
		],
	];

	for (const [label, build, id] of cases) {
		test(`${label}: the events conflict as invalid, the field is accepted, no event row is stored`, async () => {
			const world = await makeWorld();

			const result = await sendEvents(world, build(id), {
				envelope: { pageId: "page-A" },
				fields: [textItem(world)],
			});

			expect(result.results).toMatchObject([{ kind: "accepted" }]);
			expect(result.events).toEqual({
				batchId: id,
				kind: "conflict",
				reason: "invalid",
			});
			expect((await storedField(world))?.text).toBe("abc");
			expect(await storedEventBatches(world)).toEqual([]);
			expect((await historyOf(world))?.eventCount).toBe(0);
		});
	}

	for (const garbage of ["not an object", 42, null, [], { events: [] }]) {
		test(`an events value of ${JSON.stringify(garbage)} conflicts as invalid with an empty batchId`, async () => {
			const world = await makeWorld();

			const result = await sendEvents(world, garbage, {
				envelope: { pageId: "page-A" },
				fields: [textItem(world)],
			});

			expect(result.results).toMatchObject([{ kind: "accepted" }]);
			expect(result.events).toEqual({
				batchId: "",
				kind: "conflict",
				reason: "invalid",
			});
			expect(await storedEventBatches(world)).toEqual([]);
		});
	}

	test("a field that is malformed does not drop a valid event batch", async () => {
		const world = await makeWorld();

		const result = await sendEvents(
			world,
			eventBatch(SOME_EVENTS, { batchId: "ev-1" }),
			{
				envelope: { pageId: "page-A" },
				fields: [
					{
						question: world.slugs.text,
						field: "answer",
						gaps: "x" as never,
					},
				],
			},
		);

		expect(result.results).toMatchObject([
			{ kind: "conflict", reason: "invalid" },
		]);
		expect(result.events).toEqual({ batchId: "ev-1", kind: "accepted" });
		expect(await storedEventBatches(world)).toHaveLength(1);
	});

	test("an invalid batch alone creates no history", async () => {
		const world = await makeWorld();

		await sendEvents(world, eventBatch([], { batchId: "bad" }), {
			envelope: { pageId: "page-A" },
		});

		expect(await historyOf(world)).toBeNull();
	});
});

test.describe("R11: the exam switch", () => {
	test("with the switch off the events are closed as disabled and nothing is stored", async () => {
		const world = await makeWorld();
		await prisma.exam.update({
			where: { id: world.exam.id },
			data: { answerHistory: false },
		});

		const result = await sendEvents(
			world,
			eventBatch(SOME_EVENTS, { batchId: "ev-1" }),
			{ envelope: { pageId: "page-A" } },
		);

		expect(result.enabled).toBe(false);
		expect(result.events).toEqual({
			batchId: "ev-1",
			kind: "closed",
			reason: "disabled",
		});
		expect(await historyOf(world)).toBeNull();
	});

	test("a batch sent after the switch went off is refused and the stored ones stay", async () => {
		const world = await makeWorld();
		await sendEvents(world, eventBatch(SOME_EVENTS, { batchId: "ev-1" }), {
			envelope: { pageId: "page-A" },
		});
		const before = await eventRows(world);
		await prisma.exam.update({
			where: { id: world.exam.id },
			data: { answerHistory: false },
		});

		const result = await sendEvents(
			world,
			eventBatch([["blur", 9]], { batchId: "ev-2" }),
			{ envelope: { pageId: "page-A" } },
		);

		expect(result.events).toMatchObject({ kind: "closed", reason: "disabled" });
		expect(await eventRows(world)).toEqual(before);
	});
});

test.describe("R11: the late window", () => {
	const deadline = new Date(T0.getTime() + 60 * MINUTE);
	const at = (ms: number) => new Date(deadline.getTime() + GRACE + ms);

	test("inside the deadline the batch has no lateness", async () => {
		const world = await makeWorld({ startAtT0: true });

		const result = await sendEvents(world, eventBatch(SOME_EVENTS), {
			envelope: { pageId: "page-A" },
			now: new Date(T0.getTime() + 10 * MINUTE),
		});

		expect(result.events?.kind).toBe("accepted");
		expect((await storedEventBatches(world))[0]?.lateMs).toBeNull();
	});

	test("past the answer grace the batch is accepted and records how late it came", async () => {
		const world = await makeWorld({ startAtT0: true });

		const result = await sendEvents(world, eventBatch(SOME_EVENTS), {
			envelope: { pageId: "page-A" },
			now: at(7_000),
		});

		expect(result.events?.kind).toBe("accepted");
		expect((await storedEventBatches(world))[0]?.lateMs).toBe(7_000);
	});

	test("the last millisecond of the late window is accepted", async () => {
		const world = await makeWorld({ startAtT0: true });

		const result = await sendEvents(world, eventBatch(SOME_EVENTS), {
			envelope: { pageId: "page-A" },
			now: at(LATE - 1),
		});

		expect(result.events?.kind).toBe("accepted");
		expect((await storedEventBatches(world))[0]?.lateMs).toBe(LATE - 1);
	});

	test("one millisecond after the late window the events are closed by deadline and nothing is stored", async () => {
		const world = await makeWorld({ startAtT0: true });

		const result = await sendEvents(world, eventBatch(SOME_EVENTS), {
			envelope: { pageId: "page-A" },
			now: at(LATE + 1),
		});

		expect(result.events).toMatchObject({ kind: "closed", reason: "deadline" });
		expect(await historyOf(world)).toBeNull();
	});

	test("a lateMs forged inside the batch is never stored", async () => {
		const world = await makeWorld();
		const forged = { ...eventBatch(SOME_EVENTS), lateMs: 12_345 };

		await sendEvents(world, forged, { envelope: { pageId: "page-A" } });

		for (const row of await storedEventBatches(world)) {
			expect(row.lateMs).toBeNull();
		}
	});
});

test.describe("R3: the size of one batch", () => {
	test("exactly 500 events are accepted", async () => {
		const world = await makeWorld();
		expect(MAX_ATTEMPT_EVENTS_PER_BATCH).toBe(500);

		const result = await sendEvents(
			world,
			eventBatch(manyEvents(MAX_ATTEMPT_EVENTS_PER_BATCH), { batchId: "big" }),
			{ envelope: { pageId: "page-A" } },
		);

		expect(result.events).toEqual({ batchId: "big", kind: "accepted" });
		expect((await historyOf(world))?.eventCount).toBe(500);
	});

	test("501 events are a too-large conflict and nothing is stored", async () => {
		const world = await makeWorld();

		const result = await sendEvents(
			world,
			eventBatch(manyEvents(MAX_ATTEMPT_EVENTS_PER_BATCH + 1), {
				batchId: "big",
			}),
			{ envelope: { pageId: "page-A" }, fields: [textItem(world)] },
		);

		expect(result.events).toEqual({
			batchId: "big",
			kind: "conflict",
			reason: "too-large",
		});
		expect(result.results).toMatchObject([{ kind: "accepted" }]);
		expect(await storedEventBatches(world)).toEqual([]);
		expect((await historyOf(world))?.eventsIncompleteAt).toBeNull();
	});
});

test.describe("R3: the size of one attempt", () => {
	/// An attempt with one stored one-event batch, to which totals are then set.
	async function seeded() {
		const world = await makeWorld();
		await sendEvents(world, eventBatch([["load", 1]], { batchId: "ev-0000" }), {
			envelope: { pageId: "page-A" },
		});
		return world;
	}

	function setTotals(
		world: World,
		data: {
			eventCount?: number;
			eventByteCount?: number;
			eventsIncompleteAt?: Date;
			editCount?: number;
		},
	) {
		return prisma.answerEditHistory.update({
			where: { responseId: world.attempt.id },
			data,
		});
	}

	test("a batch that brings the events exactly to 20000 is accepted", async () => {
		const world = await seeded();
		await setTotals(world, { eventCount: MAX_ATTEMPT_EVENTS - 1 });

		const result = await sendEvents(world, eventBatch([["blur", 5]]), {
			envelope: { pageId: "page-A" },
		});

		expect(result.events?.kind).toBe("accepted");
		const history = await historyOf(world);
		expect(history?.eventCount).toBe(MAX_ATTEMPT_EVENTS);
		expect(history?.eventsIncompleteAt).toBeNull();
	});

	test("one event over closes the batch as limit and marks the events incomplete", async () => {
		const world = await seeded();
		await setTotals(world, { eventCount: MAX_ATTEMPT_EVENTS - 1 });

		const result = await sendEvents(
			world,
			eventBatch(
				[
					["blur", 5],
					["focus", 6],
				],
				{ batchId: "ev-0001" },
			),
			{ envelope: { pageId: "page-A" } },
		);

		expect(result.events).toEqual({
			batchId: "ev-0001",
			kind: "closed",
			reason: "limit",
		});
		const history = await historyOf(world);
		expect(history?.eventsIncompleteAt).not.toBeNull();
		expect(history?.eventCount).toBe(MAX_ATTEMPT_EVENTS - 1);
		expect(await storedEventBatches(world)).toHaveLength(1);
	});

	test("a batch that brings the bytes exactly to 1 MiB is accepted", async () => {
		const world = await seeded();
		const size = (await storedEventBatches(world))[0]?.byteCount ?? 0;
		expect(size).toBeGreaterThan(0);
		await setTotals(world, { eventByteCount: MAX_ATTEMPT_EVENT_BYTES - size });

		const result = await sendEvents(
			world,
			eventBatch([["load", 1]], { batchId: "ev-0002" }),
			{ envelope: { pageId: "page-A" } },
		);

		expect(result.events?.kind).toBe("accepted");
		const history = await historyOf(world);
		expect(history?.eventByteCount).toBe(MAX_ATTEMPT_EVENT_BYTES);
		expect(history?.eventsIncompleteAt).toBeNull();
	});

	test("one byte over closes the batch as limit and marks the events incomplete", async () => {
		const world = await seeded();
		const size = (await storedEventBatches(world))[0]?.byteCount ?? 0;
		await setTotals(world, {
			eventByteCount: MAX_ATTEMPT_EVENT_BYTES - size + 1,
		});

		const result = await sendEvents(
			world,
			eventBatch([["load", 1]], { batchId: "ev-0002" }),
			{ envelope: { pageId: "page-A" } },
		);

		expect(result.events).toMatchObject({ kind: "closed", reason: "limit" });
		expect((await historyOf(world))?.eventsIncompleteAt).not.toBeNull();
		expect(await storedEventBatches(world)).toHaveLength(1);
	});

	test("once incomplete, every later batch is closed as limit, however small, and nothing changes", async () => {
		const world = await seeded();
		await setTotals(world, { eventsIncompleteAt: new Date() });
		const before = await eventRows(world);

		const first = await sendEvents(
			world,
			eventBatch([["blur", 5]], { batchId: "ev-0003" }),
			{ envelope: { pageId: "page-A" } },
		);
		const second = await sendEvents(
			world,
			eventBatch([["blur", 6]], { batchId: "ev-0004" }),
			{ envelope: { pageId: "page-A" } },
		);

		for (const result of [first, second]) {
			expect(result.events).toMatchObject({ kind: "closed", reason: "limit" });
		}
		expect(await eventRows(world)).toEqual(before);
	});

	test("an incomplete event record does not stop the edits of the same request", async () => {
		const world = await seeded();
		await setTotals(world, { eventsIncompleteAt: new Date() });

		const result = await sendEvents(
			world,
			eventBatch([["blur", 5]], { batchId: "ev-0003" }),
			{ envelope: { pageId: "page-A" }, fields: [textItem(world)] },
		);

		expect(result.events).toMatchObject({ kind: "closed", reason: "limit" });
		expect(result.results).toMatchObject([{ kind: "accepted" }]);
		const history = await historyOf(world);
		expect(history?.editCount).toBe(3);
		expect(history?.incompleteAt).toBeNull();
	});

	test("an incomplete edit record does not stop the events of the same request", async () => {
		const world = await seeded();
		await setTotals(world, { editCount: MAX_ANSWER_HISTORY_ATTEMPT_EDITS });

		const result = await sendEvents(
			world,
			eventBatch([["blur", 5]], { batchId: "ev-0003" }),
			{ envelope: { pageId: "page-A" }, fields: [textItem(world)] },
		);

		expect(result.results).toMatchObject([{ kind: "closed", reason: "limit" }]);
		expect(result.events).toEqual({ batchId: "ev-0003", kind: "accepted" });
		const history = await historyOf(world);
		expect(history?.incompleteAt).not.toBeNull();
		expect(history?.eventsIncompleteAt).toBeNull();
		expect(history?.eventCount).toBe(2);
	});
});

test.describe("R11: the budget of one request", () => {
	/// `count` items of 450000 bytes each, over distinct essays.
	function bulk(world: World, count: number) {
		return world.slugs.extra.slice(0, count).map((slug, i) =>
			itemOfBytes(slug, 450_000, {
				chunks: 12,
				chunkSize: 30_000,
				batchId: `bulk${i}:0`,
			}),
		);
	}

	test("fields that already passed 2 MiB leave the events as retry, and nothing of them is stored", async () => {
		const world = await makeWorld({ extraEssays: 5 });
		expect(5 * 450_000).toBeGreaterThan(MAX_ANSWER_HISTORY_REQUEST_BYTES);

		const result = await sendEvents(
			world,
			eventBatch(SOME_EVENTS, { batchId: "ev-1" }),
			{ envelope: { pageId: "page-A" }, fields: bulk(world, 5) },
		);

		expect(result.results.map((r) => r.kind)).toEqual([
			"accepted",
			"accepted",
			"accepted",
			"accepted",
			"accepted",
		]);
		expect(result.events).toMatchObject({ batchId: "ev-1", kind: "retry" });
		expect(await storedEventBatches(world)).toEqual([]);

		const again = await sendEvents(
			world,
			eventBatch(SOME_EVENTS, { batchId: "ev-1" }),
			{ envelope: { pageId: "page-A" } },
		);
		expect(again.events).toEqual({ batchId: "ev-1", kind: "accepted" });
	});

	test("fields under the budget leave room for the events", async () => {
		const world = await makeWorld({ extraEssays: 4 });
		expect(4 * 450_000).toBeLessThan(MAX_ANSWER_HISTORY_REQUEST_BYTES);

		const result = await sendEvents(
			world,
			eventBatch(SOME_EVENTS, { batchId: "ev-1" }),
			{ envelope: { pageId: "page-A" }, fields: bulk(world, 4) },
		);

		expect(result.events).toEqual({ batchId: "ev-1", kind: "accepted" });
		expect(await storedEventBatches(world)).toHaveLength(1);
	});
});
