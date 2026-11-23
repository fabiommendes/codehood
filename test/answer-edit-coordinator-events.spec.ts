import { expect, test } from "@playwright/test";
import type {
	EventBatchResult,
	PendingEventBatch,
} from "@/services/answer-edits/attempt-events";
import type { FieldResult } from "@/services/answer-edits/coordinator";
import { AnswerEditMonitor } from "@/services/answer-edits/monitor";
import {
	deferred,
	drain,
	FIELD,
	rig,
	type SendRequest,
	type SendResult,
} from "./helpers/answer-edit-coordinator";

// Spec `telemetria-e-copiar-colar`, R6, R11 and R13: the coordinator asks the
// attempt event collector for a batch at each delivery, sends it in the same
// request as the fields, and gives the server's answer back. Telemetry never
// holds the answer history back.

type Rig = ReturnType<typeof rig>;

/// A collector that behaves like the real one for the part the coordinator sees: the head batch is frozen until settled.
class FakeEvents {
	readonly queue: PendingEventBatch[];
	readonly settled: EventBatchResult[] = [];
	collects = 0;
	failCollect = false;
	failSettle = false;
	constructor(...batches: PendingEventBatch[]) {
		this.queue = batches;
	}
	collect(): PendingEventBatch | null {
		this.collects++;
		if (this.failCollect) throw new Error("collector exploded");
		return this.queue[0] ?? null;
	}
	settle(result: EventBatchResult): void {
		this.settled.push(structuredClone(result));
		if (this.failSettle) throw new Error("collector exploded");
		if (result.kind === "accepted" || result.kind === "conflict")
			this.queue.shift();
	}
}

const BATCH: PendingEventBatch = {
	version: 1,
	batchId: "events-1",
	events: [
		["load", 10],
		["blur", 250],
	],
};

function receiptOf(request: SendRequest): FieldResult[] {
	return request.fields.map(({ questionId, field, batch }) => ({
		questionId,
		field,
		kind: "accepted",
		receipt: {
			batchId: batch?.batchId ?? "",
			revision: (batch?.baseRevision ?? 0) + 1,
			lastSeq: (batch?.firstSeq ?? 0) + (batch?.edits.length ?? 1) - 1,
		},
	}));
}

/// Answers every request through `answer`, recording it like the default transport does.
function reply(h: Rig, answer: (request: SendRequest) => Promise<SendResult>) {
	h.transport.send = async (request) => {
		h.transport.requests.push(structuredClone(request));
		return answer(request);
	};
}

/// Fields accepted; the events answered with `events`.
function acceptWith(h: Rig, events?: EventBatchResult) {
	reply(h, async (request) => ({
		fields: receiptOf(request),
		...(events ? { events } : {}),
	}));
}

async function registered(events: FakeEvents | undefined, pageId = "page-A") {
	const h = rig({ pageId, ...(events ? { events } : {}) });
	await h.coordinator.register(FIELD, h.monitor);
	await drain();
	return h;
}

test.describe("events with no edits", () => {
	test("pending events alone make one request, with an empty list of fields", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		acceptWith(h, { batchId: "events-1", kind: "accepted" });

		await h.coordinator.flush();

		expect(h.transport.requests).toHaveLength(1);
		expect(h.transport.requests[0]).toMatchObject({
			attemptId: "attempt",
			pageId: "page-A",
			fields: [],
			events: BATCH,
		});
		expect(h.transport.requests[0]?.sentPerfMs).toEqual(expect.any(Number));
		expect(h.transport.requests[0]?.sentWallMs).toEqual(expect.any(Number));
	});

	test("no events and no edits send nothing, and the request has no `events` key when only fields go", async () => {
		const events = new FakeEvents();
		const h = await registered(events);
		acceptWith(h);

		await h.coordinator.flush();
		expect(h.transport.requests).toHaveLength(0);

		h.append("A");
		await h.coordinator.flush();
		expect(h.transport.requests).toHaveLength(1);
		expect(h.transport.requests[0]).not.toHaveProperty("events");
	});

	test("a coordinator without a collector behaves as before", async () => {
		const h = await registered(undefined);
		acceptWith(h);
		h.append("A");

		await h.coordinator.flush();

		expect(h.transport.requests).toHaveLength(1);
		expect(h.transport.requests[0]).not.toHaveProperty("events");
		expect(h.coordinator.getStatus(FIELD)).toMatchObject({ delivery: "idle" });
	});
});

test.describe("events beside edits", () => {
	test("one request carries the edit batch, the event batch and one page id", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		acceptWith(h, { batchId: "events-1", kind: "accepted" });
		h.append("A");

		await h.coordinator.flush();

		expect(h.transport.requests).toHaveLength(1);
		const [request] = h.transport.requests;
		expect(request?.pageId).toBe("page-A");
		expect(request?.fields).toHaveLength(1);
		expect(request?.fields[0]?.batch?.edits.length).toBeGreaterThan(0);
		expect(request?.events).toEqual(BATCH);
		expect(h.coordinator.getStatus(FIELD)).toMatchObject({ delivery: "idle" });
	});

	test("the events ride the same 55 to 65 s tick as the edits", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		acceptWith(h, { batchId: "events-1", kind: "accepted" });
		h.append("A");

		await h.scheduler.advance(54_999);
		expect(h.transport.requests).toHaveLength(0);
		await h.scheduler.advance(10_001);

		expect(h.transport.requests).toHaveLength(1);
		expect(h.transport.requests[0]?.events).toEqual(BATCH);
	});

	test("asks the collector at each delivery, not once", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		acceptWith(h, { batchId: "events-1", kind: "accepted" });
		h.append("A");
		await h.coordinator.flush();
		const before = events.collects;

		h.append("B");
		await h.coordinator.flush();

		expect(events.collects).toBeGreaterThan(before);
		expect(h.transport.requests).toHaveLength(2);
		expect(h.transport.requests[1]).not.toHaveProperty("events");
	});
});

test.describe("the answer for the events", () => {
	const answers: EventBatchResult[] = [
		{ batchId: "events-1", kind: "accepted" },
		{ batchId: "events-1", kind: "conflict", reason: "reused-id" },
		{ batchId: "events-1", kind: "closed", reason: "deadline" },
		{ batchId: "events-1", kind: "retry" },
	];
	for (const answer of answers) {
		test(`${answer.kind} goes back to the collector as it came`, async () => {
			const events = new FakeEvents(BATCH);
			const h = await registered(events);
			acceptWith(h, answer);
			h.append("A");

			await h.coordinator.flush();

			expect(events.settled).toEqual([answer]);
		});
	}

	test("a conflict on the events does not hold the receipt of the field", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		acceptWith(h, {
			batchId: "events-1",
			kind: "conflict",
			reason: "reused-id",
		});
		h.append("A");

		await h.coordinator.flush();

		expect(h.monitor.getState()).toMatchObject({
			hasPendingChanges: false,
			hasUnacknowledgedBatch: false,
		});
		expect(h.coordinator.getStatus(FIELD)).toMatchObject({
			delivery: "idle",
			error: null,
		});
	});

	test("an answer with no `events` still acknowledges the field, and the collector is not told the batch was accepted", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		acceptWith(h);
		h.append("A");

		await h.coordinator.flush();

		expect(h.monitor.getState().hasUnacknowledgedBatch).toBe(false);
		expect(h.coordinator.getStatus(FIELD)).toMatchObject({ delivery: "idle" });
		expect(events.settled.some(({ kind }) => kind === "accepted")).toBe(false);
	});

	test("a field that the server turned back (retry) does not change what the collector is told", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		reply(h, async (request) => ({
			fields: request.fields.map(({ questionId, field }) => ({
				questionId,
				field,
				kind: "retry" as const,
			})),
			events: { batchId: "events-1", kind: "accepted" },
		}));
		h.append("A");

		await h.coordinator.flush();

		expect(events.settled).toEqual([{ batchId: "events-1", kind: "accepted" }]);
		expect(h.coordinator.getStatus(FIELD)?.delivery).toBe("pending");
	});
});

test.describe("telemetry failures stay out of the history", () => {
	test("a collector that throws on collect does not stop the fields from going", async () => {
		const events = new FakeEvents(BATCH);
		events.failCollect = true;
		const h = await registered(events);
		acceptWith(h);
		h.append("A");

		await h.coordinator.flush();

		expect(h.transport.requests).toHaveLength(1);
		expect(h.transport.requests[0]).not.toHaveProperty("events");
		expect(h.transport.requests[0]?.fields[0]?.batch).toBeDefined();
		expect(h.monitor.getState().hasUnacknowledgedBatch).toBe(false);
		expect(h.coordinator.getStatus(FIELD)).toMatchObject({
			delivery: "idle",
			error: null,
		});
	});

	test("a collector that throws on settle does not undo the receipt of the field", async () => {
		const events = new FakeEvents(BATCH);
		events.failSettle = true;
		const h = await registered(events);
		acceptWith(h, { batchId: "events-1", kind: "accepted" });
		h.append("A");

		await h.coordinator.flush();

		expect(h.monitor.getState().hasUnacknowledgedBatch).toBe(false);
		expect(h.coordinator.getStatus(FIELD)).toMatchObject({
			delivery: "idle",
			error: null,
		});
	});

	test("a collector that throws on collect, with no edits, sends nothing and does not reject", async () => {
		const events = new FakeEvents(BATCH);
		events.failCollect = true;
		const h = await registered(events);
		acceptWith(h);

		await expect(h.coordinator.flush()).resolves.toBeUndefined();

		expect(h.transport.requests).toHaveLength(0);
	});

	test("a send that rejects keeps the events frozen: the retry carries the same batch", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		h.transport.send = async (request) => {
			h.transport.requests.push(structuredClone(request));
			throw new Error("network down");
		};
		h.append("A");
		await h.coordinator.flush();
		expect(h.transport.requests).toHaveLength(1);
		expect(events.settled.some(({ kind }) => kind === "accepted")).toBe(false);

		acceptWith(h, { batchId: "events-1", kind: "accepted" });
		/// The retry delay after one failure is a second, jittered by half at most.
		await h.scheduler.advance(1500);

		expect(h.transport.requests).toHaveLength(2);
		expect(h.transport.requests[1]?.events).toEqual(
			h.transport.requests[0]?.events,
		);
		expect(h.transport.requests[1]?.events).toEqual(BATCH);
		expect(events.settled).toEqual([{ batchId: "events-1", kind: "accepted" }]);
	});

	test("events-only request that rejects does not wedge the later delivery of edits", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		h.transport.send = async (request) => {
			h.transport.requests.push(structuredClone(request));
			throw new Error("network down");
		};
		await h.coordinator.flush();
		acceptWith(h, { batchId: "events-1", kind: "accepted" });
		h.append("A");

		await h.coordinator.flush();

		const last = h.transport.requests.at(-1);
		expect(last?.fields).toHaveLength(1);
		expect(last?.events).toEqual(BATCH);
		expect(h.monitor.getState().hasUnacknowledgedBatch).toBe(false);
	});
});

test.describe("events with a field that is not ready", () => {
	test("events go out while a field is still reconciling with the server, and the field waits", async () => {
		const events = new FakeEvents(BATCH);
		const h = rig({ pageId: "page-A", events });
		h.transport.inspectionGate = deferred();
		const opened = await h.coordinator.recover(FIELD, "draft");
		if (!(opened.handle instanceof AnswerEditMonitor))
			throw new Error("Expected coordinator-owned monitor");
		opened.handle.recordChange({
			atMs: 20_000,
			kind: "paste",
			replacements: [{ position: 5, deleteCount: 0, insertedText: "!" }],
		});
		await h.coordinator.persist();
		acceptWith(h, { batchId: "events-1", kind: "accepted" });

		await h.coordinator.flush();

		expect(h.transport.requests).toHaveLength(1);
		expect(h.transport.requests[0]?.fields).toEqual([]);
		expect(h.transport.requests[0]?.events).toEqual(BATCH);
		expect(events.settled).toEqual([{ batchId: "events-1", kind: "accepted" }]);
		expect(opened.handle.getState().hasPendingChanges).toBe(true);
		await h.coordinator.dispose();
	});
});

test.describe("events recorded with no edit pending", () => {
	test("the periodic tick sends them, not before 55 s", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		acceptWith(h, { batchId: "events-1", kind: "accepted" });

		h.coordinator.eventsRecorded();
		await h.scheduler.advance(54_999);
		expect(h.transport.requests).toHaveLength(0);
		await h.scheduler.advance(10_001);

		expect(h.transport.requests).toHaveLength(1);
		expect(h.transport.requests[0]).toMatchObject({
			fields: [],
			events: BATCH,
		});
		expect(events.settled).toEqual([{ batchId: "events-1", kind: "accepted" }]);
	});

	test("with nothing left to collect the tick stops rescheduling itself", async () => {
		const events = new FakeEvents(BATCH);
		const h = await registered(events);
		acceptWith(h, { batchId: "events-1", kind: "accepted" });
		h.coordinator.eventsRecorded();

		await h.scheduler.advance(200_000);

		expect(h.transport.requests).toHaveLength(1);
		expect(h.scheduler.pendingCount).toBe(0);
	});

	test("a coordinator without a collector ignores the notice", async () => {
		const h = await registered(undefined);
		acceptWith(h);

		h.coordinator.eventsRecorded();
		await h.scheduler.advance(200_000);

		expect(h.transport.requests).toHaveLength(0);
		expect(h.scheduler.pendingCount).toBe(0);
	});
});
