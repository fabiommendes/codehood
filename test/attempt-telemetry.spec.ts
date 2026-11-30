import { expect, test } from "@playwright/test";
import {
	attemptTelemetry,
	clipboardSummary,
	type QuestionClipboardEvent,
} from "@/services/attempt-telemetry";

const at = (
	kind: string,
	serverMs: number,
	data: unknown = null,
	pageId = "p",
): Parameters<typeof attemptTelemetry>[0][number] => ({
	kind,
	perfMs: serverMs,
	pageId,
	serverMs,
	precision: "exact",
	maxErrorMs: 0,
	data,
});

test("a hidden followed by a visible adds the time between them", () => {
	const result = attemptTelemetry(
		[at("hidden", 1_000), at("visible", 4_000)],
		null,
	);

	expect(result.hiddenMs).toBe(3_000);
});

test("several pairs add up", () => {
	const result = attemptTelemetry(
		[
			at("hidden", 1_000),
			at("visible", 2_000),
			at("hidden", 5_000),
			at("visible", 9_000),
		],
		null,
	);

	expect(result.hiddenMs).toBe(5_000);
});

test("a hidden without a visible lasts until the end of the attempt", () => {
	const result = attemptTelemetry([at("hidden", 1_000)], 11_000);

	expect(result.hiddenMs).toBe(10_000);
});

test("a hidden without a visible and without an end counts as nothing", () => {
	expect(attemptTelemetry([at("hidden", 1_000)], null).hiddenMs).toBe(0);
});

test("a second hidden before a visible does not restart the count", () => {
	const result = attemptTelemetry(
		[at("hidden", 1_000), at("hidden", 3_000), at("visible", 4_000)],
		null,
	);

	expect(result.hiddenMs).toBe(3_000);
});

test("events out of order are placed by their server time", () => {
	const result = attemptTelemetry(
		[at("visible", 4_000), at("hidden", 1_000)],
		null,
	);

	expect(result.hiddenMs).toBe(3_000);
});

test("blurs, full screen entries and resizes are counted", () => {
	const result = attemptTelemetry(
		[
			at("blur", 1),
			at("focus", 2),
			at("blur", 3),
			at("fullscreen-on", 4),
			at("fullscreen-off", 5),
			at("resize", 6, { width: 1, height: 1 }),
			at("resize", 7, { width: 2, height: 2 }),
			at("resize", 8, { width: 3, height: 3 }),
		],
		null,
	);

	expect(result).toMatchObject({
		blurs: 2,
		fullscreenEntries: 1,
		resizes: 3,
	});
});

test("copies and pastes are grouped by question in time order", () => {
	const clip = (
		question: string,
		length: number,
		blocked: boolean,
		internal?: boolean,
	) => ({
		question,
		source: "answer",
		length,
		blocked,
		...(internal === undefined ? {} : { internal }),
	});
	const result = attemptTelemetry(
		[
			at("paste", 30, clip("b", 5, true)),
			at("copy", 10, clip("a", 21, false)),
			at("paste", 20, clip("a", 320, false, true)),
			at("copy", 40, { source: "other", length: 3, blocked: false }),
		],
		null,
	);

	expect(result.clipboard.get("a")).toEqual([
		{ kind: "copy", length: 21, blocked: false, internal: false, serverMs: 10 },
		{
			kind: "paste",
			length: 320,
			blocked: false,
			internal: true,
			serverMs: 20,
		},
	]);
	expect(result.clipboard.get("b")).toEqual([
		{ kind: "paste", length: 5, blocked: true, internal: false, serverMs: 30 },
	]);
	expect(result.clipboard.size).toBe(2);
});

test("no events give a zeroed result", () => {
	expect(attemptTelemetry([], null)).toEqual({
		hiddenMs: 0,
		blurs: 0,
		fullscreenEntries: 0,
		resizes: 0,
		clipboard: new Map(),
	});
});

test("a load of another page closes the hidden time of the page before it", () => {
	const result = attemptTelemetry(
		[
			at("load", 0, null, "a"),
			at("hidden", 60_000, null, "a"),
			at("load", 90_000, null, "b"),
		],
		3_600_000,
	);

	expect(result.hiddenMs).toBe(30_000);
});

test("a page that loads hidden keeps the hidden time open from its load", () => {
	const before = at("load", 0, null, "a");
	const away = at("hidden", 60_000, null, "a");
	const load = at("load", 61_000, null, "b");
	const hidden = at("hidden", 61_000, null, "b");
	// The two events of the new page share a millisecond, in either order.
	for (const order of [
		[before, away, load, hidden],
		[before, away, hidden, load],
	]) {
		expect(attemptTelemetry(order, 1_261_000).hiddenMs).toBe(1_201_000);
	}
});

test("a load of the same page leaves the hidden time open", () => {
	const result = attemptTelemetry(
		[
			at("hidden", 1_000, null, "a"),
			at("load", 2_000, null, "a"),
			at("visible", 5_000, null, "a"),
		],
		null,
	);

	expect(result.hiddenMs).toBe(4_000);
});

test("the clipboard summary counts every event and lists only the first ones", () => {
	const events: QuestionClipboardEvent[] = Array.from(
		{ length: 25 },
		(_, i) => ({
			kind: i % 5 === 0 ? "copy" : "paste",
			length: i,
			blocked: false,
			internal: i % 2 === 0,
			serverMs: i,
		}),
	);

	const summary = clipboardSummary(events, 10);

	expect(summary.copies).toBe(5);
	expect(summary.pastes).toBe(20);
	expect(summary.internal).toBe(13);
	expect(summary.shown.map((event) => event.serverMs)).toEqual([
		0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
	]);
	expect(summary.more).toBe(15);
});

test("a short clipboard list is shown whole", () => {
	const events: QuestionClipboardEvent[] = [
		{ kind: "copy", length: 1, blocked: false, internal: false, serverMs: 1 },
	];

	expect(clipboardSummary(events)).toEqual({
		copies: 1,
		pastes: 0,
		internal: 0,
		shown: events,
		more: 0,
	});
});
