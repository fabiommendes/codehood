/**
 * Grouping the edit history of one answer into segments (RFC
 * `dev/rfc/replay-de-uma-resposta-e-registro-de-suspeitas.md`, "Trechos e
 * pontos de atenção"). No database: batches are assembled by hand and every
 * expected number is worked out in a comment.
 */
import { expect, test } from "@playwright/test";
import {
	type AnswerEdit,
	type EditTiming,
	type EditTuple,
	encodeEdits,
	type InputKind,
} from "@/services/answer-edits/codec";
import {
	combineTiming,
	REGULAR_RHYTHM_MAX_CV,
	REGULAR_RHYTHM_MIN_INTERVALS,
	type SegmentBatch,
	segmentAnswerEdits,
	WIPE_MIN_UNITS,
} from "@/services/answer-edits/segments";
import { ACTIVE_IDLE_MS } from "@/services/answer-edits/summary";

const AT = (minutes: number) =>
	new Date(Date.UTC(2026, 2, 1, 10, minutes, 0, 0));

function edit(
	startMs: number,
	kind: InputKind,
	insertedText = "x",
	deleteCount = 0,
	options: { durationMs?: number; position?: number; timing?: EditTiming } = {},
): AnswerEdit {
	return {
		startMs,
		durationMs: options.durationMs ?? 1,
		kind,
		insertedText,
		deleteCount,
		position: options.position ?? 0,
		timing: options.timing ?? null,
	};
}

let nextRevision = 1;

function batch(
	edits: AnswerEdit[],
	options: Partial<Omit<SegmentBatch, "edits">> = {},
): SegmentBatch {
	const origin = options.timeOriginMs ?? edits[0]?.startMs ?? 0;
	return {
		revision: options.revision ?? nextRevision++,
		sessionId: options.sessionId ?? "s1",
		timeOriginMs: origin,
		edits: encodeEdits(edits, origin).edits as EditTuple[],
		receivedAt: options.receivedAt ?? AT(0),
		baseReason: options.baseReason ?? null,
		baseText: options.baseText ?? null,
		gapBefore: options.gapBefore ?? null,
	};
}

type Input = Parameters<typeof segmentAnswerEdits>[0];

function segment(input: Partial<Input> & Pick<Input, "batches">) {
	return segmentAnswerEdits({
		markers: [],
		blankText: "",
		anchorText: null,
		answerText: null,
		incomplete: false,
		timeOf: () => null,
		...input,
	});
}

/// Compact view of the segments: type and kind, or gap reason, with the edit count.
function shape(result: ReturnType<typeof segment>) {
	return result.segments.map((s) =>
		s.type === "gap"
			? `gap:${s.reason}`
			: `${s.derived ?? s.kind}×${s.editCount}`,
	);
}

test.describe("grouping", () => {
	test("consecutive edits of the same kind form one segment", () => {
		const result = segment({
			batches: [
				batch([
					edit(0, "typing"),
					edit(100, "typing"),
					edit(200, "paste", "pasted"),
					edit(300, "delete", "", 1),
					edit(400, "delete", "", 1),
				]),
			],
		});
		expect(shape(result)).toEqual(["typing×2", "paste×1", "delete×2"]);
	});

	test("every recorded kind fits a segment of its own kind", () => {
		const kinds: InputKind[] = [
			"typing",
			"paste",
			"delete",
			"undo",
			"redo",
			"composition",
			"other",
		];
		const result = segment({
			batches: [batch(kinds.map((kind, i) => edit(i * 10, kind, "x", 0)))],
		});
		expect(shape(result)).toEqual(kinds.map((kind) => `${kind}×1`));
	});

	test("a pause over the idle limit, from the end of one edit to the start of the next, opens a new segment", () => {
		// First edit ends at 0 + 500; the second starts exactly ACTIVE_IDLE_MS later and stays.
		// The third starts 1 ms past the limit after the second's end.
		const second = 500 + ACTIVE_IDLE_MS;
		const result = segment({
			batches: [
				batch([
					edit(0, "typing", "a", 0, { durationMs: 500 }),
					edit(second, "typing"),
					edit(second + 1 + ACTIVE_IDLE_MS + 1, "typing"),
				]),
			],
		});
		expect(shape(result)).toEqual(["typing×2", "typing×1"]);
	});

	test("a change of session opens a new segment", () => {
		const result = segment({
			batches: [
				batch([edit(0, "typing")], { sessionId: "a" }),
				batch([edit(10, "typing")], { sessionId: "b" }),
			],
		});
		expect(shape(result)).toEqual(["typing×1", "typing×1"]);
	});

	test("batches of one session continue the same segment", () => {
		const result = segment({
			batches: [batch([edit(0, "typing")]), batch([edit(10, "typing")])],
		});
		expect(shape(result)).toEqual(["typing×2"]);
		expect(result.segments[0]).toMatchObject({ firstEdit: 0, editCount: 2 });
	});

	test("a segment counts what it inserted and removed and spans its edits' times", () => {
		const result = segment({
			batches: [
				batch([
					edit(1000, "typing", "ab", 0, { durationMs: 50 }),
					edit(1100, "typing", "cde", 1, { durationMs: 70 }),
				]),
			],
		});
		expect(result.segments[0]).toMatchObject({
			type: "edits",
			inserted: 5,
			removed: 1,
			startPerfMs: 1000,
			endPerfMs: 1170,
		});
	});

	test("server times come from timeOf, at the start and at the end of the segment", () => {
		const b = batch([
			edit(1000, "typing", "a", 0, { durationMs: 10 }),
			edit(2000, "typing", "b", 0, { durationMs: 20 }),
		]);
		const result = segment({
			batches: [b],
			timeOf: (owner, perfMs) => {
				expect(owner).toBe(b);
				return { serverMs: 5_000 + perfMs, precision: "exact", maxErrorMs: 0 };
			},
		});
		expect(result.segments[0]).toMatchObject({
			start: { serverMs: 6_000 },
			end: { serverMs: 7_020 },
		});
	});
});

test.describe("derived segments", () => {
	test(`an insertion of at least the large size stands alone, with its attention point`, () => {
		const big = "y".repeat(100);
		const result = segment({
			batches: [
				batch([edit(0, "typing"), edit(10, "typing", big), edit(20, "typing")]),
			],
		});
		expect(shape(result)).toEqual([
			"typing×1",
			"large-insertion×1",
			"typing×1",
		]);
		expect(result.segments[1]).toMatchObject({
			kind: "typing",
			attention: ["large-insertion"],
		});
	});

	test("emptying the text is a wipe", () => {
		// Starts from "hello" (5); deleting 5 leaves nothing.
		const result = segment({
			batches: [
				batch([edit(0, "delete", "", 5)], {
					baseReason: "start",
					baseText: "hello",
				}),
			],
			blankText: "hello",
		});
		expect(shape(result)).toEqual(["wipe×1"]);
		expect(result.segments[0]).toMatchObject({
			kind: "delete",
			attention: ["wipe"],
		});
	});

	test(`removing half of the text, and at least ${WIPE_MIN_UNITS} units, is a wipe`, () => {
		const text = "z".repeat(2 * WIPE_MIN_UNITS);
		const result = segment({
			batches: [
				batch(
					[
						edit(0, "delete", "", WIPE_MIN_UNITS),
						edit(10, "delete", "", WIPE_MIN_UNITS - 1),
					],
					{ baseReason: "start", baseText: text },
				),
			],
			blankText: text,
		});
		// 400 → 200 removes half and 200 units: wipe. 200 → 1 removes more than half, but 199 units.
		expect(shape(result)).toEqual(["wipe×1", "delete×1"]);
	});

	test("removing much but under the minimum, or under half, is no wipe", () => {
		const text = "z".repeat(1000);
		const result = segment({
			batches: [
				batch(
					[
						// 1000 → 600: 400 units, under half.
						edit(0, "delete", "", 400),
						// 600 → 450: half is 300, but 150 is not.
						edit(10, "delete", "", 150),
					],
					{ baseReason: "start", baseText: text },
				),
			],
			blankText: text,
		});
		expect(shape(result)).toEqual(["delete×2"]);
	});

	test("a paste over a full selection that empties the old text is a wipe and a large insertion", () => {
		const result = segment({
			batches: [
				batch([edit(0, "paste", "p".repeat(150), 300)], {
					baseReason: "start",
					baseText: "o".repeat(300),
				}),
			],
			blankText: "o".repeat(300),
		});
		expect(shape(result)).toEqual(["wipe×1"]);
		expect(result.segments[0]?.attention).toEqual([
			"paste",
			"wipe",
			"large-insertion",
		]);
	});

	test("a paste segment carries the paste attention point", () => {
		const result = segment({
			batches: [batch([edit(0, "paste", "ab"), edit(10, "paste", "cd")])],
		});
		expect(result.segments[0]).toMatchObject({
			kind: "paste",
			editCount: 2,
			attention: ["paste"],
		});
	});
});

test.describe("regular rhythm", () => {
	/// Timing of n intervals with the given mean and coefficient of variation.
	function timing(n: number, mean: number, cv: number): EditTiming {
		const sd = cv * mean;
		return [n, mean, sd * sd * (n - 1)];
	}

	test("combining timings matches the statistics of the joined samples", () => {
		// Samples [1, 3] (mean 2, M2 2) and [5] (mean 5, M2 0) → [1, 3, 5]: mean 3, M2 8.
		expect(combineTiming([2, 2, 2], [1, 5, 0])).toEqual([3, 3, 8]);
		expect(combineTiming(null, [1, 5, 0])).toEqual([1, 5, 0]);
	});

	test(`typing with a CV under ${REGULAR_RHYTHM_MAX_CV} over ${REGULAR_RHYTHM_MIN_INTERVALS} intervals is flagged`, () => {
		const result = segment({
			batches: [
				batch([
					edit(0, "typing", "x".repeat(31), 0, {
						timing: timing(REGULAR_RHYTHM_MIN_INTERVALS, 120, 0.1),
					}),
				]),
			],
		});
		expect(result.segments[0]?.attention).toEqual(["regular-rhythm"]);
	});

	test("too few intervals, or a human spread, are not flagged", () => {
		const few = segment({
			batches: [
				batch([
					edit(0, "typing", "x", 0, {
						timing: timing(REGULAR_RHYTHM_MIN_INTERVALS - 1, 120, 0.01),
					}),
				]),
			],
		});
		const spread = segment({
			batches: [
				batch([
					edit(0, "typing", "x", 0, {
						timing: timing(200, 120, 0.6),
					}),
				]),
			],
		});
		expect(few.segments[0]?.attention).toEqual([]);
		expect(spread.segments[0]?.attention).toEqual([]);
	});

	test("the timings of the edits of a segment are combined before the rule applies", () => {
		const half = REGULAR_RHYTHM_MIN_INTERVALS / 2;
		const result = segment({
			batches: [
				batch([
					edit(0, "typing", "x", 0, { timing: timing(half, 120, 0.05) }),
					edit(10, "typing", "x", 0, { timing: timing(half, 120, 0.05) }),
				]),
			],
		});
		const [first] = result.segments;
		expect(first?.type === "edits" && first.timing?.[0]).toBe(
			REGULAR_RHYTHM_MIN_INTERVALS,
		);
		expect(result.segments[0]?.attention).toEqual(["regular-rhythm"]);
	});
});

test.describe("gaps", () => {
	test("a start text other than the blank answer is an unobserved start", () => {
		const result = segment({
			batches: [
				batch([edit(0, "typing")], {
					baseReason: "start",
					baseText: "typed before the monitor",
				}),
			],
			blankText: "",
		});
		expect(shape(result)).toEqual(["gap:start", "typing×1"]);
		expect(result.segments[0]).toMatchObject({
			removed: 0,
			inserted: 24,
			beforeEdit: 0,
			attention: ["gap"],
		});
	});

	test("a start from the blank answer, or with no known blank, is no gap", () => {
		const from = (blankText: string | null) =>
			shape(
				segment({
					batches: [
						batch([edit(0, "typing")], {
							baseReason: "start",
							baseText: "def f():\n    pass\n",
						}),
					],
					blankText,
				}),
			);
		expect(from("def f():\n    pass\n")).toEqual(["typing×1"]);
		expect(from(null)).toEqual(["typing×1"]);
	});

	test("a rebase with gapBefore breaks the segments, sized by prefix and suffix", () => {
		const result = segment({
			batches: [
				batch([edit(0, "typing")]),
				batch([edit(10, "typing")], {
					receivedAt: AT(8),
					baseReason: "rebase",
					gapBefore: "The quick brown fox",
					baseText: "The slow brown fox",
				}),
			],
		});
		expect(shape(result)).toEqual(["typing×1", "gap:rebase", "typing×1"]);
		expect(result.segments[1]).toMatchObject({
			removed: 5,
			inserted: 4,
			receivedAt: AT(8),
			beforeEdit: 1,
			markers: [],
		});
	});

	test("a marker merges into the rebase that follows it", () => {
		const result = segment({
			batches: [
				batch([edit(0, "typing")], { receivedAt: AT(1) }),
				batch([edit(10, "typing")], {
					receivedAt: AT(5),
					baseReason: "rebase",
					gapBefore: "abc",
					baseText: "abXc",
				}),
			],
			markers: [{ reason: "input-lost", receivedAt: AT(3) }],
		});
		expect(shape(result)).toEqual(["typing×1", "gap:rebase", "typing×1"]);
		expect(result.segments[1]).toMatchObject({
			markers: [{ reason: "input-lost", receivedAt: AT(3) }],
		});
	});

	test("a marker followed by a batch without rebase stands as its own gap", () => {
		const result = segment({
			batches: [
				batch([edit(0, "typing")], { receivedAt: AT(1) }),
				batch([edit(10, "typing")], { receivedAt: AT(5) }),
			],
			markers: [{ reason: "storage-full", receivedAt: AT(3) }],
		});
		expect(shape(result)).toEqual(["typing×1", "gap:marker", "typing×1"]);
		expect(result.segments[1]).toMatchObject({
			markers: [{ reason: "storage-full", receivedAt: AT(3) }],
			receivedAt: AT(3),
		});
	});

	test("a marker after the last batch merges into the final gap", () => {
		const result = segment({
			batches: [batch([edit(0, "typing")], { receivedAt: AT(1) })],
			markers: [{ reason: "input-lost", receivedAt: AT(9) }],
			anchorText: "abc",
			answerText: "abcd",
		});
		expect(shape(result)).toEqual(["typing×1", "gap:final"]);
		expect(result.segments[1]).toMatchObject({
			markers: [{ reason: "input-lost", receivedAt: AT(9) }],
			removed: 0,
			inserted: 1,
			beforeEdit: 1,
		});
	});

	test("a reached limit is a gap at the end, after the final one", () => {
		const result = segment({
			batches: [batch([edit(0, "typing")])],
			anchorText: "a",
			answerText: "ab",
			incomplete: true,
		});
		expect(shape(result)).toEqual(["typing×1", "gap:final", "gap:limit"]);
	});
});

test.describe("statistics", () => {
	test("counts edits per kind, pastes and active time like the summary", () => {
		const result = segment({
			batches: [
				batch([
					edit(0, "typing", "ab", 0, { durationMs: 5 }),
					edit(100, "paste", "xyz", 0, { durationMs: 7 }),
				]),
			],
		});
		// Active: 100 between the starts plus the last duration, 7.
		expect(result.activeMs).toBe(107);
		expect(result.kinds.typing).toBe(1);
		expect(result.kinds.paste).toBe(1);
		expect(result.pastes).toEqual({ count: 1, chars: 3 });
		expect(result.editCount).toBe(2);
	});
});
