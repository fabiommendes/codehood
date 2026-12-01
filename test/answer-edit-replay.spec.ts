/**
 * Rebuilding the text of one answer at any edit and laying the edits on the
 * playback clock (RFC `dev/rfc/replay-de-uma-resposta-e-registro-de-suspeitas.md`,
 * "Reconstrução no navegador" and "A tela"). No database: batches are
 * assembled by hand.
 */
import { expect, test } from "@playwright/test";
import {
	type AnswerEdit,
	type EditTuple,
	encodeEdits,
	type InputKind,
} from "@/services/answer-edits/codec";
import {
	activityBins,
	BREAK_PLAYBACK_MS,
	buildReplay,
	changedRange,
	checkReplay,
	editAtServerTime,
	frameAt,
	gapTexts,
	playbackOf,
	relativeTime,
	SNAPSHOT_EVERY,
	segmentStartMs,
	textBefore,
	timelineItems,
	typingStats,
} from "@/services/answer-edits/replay";
import {
	ACTIVE_IDLE_MS,
	type SegmentBatch,
	segmentAnswerEdits,
} from "@/services/answer-edits/segments";

function edit(
	startMs: number,
	insertedText: string,
	options: {
		position?: number;
		deleteCount?: number;
		durationMs?: number;
		kind?: InputKind;
	} = {},
): AnswerEdit {
	return {
		startMs,
		durationMs: options.durationMs ?? 0,
		kind: options.kind ?? "typing",
		insertedText,
		deleteCount: options.deleteCount ?? 0,
		position: options.position ?? 0,
		timing: null,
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
		...(options.clockKey !== undefined && { clockKey: options.clockKey }),
		timeOriginMs: origin,
		edits: encodeEdits(edits, origin).edits as EditTuple[],
		receivedAt: options.receivedAt ?? new Date(0),
		baseReason: options.baseReason ?? null,
		baseText: options.baseText ?? null,
		gapBefore: options.gapBefore ?? null,
	};
}

/// Types `text` one character per edit from `position`, `stepMs` apart, starting at `startMs`.
function typed(text: string, startMs: number, position = 0, stepMs = 100) {
	return [...text].map((char, i) =>
		edit(startMs + i * stepMs, char, { position: position + i }),
	);
}

const noClock = () => null;

test.describe("text at an edit", () => {
	test("starts from the blank answer and applies each edit in order", () => {
		const replay = buildReplay({
			batches: [batch(typed("abc", 0, 2))],
			blankText: "//",
			timeOf: noClock,
		});
		expect(replay.edits).toHaveLength(3);
		expect(replay.textAt(0)).toBe("//");
		expect(replay.textAt(2)).toBe("//ab");
		expect(replay.textAt(3)).toBe("//abc");
		expect(replay.finalText).toBe("//abc");
	});

	test("a batch with a base text starts from it, not from the text before", () => {
		const replay = buildReplay({
			batches: [
				batch(typed("ab", 0), { baseReason: "start", baseText: "" }),
				// The page lost track and sent a rebase onto "XY".
				batch(typed("!", 1000, 2), {
					baseReason: "rebase",
					baseText: "XY",
					gapBefore: "ab",
				}),
			],
			blankText: "",
			timeOf: noClock,
		});
		expect(replay.textAt(2)).toBe("ab");
		expect(replay.edits[2]?.reset).toBe("XY");
		expect(replay.textAt(3)).toBe("XY!");
	});

	test("a base text with no edits after it is the final text", () => {
		const replay = buildReplay({
			batches: [
				batch(typed("ab", 0)),
				batch([], { baseReason: "rebase", baseText: "zz", gapBefore: "ab" }),
			],
			blankText: "",
			timeOf: noClock,
		});
		expect(replay.textAt(2)).toBe("zz");
		expect(replay.finalText).toBe("zz");
	});

	test("snapshots give the same text as replaying from the start", () => {
		const text = "x".repeat(SNAPSHOT_EVERY * 2 + 17);
		const replay = buildReplay({
			batches: [batch(typed(text, 0, 0, 1))],
			blankText: "",
			timeOf: noClock,
		});
		for (const count of [0, 1, SNAPSHOT_EVERY, SNAPSHOT_EVERY + 1, 2017]) {
			expect(replay.textAt(count)).toBe("x".repeat(count));
		}
	});

	test("a partial edit inserts only the first part of its text", () => {
		const replay = buildReplay({
			batches: [
				batch([
					edit(0, "abcd"),
					edit(100, "WXYZ", { position: 1, deleteCount: 2, durationMs: 400 }),
				]),
			],
			blankText: "",
			timeOf: noClock,
		});
		// "abcd" with "bc" replaced by half of "WXYZ".
		expect(replay.partialText(1, 0.5)).toBe("aWXd");
		expect(replay.partialText(1, 0)).toBe("ad");
		expect(replay.partialText(1, 1)).toBe("aWXYZd");
	});

	test("each edit carries its server time and the range it inserted", () => {
		const replay = buildReplay({
			batches: [batch(typed("ab", 50), { clockKey: "page-1" })],
			blankText: "",
			timeOf: (b, perfMs) => ({
				serverMs: 1_000_000 + perfMs + (b.clockKey === "page-1" ? 0 : 1),
				precision: "exact",
				maxErrorMs: 0,
			}),
		});
		expect(replay.edits[1]?.time?.serverMs).toBe(1_000_150);
		expect(replay.edits[1]?.clockKey).toBe("page-1");
	});
});

test.describe("checking against the saved answer", () => {
	test("matches, differs or cannot be checked", () => {
		expect(
			checkReplay({ state: "complete", finalText: "a", answerText: "a" }),
		).toBe("matches");
		expect(
			checkReplay({ state: "complete", finalText: "a", answerText: "b" }),
		).toBe("differs");
		// A stopped history ends before the saved answer, so a difference proves nothing.
		expect(
			checkReplay({ state: "incomplete", finalText: "a", answerText: "b" }),
		).toBe("unverifiable");
		expect(
			checkReplay({ state: "incomplete", finalText: "a", answerText: "a" }),
		).toBe("matches");
		expect(checkReplay({ state: "none", finalText: "", answerText: "" })).toBe(
			"unverifiable",
		);
		expect(
			checkReplay({ state: "complete", finalText: "a", answerText: null }),
		).toBe("unverifiable");
	});
});

test.describe("playback clock", () => {
	test("short pauses take their real time, long ones a fixed break", () => {
		const replay = buildReplay({
			batches: [
				batch([
					edit(0, "a", { durationMs: 200 }),
					edit(1000, "b", { position: 1 }),
					edit(1000 + ACTIVE_IDLE_MS + 5000, "c", { position: 2 }),
				]),
			],
			blankText: "",
			timeOf: noClock,
		});
		const playback = playbackOf(replay.edits);
		expect(playback.starts).toEqual([0, 1000, 1000 + BREAK_PLAYBACK_MS]);
		expect(playback.breaks).toEqual([
			{
				beforeEdit: 2,
				at: 1000,
				kind: "pause",
				realMs: ACTIVE_IDLE_MS + 5000,
			},
		]);
		expect(playback.totalMs).toBe(1000 + BREAK_PLAYBACK_MS);
	});

	test("a change of page always breaks, with the real time when both ends are placed", () => {
		const replay = buildReplay({
			batches: [
				batch([edit(0, "a")], { sessionId: "s1", clockKey: "p1" }),
				batch([edit(10, "b", { position: 1 })], {
					sessionId: "s2",
					clockKey: "p2",
				}),
			],
			blankText: "",
			timeOf: (b, perfMs) => ({
				serverMs: (b.clockKey === "p1" ? 0 : 90_000) + perfMs,
				precision: "exact",
				maxErrorMs: 0,
			}),
		});
		const playback = playbackOf(replay.edits);
		expect(playback.breaks).toEqual([
			{ beforeEdit: 1, at: 0, kind: "page", realMs: 90_010 },
		]);
		expect(playback.starts).toEqual([0, BREAK_PLAYBACK_MS]);
	});

	test("the frame at a moment counts the edits done and the part of the one running", () => {
		const replay = buildReplay({
			batches: [
				batch([
					edit(0, "abcd", { durationMs: 400 }),
					edit(1000, "e", { position: 4 }),
				]),
			],
			blankText: "",
			timeOf: noClock,
		});
		const playback = playbackOf(replay.edits);
		expect(frameAt(playback, 0)).toEqual({ applied: 0, fraction: 0 });
		expect(frameAt(playback, 100)).toEqual({ applied: 0, fraction: 0.25 });
		expect(frameAt(playback, 400)).toEqual({ applied: 1, fraction: 0 });
		expect(frameAt(playback, 999)).toEqual({ applied: 1, fraction: 0 });
		expect(frameAt(playback, 1000)).toEqual({ applied: 2, fraction: 0 });
		expect(frameAt(playback, 5000)).toEqual({ applied: 2, fraction: 0 });
	});
});

test.describe("server time to edit", () => {
	test("the first edit at or after the time, or the end", () => {
		const replay = buildReplay({
			batches: [batch(typed("abc", 0, 0, 1000))],
			blankText: "",
			timeOf: (_, perfMs) => ({
				serverMs: 5000 + perfMs,
				precision: "exact",
				maxErrorMs: 0,
			}),
		});
		expect(editAtServerTime(replay.edits, 0)).toBe(0);
		expect(editAtServerTime(replay.edits, 6000)).toBe(1);
		expect(editAtServerTime(replay.edits, 6001)).toBe(2);
		expect(editAtServerTime(replay.edits, 99_999)).toBe(3);
	});
});

test.describe("highlight and timeline", () => {
	test("the changed range is found by common prefix and suffix", () => {
		expect(changedRange("abc", "aXYc")).toEqual({
			from: 1,
			to: 3,
			removed: "b",
		});
		expect(changedRange("abc", "abc")).toEqual({ from: 3, to: 3, removed: "" });
		expect(changedRange("", "new")).toEqual({ from: 0, to: 3, removed: "" });
		expect(changedRange("gone", "")).toEqual({
			from: 0,
			to: 0,
			removed: "gone",
		});
	});

	test("events go before the first segment that starts after them", () => {
		const batches = [
			batch([edit(0, "a"), edit(10, "XYZ", { position: 1, kind: "paste" })]),
		];
		const { segments } = segmentAnswerEdits({
			batches,
			markers: [],
			blankText: "",
			anchorText: null,
			answerText: null,
			incomplete: false,
			timeOf: (_, perfMs) => ({
				serverMs: 1000 + perfMs,
				precision: "exact",
				maxErrorMs: 0,
			}),
		});
		const items = timelineItems(segments, [
			{ kind: "late", serverMs: 5000 },
			{ kind: "early", serverMs: 500 },
			{ kind: "between", serverMs: 1005 },
		]);
		expect(
			items.map((item) =>
				item.type === "event" ? item.event.kind : `segment:${item.index}`,
			),
		).toEqual(["early", "segment:0", "between", "segment:1", "late"]);
	});
});

test.describe("what the timeline shows of each item", () => {
	test("times are relative to the start, with seconds always shown", () => {
		expect(relativeTime(0)).toBe("+0s");
		expect(relativeTime(7_400)).toBe("+7s");
		expect(relativeTime(185_000)).toBe("+3m 05s");
		expect(relativeTime(3_730_000)).toBe("+1h 02m 10s");
		expect(relativeTime(-12_000)).toBe("−12s");
	});

	test("a rebase shows the text it replaced, and the next segment starts from its base", () => {
		const batches = [
			batch(typed("ab", 0), { baseReason: "start", baseText: "" }),
			batch(typed("!", 1000, 2), {
				baseReason: "rebase",
				baseText: "XY",
				gapBefore: "input-lost",
			}),
		];
		const replay = buildReplay({ batches, blankText: "", timeOf: noClock });
		const { segments } = segmentAnswerEdits({
			batches,
			markers: [],
			blankText: "",
			anchorText: null,
			answerText: "XY!",
			incomplete: false,
			timeOf: noClock,
		});
		const gap = segments.find(
			(s) => s.type === "gap" && s.reason === "rebase",
		) as Extract<(typeof segments)[number], { type: "gap" }>;
		expect(gapTexts(replay, gap, "XY!")).toEqual({ before: "ab", after: "XY" });
		expect(textBefore(replay, 2)).toBe("XY");
		expect(textBefore(replay, 1)).toBe("a");
	});

	test("a final gap ends at the saved answer", () => {
		const batches = [batch(typed("ab", 0))];
		const replay = buildReplay({ batches, blankText: "", timeOf: noClock });
		expect(
			gapTexts(
				replay,
				{
					type: "gap",
					reason: "final",
					removed: 0,
					inserted: 1,
					markers: [],
					receivedAt: null,
					beforeEdit: 2,
					attention: ["gap"],
				},
				"abc",
			),
		).toEqual({ before: "ab", after: "abc" });
	});

	test("the pace needs a run of some seconds, the intervals need timing", () => {
		const run = {
			inserted: 60,
			startPerfMs: 0,
			endPerfMs: 30_000,
			timing: [4, 200, 400 * 4] as const,
		};
		expect(typingStats(run)).toEqual({
			charsPerMinute: 120,
			intervalMs: { mean: 200, deviation: 20 },
		});
		expect(typingStats({ ...run, endPerfMs: 500, timing: null })).toEqual({
			charsPerMinute: null,
			intervalMs: null,
		});
	});

	test("the activity adds up the units of each edit in the interval it starts in", () => {
		const replay = buildReplay({
			batches: [
				batch([
					edit(0, "ab"),
					edit(5, "XYZ", { position: 2, kind: "paste" }),
					edit(20, "", { position: 0, deleteCount: 1, kind: "delete" }),
				]),
			],
			blankText: "",
			timeOf: noClock,
		});
		const bins = activityBins(replay.edits, playbackOf(replay.edits), 2);
		expect(bins).toEqual([
			{ typing: 2, paste: 3, delete: 0, other: 0 },
			{ typing: 0, paste: 0, delete: 1, other: 0 },
		]);
	});
});

test("a gap is placed at the edit that follows it, not at the arrival that revealed it", () => {
	const batches = [
		batch(typed("ab", 0), {
			baseReason: "start",
			baseText: "seen",
			receivedAt: new Date(900_000),
		}),
	];
	const timeOf = (_: SegmentBatch, perfMs: number) => ({
		serverMs: 1000 + perfMs,
		precision: "exact" as const,
		maxErrorMs: 0,
	});
	const replay = buildReplay({ batches, blankText: "", timeOf });
	const { segments } = segmentAnswerEdits({
		batches,
		markers: [],
		blankText: "",
		anchorText: null,
		answerText: null,
		incomplete: false,
		timeOf,
	});
	const gap = segments[0] as (typeof segments)[number];
	expect(gap.type).toBe("gap");
	expect(segmentStartMs(gap, replay.edits)).toBe(1000);
	expect(segmentStartMs(gap)).toBe(900_000);
});
