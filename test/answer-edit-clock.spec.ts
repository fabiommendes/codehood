import { expect, test } from "@playwright/test";
import fc from "fast-check";
import {
	buildServerClock,
	type ClockSample,
	type ClockSegment,
	clockSamplesOf,
	toServerTime,
} from "@/services/answer-edits/clock";
import { encodeEdits } from "@/services/answer-edits/codec";

// Spec `telemetria-e-copiar-colar`, R7: the server clock of an attempt, built
// from the arrival time of each request and the page clock it carries.

const BASE = Date.UTC(2026, 2, 1, 10, 0, 0);
const MINUTE = 60_000;

/**
 * A request of page `pageId` sent at `perf` on the page clock.
 *
 * It arrived `latency` ms after it was sent (on the server clock, the page
 * clock origin being `BASE`) and the student's wall clock reads `BASE + perf +
 * clientOffset` when it was sent.
 */
function sample(
	pageId: string,
	perf: number,
	options: { latency?: number; clientOffset?: number | null } = {},
): ClockSample {
	const clientOffset =
		options.clientOffset === undefined ? 0 : options.clientOffset;
	return {
		pageId,
		sessionId: "session-1",
		receivedAt: new Date(BASE + perf + (options.latency ?? 50)),
		sentPerfMs: perf,
		clientSentAt:
			clientOffset === null ? null : new Date(BASE + perf + clientOffset),
		lastEditPerfMs: null,
	};
}

function segmentsOf(samples: ClockSample[], key: string): ClockSegment[] {
	return buildServerClock(samples)
		.segments.filter((segment) => segment.key === key)
		.sort((a, b) => a.fromPerfMs - b.fromPerfMs);
}

/// A page whose wall clock jumps by `jump` between two consecutive requests.
function pageWithJump(jump: number) {
	return [
		sample("p", 1000, { clientOffset: 0 }),
		sample("p", 2000, { clientOffset: 0 }),
		sample("p", 3000, { clientOffset: jump }),
		sample("p", 4000, { clientOffset: jump }),
	];
}

test.describe("R7: the minimum filter", () => {
	test("the offset is the smallest of receivedAt minus sentPerfMs, so a late retry does not weigh", () => {
		const samples = [
			sample("p", 1000, { latency: 120 }),
			sample("p", 2000, { latency: 35 }),
			sample("p", 3000, { latency: 10 * MINUTE }),
			sample("p", 4000, { latency: 80 }),
		];

		const [segment] = segmentsOf(samples, "p");

		expect(segment?.offsetMs).toBe(BASE + 35);
		expect(segment?.precision).toBe("exact");
		expect(segment?.maxErrorMs).toBe(0);
	});

	test("inside a segment the server time of a page time is the page time plus the offset", () => {
		const clock = buildServerClock([
			sample("p", 1000, { latency: 120 }),
			sample("p", 5000, { latency: 35 }),
		]);

		expect(toServerTime(clock, "p", 1000)).toEqual({
			serverMs: BASE + 1000 + 35,
			precision: "exact",
			maxErrorMs: 0,
		});
		expect(toServerTime(clock, "p", 3210)?.serverMs).toBe(BASE + 3210 + 35);
	});

	test("no converted request lands after its arrival, and one lands exactly on it", () => {
		const request = fc.record({
			perf: fc.integer({ min: 0, max: 3_000_000 }),
			latency: fc.integer({ min: 0, max: 700_000 }),
			withClient: fc.boolean(),
		});
		fc.assert(
			fc.property(
				fc.array(request, { minLength: 1, maxLength: 12 }),
				fc.integer({ min: -3_600_000, max: 3_600_000 }),
				(requests, clientOffset) => {
					const samples = requests.map((r) =>
						sample("p", r.perf, {
							latency: r.latency,
							clientOffset: r.withClient ? clientOffset : null,
						}),
					);
					const clock = buildServerClock(samples);
					const gaps = samples.map((s) => {
						const converted = toServerTime(clock, "p", s.sentPerfMs as number);
						return s.receivedAt.getTime() - (converted?.serverMs ?? Number.NaN);
					});
					expect(Math.min(...gaps)).toBe(0);
					expect(gaps.every((gap) => gap >= 0)).toBe(true);
				},
			),
			{ seed: 20261123, numRuns: 200 },
		);
	});
});

test.describe("R7: segments", () => {
	test("a wall clock that jumps five minutes opens a second segment, bounded by the first and last request of each", () => {
		const segments = segmentsOf(pageWithJump(5 * MINUTE), "p");

		expect(segments).toHaveLength(2);
		expect(segments[0]).toMatchObject({ fromPerfMs: 1000, toPerfMs: 2000 });
		expect(segments[1]).toMatchObject({ fromPerfMs: 3000, toPerfMs: 4000 });
	});

	test("a jump of exactly 1000 ms keeps one segment, one of 1001 ms splits", () => {
		expect(segmentsOf(pageWithJump(1000), "p")).toHaveLength(1);
		expect(segmentsOf(pageWithJump(1001), "p")).toHaveLength(2);
	});

	test("a jump back of five minutes splits as well", () => {
		expect(segmentsOf(pageWithJump(-5 * MINUTE), "p")).toHaveLength(2);
	});

	test("a negative jump follows the same limit as a positive one", () => {
		expect(segmentsOf(pageWithJump(-1000), "p")).toHaveLength(1);
		expect(segmentsOf(pageWithJump(-1001), "p")).toHaveLength(2);
	});

	test("two consecutive jumps of 600 ms stay in one segment: the limit is per step, not cumulative", () => {
		const samples = [
			sample("p", 1000, { clientOffset: 0 }),
			sample("p", 2000, { clientOffset: 600 }),
			sample("p", 3000, { clientOffset: 1200 }),
		];

		expect(segmentsOf(samples, "p")).toHaveLength(1);
	});

	test("each segment has its own offset", () => {
		const samples = [
			sample("p", 1000, { latency: 40, clientOffset: 0 }),
			sample("p", 2000, { latency: 60, clientOffset: 0 }),
			// The machine slept: the server clock went on, the page clock did not.
			{
				...sample("p", 3000, { latency: 40, clientOffset: 5 * MINUTE }),
				receivedAt: new Date(BASE + 3000 + 5 * MINUTE + 25),
			},
		];

		const segments = segmentsOf(samples, "p");

		expect(segments.map((segment) => segment.offsetMs)).toEqual([
			BASE + 40,
			BASE + 5 * MINUTE + 25,
		]);
	});

	test("the order of the input does not matter", () => {
		const samples = [
			...pageWithJump(5 * MINUTE),
			sample("q", 500, { latency: 20 }),
			sample("q", 900, { latency: 90 }),
		];
		const expected = buildServerClock(samples);

		expect(buildServerClock([...samples].reverse())).toEqual(expected);
		expect(
			buildServerClock([...samples.slice(3), ...samples.slice(0, 3)]),
		).toEqual(expected);
	});

	test("pages are separate keys, each with its own segments", () => {
		const samples = [
			sample("p", 1000, { latency: 30 }),
			sample("q", 1000, { latency: 70 }),
		];

		expect(segmentsOf(samples, "p")[0]?.offsetMs).toBe(BASE + 30);
		expect(segmentsOf(samples, "q")[0]?.offsetMs).toBe(BASE + 70);
	});
});

test.describe("R7: the student's clock", () => {
	test("clientSkewMs is the smallest of receivedAt minus clientSentAt", () => {
		const samples = [
			sample("p", 1000, { latency: 100, clientOffset: 20 }),
			sample("p", 2000, { latency: 40, clientOffset: 20 }),
			sample("p", 3000, { latency: 70, clientOffset: 20 }),
		];

		expect(segmentsOf(samples, "p")[0]?.clientSkewMs).toBe(20);
	});

	test("clientSkewMs is null when no request carried the student's time", () => {
		const samples = [
			sample("p", 1000, { clientOffset: null }),
			sample("p", 2000, { clientOffset: null }),
		];

		const [segment] = segmentsOf(samples, "p");

		expect(segment?.clientSkewMs).toBeNull();
		expect(segment?.offsetMs).toBe(BASE + 50);
	});
});

test.describe("R7: data from before the time axis", () => {
	/// A batch row without `sentPerfMs`: only the end of its last edit says when it was typed.
	function old(
		sessionId: string,
		lastEditPerfMs: number,
		receivedAfter: number,
	): ClockSample {
		return {
			pageId: null,
			sessionId,
			receivedAt: new Date(BASE + receivedAfter),
			sentPerfMs: null,
			clientSentAt: null,
			lastEditPerfMs,
		};
	}

	test("the key is the session, the precision approximate with the largest collection interval as error", () => {
		const clock = buildServerClock([
			old("s1", 4700, 70_000),
			old("s1", 70_400, 130_000),
			old("s2", 1000, 2000),
		]);

		const s1 = clock.segments.filter((segment) => segment.key === "s1");

		expect(s1).toHaveLength(1);
		expect(s1[0]).toMatchObject({
			offsetMs: BASE + 59_600,
			precision: "approximate",
			maxErrorMs: 65_000,
		});
		expect(clock.segments.some((s) => s.key === "s2")).toBe(true);
	});

	test("a page time is converted with the session offset and keeps the approximation", () => {
		const clock = buildServerClock([old("s1", 4700, 70_000)]);

		expect(toServerTime(clock, "s1", 4700)).toEqual({
			serverMs: BASE + 70_000,
			precision: "approximate",
			maxErrorMs: 65_000,
		});
	});

	test("a request with a pageId is keyed by the page even when it has a session", () => {
		const clock = buildServerClock([sample("p", 1000)]);

		expect(toServerTime(clock, "p", 1000)).not.toBeNull();
		expect(toServerTime(clock, "session-1", 1000)).toBeNull();
	});
});

test.describe("R7: converting a page time", () => {
	/// Two segments of one page: [1000, 2000] and [100000, 101000].
	function twoSegments() {
		return buildServerClock([
			sample("p", 1000, { latency: 10, clientOffset: 0 }),
			sample("p", 2000, { latency: 10, clientOffset: 0 }),
			{
				...sample("p", 100_000, { clientOffset: 5 * MINUTE }),
				receivedAt: new Date(BASE + 100_000 + 5 * MINUTE + 30),
			},
			{
				...sample("p", 101_000, { clientOffset: 5 * MINUTE }),
				receivedAt: new Date(BASE + 101_000 + 5 * MINUTE + 30),
			},
		]);
	}

	const first = BASE + 10;
	const second = BASE + 5 * MINUTE + 30;

	test("a time before the first segment uses the first", () => {
		expect(toServerTime(twoSegments(), "p", 200)?.serverMs).toBe(200 + first);
	});

	test("a time between two segments uses the nearer one", () => {
		const clock = twoSegments();

		expect(toServerTime(clock, "p", 10_000)?.serverMs).toBe(10_000 + first);
		expect(toServerTime(clock, "p", 60_000)?.serverMs).toBe(60_000 + second);
	});

	test("a time after the last segment uses the last", () => {
		expect(toServerTime(twoSegments(), "p", 500_000)?.serverMs).toBe(
			500_000 + second,
		);
	});

	test("an unknown key and an empty clock give null", () => {
		expect(toServerTime(twoSegments(), "other", 1000)).toBeNull();
		expect(toServerTime(buildServerClock([]), "p", 1000)).toBeNull();
	});

	test("the clock has a version", () => {
		expect(buildServerClock([]).version).toBe(1);
	});
});

test.describe("R7: samples of stored rows", () => {
	const received = new Date(BASE + 90_000);
	const sentAt = new Date(BASE + 80_000);

	/// A batch row, edits built by the real codec: the last edit starts at 4500 and lasts 200 ms.
	function batchRow(extra: Record<string, unknown> = {}) {
		const envelope = encodeEdits(
			[
				{
					position: 0,
					deleteCount: 0,
					insertedText: "ab",
					startMs: 1000,
					durationMs: 50,
					kind: "typing",
					timing: null,
				},
				{
					position: 2,
					deleteCount: 0,
					insertedText: "cd",
					startMs: 4500,
					durationMs: 200,
					kind: "typing",
					timing: null,
				},
			],
			1000,
		);
		return {
			sessionId: "s1",
			timeOriginMs: 1000,
			edits: envelope.edits as unknown,
			pageId: null as string | null,
			sentPerfMs: null as number | null,
			clientSentAt: null as Date | null,
			receivedAt: received,
			...extra,
		};
	}

	test("a new batch and a gap give the request's time axis, an old batch the end of its last edit", () => {
		const samples = clockSamplesOf({
			batches: [
				batchRow({ pageId: "p", sentPerfMs: 7000, clientSentAt: sentAt }),
				batchRow(),
			],
			gaps: [
				{
					pageId: "p",
					sentPerfMs: 7500,
					clientSentAt: sentAt,
					receivedAt: received,
				},
			],
		});

		expect(samples).toHaveLength(3);
		expect(samples).toContainEqual(
			expect.objectContaining({
				pageId: "p",
				sentPerfMs: 7000,
				clientSentAt: sentAt,
				receivedAt: received,
			}),
		);
		expect(samples).toContainEqual(
			expect.objectContaining({
				pageId: "p",
				sentPerfMs: 7500,
				clientSentAt: sentAt,
				receivedAt: received,
			}),
		);
		expect(samples).toContainEqual(
			expect.objectContaining({
				pageId: null,
				sessionId: "s1",
				sentPerfMs: null,
				lastEditPerfMs: 4700,
				receivedAt: received,
			}),
		);
	});

	test("event batches are samples too", () => {
		const samples = clockSamplesOf({
			batches: [],
			gaps: [],
			events: [
				{
					pageId: "p",
					sentPerfMs: 100,
					clientSentAt: sentAt,
					receivedAt: received,
				},
			],
		});

		expect(samples).toEqual([
			expect.objectContaining({ pageId: "p", sentPerfMs: 100 }),
		]);
	});

	test("the samples build the clock the data implies", () => {
		const clock = buildServerClock(
			clockSamplesOf({
				batches: [
					batchRow({ pageId: "p", sentPerfMs: 7000, clientSentAt: sentAt }),
				],
				gaps: [],
			}),
		);

		expect(toServerTime(clock, "p", 7000)?.serverMs).toBe(received.getTime());
	});

	test("a gap without a pageId is dropped", () => {
		const samples = clockSamplesOf({
			batches: [],
			gaps: [
				{
					pageId: null,
					sentPerfMs: null,
					clientSentAt: null,
					receivedAt: received,
				},
			],
		});

		expect(samples).toEqual([]);
	});

	test("an old batch whose edits do not decode is dropped, and nothing throws", () => {
		const invalid = [
			batchRow({ edits: "garbage" }),
			batchRow({ edits: [["x"]] }),
		];

		const samples = clockSamplesOf({
			batches: [...invalid, batchRow()],
			gaps: [],
		});

		expect(samples).toHaveLength(1);
		expect(samples[0]?.lastEditPerfMs).toBe(4700);
	});
});
