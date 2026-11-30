import { expect, test } from "@playwright/test";
import { attemptEventBatchInput } from "@/core/schemas/attempt-event";
import { AttemptEventCollector } from "@/services/answer-edits/attempt-events";
import { ManualScheduler } from "./helpers/answer-edit-coordinator";

// Spec `telemetria-e-copiar-colar`, R6 and R10 to R13: the collector that the
// exam page runs next to the edit history coordinator. It listens to the
// window and the document, keeps the events in memory and hands them out in
// frozen batches until the server answers for each one.

type Options = ConstructorParameters<typeof AttemptEventCollector>[0];

/// A target whose dispatch is synchronous and lets a listener's exception reach the caller.
class FakeTarget {
	private readonly listeners = new Map<string, Set<() => void>>();
	[property: string]: unknown;
	addEventListener(type: string, listener: () => void) {
		const set = this.listeners.get(type) ?? new Set();
		set.add(listener);
		this.listeners.set(type, set);
	}
	removeEventListener(type: string, listener: () => void) {
		this.listeners.get(type)?.delete(listener);
	}
	dispatch(type: string) {
		for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
	}
	get listenerCount() {
		let total = 0;
		for (const set of this.listeners.values()) total += set.size;
		return total;
	}
}

function setup(startAt = 1000) {
	const win = new FakeTarget();
	win.innerWidth = 1280;
	win.innerHeight = 720;
	const doc = new FakeTarget();
	doc.visibilityState = "visible";
	doc.fullscreenElement = null;
	const scheduler = new ManualScheduler();
	const clock = { perfMs: startAt };
	let batches = 0;
	const collector = new AttemptEventCollector({
		window: win as unknown as Options["window"],
		document: doc as unknown as Options["document"],
		now: () => clock.perfMs,
		scheduler,
		createBatchId: () => `batch-${++batches}`,
	});
	return {
		win,
		doc,
		scheduler,
		clock,
		collector,
		/// Move both the page clock and the scheduler forward.
		async tick(ms: number) {
			clock.perfMs += ms;
			await scheduler.advance(ms);
		},
	};
}

type Harness = ReturnType<typeof setup>;

/// The batch the collector would send now, checked against the schema the server applies.
function collected(h: Harness) {
	const batch = h.collector.collect();
	if (!batch) throw new Error("Expected a batch");
	expect(attemptEventBatchInput.safeParse(batch).success).toBe(true);
	return batch;
}

test.describe("start", () => {
	test("records `load` with the page clock rounded to an integer", () => {
		const h = setup(1234.6);

		h.collector.start();

		expect(collected(h)).toEqual({
			version: 1,
			batchId: "batch-1",
			events: [["load", 1235]],
		});
	});

	test("a page that starts hidden records `hidden` right after `load`", () => {
		const h = setup(500);
		h.doc.visibilityState = "hidden";

		h.collector.start();

		expect(collected(h).events).toEqual([
			["load", 500],
			["hidden", 500],
		]);
	});

	test("nothing is collected before start", () => {
		const h = setup();

		expect(h.collector.collect()).toBeNull();
		expect(h.win.listenerCount).toBe(0);
		expect(h.doc.listenerCount).toBe(0);
	});
});

test.describe("what the page reports", () => {
	const table: {
		label: string;
		target: "win" | "doc";
		type: string;
		prepare?: (h: Harness) => void;
		kind: string;
	}[] = [
		{
			label: "the tab hidden",
			target: "doc",
			type: "visibilitychange",
			prepare: (h) => {
				h.doc.visibilityState = "hidden";
			},
			kind: "hidden",
		},
		{
			label: "the tab visible again",
			target: "doc",
			type: "visibilitychange",
			prepare: (h) => {
				h.doc.visibilityState = "visible";
			},
			kind: "visible",
		},
		{ label: "blur", target: "win", type: "blur", kind: "blur" },
		{ label: "focus", target: "win", type: "focus", kind: "focus" },
		{ label: "offline", target: "win", type: "offline", kind: "offline" },
		{ label: "online", target: "win", type: "online", kind: "online" },
		{ label: "pagehide", target: "win", type: "pagehide", kind: "pagehide" },
		{
			label: "entering fullscreen",
			target: "doc",
			type: "fullscreenchange",
			prepare: (h) => {
				h.doc.fullscreenElement = {};
			},
			kind: "fullscreen-on",
		},
		{
			label: "leaving fullscreen",
			target: "doc",
			type: "fullscreenchange",
			prepare: (h) => {
				h.doc.fullscreenElement = null;
			},
			kind: "fullscreen-off",
		},
	];
	for (const { label, target, type, prepare, kind } of table) {
		test(`${label} is recorded as \`${kind}\` at the page clock`, async () => {
			const h = setup(1000);
			h.collector.start();
			await h.tick(250);
			prepare?.(h);

			h[target].dispatch(type);

			expect(collected(h).events).toEqual([
				["load", 1000],
				[kind, 1250],
			]);
		});
	}

	test("events keep the order they happened in and never go back in time", async () => {
		const h = setup(5000);
		h.collector.start();
		const steps: [number, () => void][] = [
			[10, () => h.win.dispatch("blur")],
			[0, () => h.win.dispatch("resize")],
			[120, () => h.win.dispatch("focus")],
			[0, () => h.win.dispatch("offline")],
			[600, () => h.win.dispatch("online")],
			[
				5,
				() => {
					h.doc.visibilityState = "hidden";
					h.doc.dispatch("visibilitychange");
				},
			],
		];
		for (const [wait, act] of steps) {
			await h.tick(wait);
			act();
		}
		await h.tick(1000);

		const { events } = collected(h);

		const times = events.map(([, perfMs]) => perfMs);
		expect(times).toEqual([...times].sort((a, b) => a - b));
		const plain = events.map(([kind]) => kind).filter((k) => k !== "resize");
		expect(plain).toEqual([
			"load",
			"blur",
			"focus",
			"offline",
			"online",
			"hidden",
		]);
		expect(events.filter(([kind]) => kind === "resize")).toHaveLength(1);
	});
});

test.describe("resize", () => {
	function resize(h: Harness, width: number, height: number) {
		h.win.innerWidth = width;
		h.win.innerHeight = height;
		h.win.dispatch("resize");
	}

	test("a burst of resizes becomes one event with the last size once the window stays still for 500 ms", async () => {
		const h = setup(1000);
		h.collector.start();
		resize(h, 1000, 700);
		await h.tick(150);
		resize(h, 900, 650);
		await h.tick(150);
		resize(h, 800, 600);
		const lastResizeAt = h.clock.perfMs;

		await h.tick(499);
		const early = collected(h);
		expect(early.events.filter(([kind]) => kind === "resize")).toHaveLength(0);
		h.collector.settle({ batchId: early.batchId, kind: "accepted" });

		await h.tick(1);
		const resizes = collected(h).events.filter(([kind]) => kind === "resize");
		expect(resizes).toHaveLength(1);
		const [, perfMs, data] = resizes[0] ?? [];
		expect(data).toEqual({ width: 800, height: 600 });
		expect(perfMs).toBeGreaterThanOrEqual(lastResizeAt);
		expect(perfMs).toBeLessThanOrEqual(h.clock.perfMs);
	});

	test("resizes 600 ms apart are two events, each with its own size", async () => {
		const h = setup(1000);
		h.collector.start();
		resize(h, 1000, 700);
		await h.tick(600);
		resize(h, 800, 600);
		await h.tick(600);

		const resizes = collected(h).events.filter(([kind]) => kind === "resize");

		expect(resizes.map(([, , data]) => data)).toEqual([
			{ width: 1000, height: 700 },
			{ width: 800, height: 600 },
		]);
	});

	test("a window that never resizes records no resize", async () => {
		const h = setup();
		h.collector.start();
		await h.tick(5000);

		expect(collected(h).events).toEqual([["load", 1000]]);
	});
});

test.describe("record", () => {
	test("a paste becomes a tuple with the four fields and nothing else", async () => {
		const h = setup(1000);
		h.collector.start();
		await h.tick(40);

		h.collector.record("paste", {
			question: "essay-1",
			source: "answer",
			length: 12,
			blocked: true,
		});

		expect(collected(h).events[1]).toEqual([
			"paste",
			1040,
			{ question: "essay-1", source: "answer", length: 12, blocked: true },
		]);
	});

	test("an internal paste keeps its flag, and a paste that is not internal carries none", () => {
		const h = setup(1000);
		h.collector.start();

		h.collector.record("paste", {
			question: "essay-1",
			source: "answer",
			length: 5,
			blocked: false,
			internal: true,
		});
		h.collector.record("paste", {
			question: "essay-1",
			source: "answer",
			length: 5,
			blocked: false,
			internal: false,
		});

		expect(
			collected(h)
				.events.slice(1)
				.map(([, , data]) => data),
		).toEqual([
			{
				question: "essay-1",
				source: "answer",
				length: 5,
				blocked: false,
				internal: true,
			},
			{ question: "essay-1", source: "answer", length: 5, blocked: false },
		]);
	});

	test("a copy without a question has no `question` key", () => {
		const h = setup(1000);
		h.collector.start();

		h.collector.record("copy", {
			source: "statement",
			length: 3,
			blocked: false,
		});

		const [, , data] = collected(h).events[1] ?? [];
		expect(Object.keys(data ?? {}).sort()).toEqual([
			"blocked",
			"length",
			"source",
		]);
		expect(collected(h).events[1]?.[0]).toBe("copy");
	});

	test("a key outside the contract never reaches the batch, so the text cannot leak", () => {
		const h = setup(1000);
		h.collector.start();

		h.collector.record("paste", {
			source: "other",
			length: 6,
			blocked: false,
			text: "secret",
		} as never);

		expect(JSON.stringify(collected(h))).not.toContain("secret");
	});
});

test.describe("batches", () => {
	test("collect twice before settle returns the same batch; later events wait", async () => {
		const h = setup(1000);
		h.collector.start();
		const first = collected(h);
		await h.tick(10);
		h.win.dispatch("blur");

		const second = collected(h);

		expect(second).toEqual(first);
		expect(second.events).toEqual([["load", 1000]]);
	});

	test("collect returns null when nothing is pending", () => {
		const h = setup();
		h.collector.start();
		const batch = collected(h);
		h.collector.settle({ batchId: batch.batchId, kind: "accepted" });

		expect(h.collector.collect()).toBeNull();
	});

	test("accepted: the next batch holds only what came after, under a new id", async () => {
		const h = setup(1000);
		h.collector.start();
		const first = collected(h);
		await h.tick(10);
		h.win.dispatch("blur");
		h.collector.settle({ batchId: first.batchId, kind: "accepted" });
		await h.tick(10);
		h.win.dispatch("focus");

		const next = collected(h);

		expect(next.batchId).not.toBe(first.batchId);
		expect(next.events).toEqual([
			["blur", 1010],
			["focus", 1020],
		]);
	});

	test("retry: the same batch comes again, and the events that came meanwhile go in the one after", async () => {
		const h = setup(1000);
		h.collector.start();
		const first = collected(h);
		await h.tick(10);
		h.win.dispatch("blur");

		h.collector.settle({ batchId: first.batchId, kind: "retry" });

		expect(collected(h)).toEqual(first);
		h.collector.settle({ batchId: first.batchId, kind: "accepted" });
		expect(collected(h).events).toEqual([["blur", 1010]]);
	});

	test("conflict: the batch is dropped and the collector goes on with the later events", async () => {
		const h = setup(1000);
		h.collector.start();
		const first = collected(h);
		await h.tick(10);
		h.win.dispatch("blur");

		h.collector.settle({
			batchId: first.batchId,
			kind: "conflict",
			reason: "reused-id",
		});

		const next = collected(h);
		expect(next.batchId).not.toBe(first.batchId);
		expect(next.events).toEqual([["blur", 1010]]);
		h.collector.settle({ batchId: next.batchId, kind: "accepted" });
		await h.tick(10);
		h.win.dispatch("focus");
		expect(collected(h).events).toEqual([["focus", 1020]]);
	});

	test("conflict with nothing recorded after leaves nothing to collect", () => {
		const h = setup(1000);
		h.collector.start();
		const first = collected(h);

		h.collector.settle({ batchId: first.batchId, kind: "conflict" });

		expect(h.collector.collect()).toBeNull();
	});

	test("closed: nothing is collected again and nothing more is recorded", async () => {
		const h = setup(1000);
		h.collector.start();
		const first = collected(h);
		await h.tick(10);
		h.win.dispatch("blur");

		h.collector.settle({
			batchId: first.batchId,
			kind: "closed",
			reason: "deadline",
		});
		await h.tick(10);
		h.win.dispatch("focus");
		h.collector.record("paste", {
			source: "answer",
			length: 1,
			blocked: false,
		});
		h.win.dispatch("resize");
		await h.tick(1000);

		expect(h.collector.collect()).toBeNull();
		await h.tick(60_000);
		expect(h.collector.collect()).toBeNull();
	});

	test("1200 events leave in batches of 500, 500 and 200, in order, none lost", async () => {
		const h = setup(1000);
		h.collector.start();
		for (let index = 0; index < 1199; index++) {
			await h.tick(1);
			h.collector.record("copy", {
				source: "other",
				length: index,
				blocked: false,
			});
		}

		const sizes: number[] = [];
		const ids = new Set<string>();
		const lengths: number[] = [];
		for (let turn = 0; turn < 5; turn++) {
			const batch = h.collector.collect();
			if (!batch) break;
			expect(attemptEventBatchInput.safeParse(batch).success).toBe(true);
			sizes.push(batch.events.length);
			ids.add(batch.batchId);
			for (const [kind, , data] of batch.events)
				if (kind === "copy" && data && "length" in data)
					lengths.push(data.length);
			h.collector.settle({ batchId: batch.batchId, kind: "accepted" });
		}

		expect(sizes).toEqual([500, 500, 200]);
		expect(ids.size).toBe(3);
		expect(lengths).toEqual(Array.from({ length: 1199 }, (_, i) => i));
		expect(h.collector.collect()).toBeNull();
	});
});

test.describe("stop", () => {
	test("removes every listener and the pending resize timer, leaving nothing in the scheduler", async () => {
		const h = setup(1000);
		h.collector.start();
		expect(h.win.listenerCount).toBeGreaterThan(0);
		expect(h.doc.listenerCount).toBeGreaterThan(0);
		h.win.dispatch("resize");
		expect(h.scheduler.pendingCount).toBeGreaterThan(0);

		h.collector.stop();

		expect(h.win.listenerCount).toBe(0);
		expect(h.doc.listenerCount).toBe(0);
		expect(h.scheduler.pendingCount).toBe(0);
	});

	test("what happens after stop is not recorded, and the resize that was pending never lands", async () => {
		const h = setup(1000);
		h.collector.start();
		h.win.dispatch("resize");
		h.collector.stop();
		h.win.dispatch("blur");
		h.doc.dispatch("visibilitychange");
		await h.tick(2000);

		expect(collected(h).events).toEqual([["load", 1000]]);
	});

	test("stop before start, and twice, are harmless", () => {
		const h = setup();

		expect(() => {
			h.collector.stop();
			h.collector.start();
			h.collector.stop();
			h.collector.stop();
		}).not.toThrow();
		expect(h.win.listenerCount).toBe(0);
	});
});

test.describe("a failing browser API", () => {
	test("a fullscreenElement getter that throws does not propagate and the collector keeps recording", async () => {
		const h = setup(1000);
		Object.defineProperty(h.doc, "fullscreenElement", {
			get() {
				throw new Error("not allowed");
			},
		});
		h.collector.start();

		await h.tick(10);
		expect(() => h.doc.dispatch("fullscreenchange")).not.toThrow();
		await h.tick(10);
		h.win.dispatch("blur");
		h.collector.record("paste", {
			source: "answer",
			length: 2,
			blocked: false,
		});

		const kinds = collected(h).events.map(([kind]) => kind);
		expect(kinds).toContain("load");
		expect(kinds).toContain("blur");
		expect(kinds).toContain("paste");
	});

	test("collect and settle never throw on a collector that has seen failures", () => {
		const h = setup(1000);
		Object.defineProperty(h.doc, "fullscreenElement", {
			get() {
				throw new Error("not allowed");
			},
		});
		h.collector.start();
		h.doc.dispatch("fullscreenchange");

		const batch = collected(h);

		expect(() =>
			h.collector.settle({ batchId: batch.batchId, kind: "accepted" }),
		).not.toThrow();
	});
});
