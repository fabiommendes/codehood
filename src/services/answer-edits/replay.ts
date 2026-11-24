/**
 * Rebuilds the text of one answer at any of its edits and lays the edits on a
 * playback clock, for the replay screen. Pure, so it runs in the browser.
 *
 * The playback clock is the page clock of the edits with every pause longer
 * than `ACTIVE_IDLE_MS`, and every change of page, squeezed into a break of
 * `BREAK_PLAYBACK_MS`: a reply typed over an hour plays in minutes.
 */
import { type AnswerEdit, decodeEdits } from "./codec";
import {
	ACTIVE_IDLE_MS,
	type Segment,
	type SegmentBatch,
	type ServerTime,
	type TimeOf,
} from "./segments";

/// Edits between two texts kept in memory; `textAt` replays at most this many.
export const SNAPSHOT_EVERY = 1000;

/// Playback time a long pause or a change of page takes, in ms.
export const BREAK_PLAYBACK_MS = 1500;

/// One edit of the answer, with where it came from.
export interface ReplayEdit extends AnswerEdit {
	/// Position among all the edits of the answer.
	index: number;
	/// Index of its batch among the batches given.
	batch: number;
	revision: number;
	sessionId: string;
	/// The page clock the edit was timed by.
	clockKey: string;
	/// Start of the edit on the server clock, or `null` when it cannot be placed.
	time: ServerTime | null;
	/// The text its batch started from, set on the first edit of a batch with a base.
	reset: string | null;
}

/// The edits of an answer and its text after any number of them.
export interface Replay {
	edits: readonly ReplayEdit[];
	initialText: string;
	/// The text the history ends with: `lastText`, or the base of a batch with no edits after it.
	finalText: string;
	/// The text after every edit.
	lastText: string;
	/// The text after the first `count` edits.
	textAt(count: number): string;
	/// The text after `count` edits and the first `fraction` of the text the next one inserts.
	partialText(count: number, fraction: number): string;
}

/**
 * Decodes the batches of one answer and prepares its text at every edit.
 *
 * Keeps a text every `SNAPSHOT_EVERY` edits, so `textAt` never replays more
 * than that many.
 *
 * @throws {TypeError} If a batch does not decode or an edit falls outside the text.
 */
export function buildReplay(args: {
	batches: readonly SegmentBatch[];
	blankText: string;
	timeOf: TimeOf;
}): Replay {
	const edits: ReplayEdit[] = [];
	let pendingReset: string | null = null;
	args.batches.forEach((batch, batchIndex) => {
		if (batch.baseReason !== null && batch.baseText !== null) {
			pendingReset = batch.baseText;
		}
		const decoded = decodeEdits({
			version: 1,
			timeOriginMs: batch.timeOriginMs,
			edits: batch.edits,
		});
		for (const edit of decoded) {
			edits.push({
				...edit,
				index: edits.length,
				batch: batchIndex,
				revision: batch.revision,
				sessionId: batch.sessionId,
				clockKey: batch.clockKey ?? batch.sessionId,
				time: args.timeOf(batch, edit.startMs),
				reset: pendingReset,
			});
			pendingReset = null;
		}
	});

	const initialText = args.blankText;
	const snapshots: string[] = [initialText];
	let text = initialText;
	for (const edit of edits) {
		text = apply(text, edit);
		if ((edit.index + 1) % SNAPSHOT_EVERY === 0) snapshots.push(text);
	}
	const finalText = pendingReset ?? text;

	const textAt = (count: number): string => {
		const n = Math.max(0, Math.min(count, edits.length));
		if (n === edits.length) return finalText;
		const at = Math.floor(n / SNAPSHOT_EVERY);
		let current = snapshots[at] as string;
		for (let i = at * SNAPSHOT_EVERY; i < n; i++) {
			current = apply(current, edits[i] as ReplayEdit);
		}
		return current;
	};
	const partialText = (count: number, fraction: number): string => {
		const next = edits[count];
		if (!next) return textAt(count);
		const units = Math.round(
			Math.max(0, Math.min(fraction, 1)) * next.insertedText.length,
		);
		return apply(textAt(count), {
			...next,
			insertedText: next.insertedText.slice(0, units),
		});
	};
	return { edits, initialText, finalText, lastText: text, textAt, partialText };
}

/// Whether the text rebuilt from the history is the saved answer.
export type ReplayCheck = "matches" | "differs" | "unverifiable";

/**
 * Compares the rebuilt text with the saved answer.
 *
 * A stopped history ends before the answer does, so a difference there proves
 * nothing; neither does an answer that was never saved.
 */
export function checkReplay(args: {
	state: "complete" | "incomplete" | "none";
	finalText: string;
	answerText: string | null;
}): ReplayCheck {
	if (args.state === "none" || args.answerText === null) return "unverifiable";
	if (args.finalText === args.answerText) return "matches";
	return args.state === "incomplete" ? "unverifiable" : "differs";
}

/// A stretch of real time the playback skips.
export interface PlaybackBreak {
	/// The edit that follows the break.
	beforeEdit: number;
	/// Where the break starts on the playback clock.
	at: number;
	/// `pause`: no edit for longer than `ACTIVE_IDLE_MS`; `page`: the next edit came from another page load.
	kind: "pause" | "page";
	/// Real duration of the break, or `null` when one side cannot be placed.
	realMs: number | null;
}

/// The edits on the playback clock.
export interface Playback {
	starts: readonly number[];
	ends: readonly number[];
	breaks: readonly PlaybackBreak[];
	totalMs: number;
}

/**
 * Places the edits on the playback clock.
 *
 * Within a page, the time between two edits is kept up to `ACTIVE_IDLE_MS`,
 * measured on the server clock when both are placed; a longer pause and any
 * change of page take `BREAK_PLAYBACK_MS`. An edit lasts its own duration.
 */
export function playbackOf(edits: readonly ReplayEdit[]): Playback {
	const starts: number[] = [];
	const ends: number[] = [];
	const breaks: PlaybackBreak[] = [];
	let clock = 0;
	let previous: ReplayEdit | null = null;
	for (const edit of edits) {
		if (previous) {
			const previousEnd = previous.startMs + previous.durationMs;
			const placed = edit.time && previous.time;
			const realMs = placed
				? (edit.time as ServerTime).serverMs -
					((previous.time as ServerTime).serverMs + previous.durationMs)
				: null;
			const samePage =
				edit.clockKey === previous.clockKey &&
				edit.sessionId === previous.sessionId;
			const idle = samePage
				? Math.max(realMs ?? edit.startMs - previousEnd, 0)
				: null;
			if (idle === null || idle > ACTIVE_IDLE_MS) {
				breaks.push({
					beforeEdit: edit.index,
					at: clock,
					kind: samePage ? "pause" : "page",
					realMs: samePage ? idle : realMs,
				});
				clock += BREAK_PLAYBACK_MS;
			} else {
				clock += idle;
			}
		}
		starts.push(clock);
		clock += edit.durationMs;
		ends.push(clock);
		previous = edit;
	}
	return { starts, ends, breaks, totalMs: clock };
}

/**
 * The edits done at `playbackMs` and how much of the next one is running.
 *
 * An edit with no duration is done as soon as it starts.
 *
 * @example
 * frameAt(playback, 0); // => { applied: 0, fraction: 0 }
 */
export function frameAt(
	playback: Playback,
	playbackMs: number,
): { applied: number; fraction: number } {
	const { starts, ends } = playback;
	// The number of edits that started at or before `playbackMs`.
	let low = 0;
	let high = starts.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		if ((starts[mid] as number) <= playbackMs) low = mid + 1;
		else high = mid;
	}
	if (low === 0) return { applied: 0, fraction: 0 };
	const last = low - 1;
	const end = ends[last] as number;
	const start = starts[last] as number;
	if (playbackMs >= end) return { applied: low, fraction: 0 };
	return { applied: last, fraction: (playbackMs - start) / (end - start) };
}

/**
 * The number of edits done before the server time `serverMs`: the index of the first edit at or after it.
 *
 * Edits that cannot be placed never match.
 */
export function editAtServerTime(
	edits: readonly ReplayEdit[],
	serverMs: number,
): number {
	const found = edits.findIndex(
		(edit) => edit.time !== null && edit.time.serverMs >= serverMs,
	);
	return found < 0 ? edits.length : found;
}

/// What changed between two texts: the range of `after` that is new and the text of `before` it replaced.
export interface TextChange {
	from: number;
	to: number;
	removed: string;
}

/**
 * The range of `after` that differs from `before`, and what it replaced, by their common prefix and suffix.
 *
 * @example
 * changedRange("abc", "aXYc"); // => { from: 1, to: 3, removed: "b" }
 */
export function changedRange(before: string, after: string): TextChange {
	const shortest = Math.min(before.length, after.length);
	let prefix = 0;
	while (prefix < shortest && before[prefix] === after[prefix]) prefix++;
	let suffix = 0;
	while (
		suffix < shortest - prefix &&
		before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
	) {
		suffix++;
	}
	return {
		from: prefix,
		to: after.length - suffix,
		removed: before.slice(prefix, before.length - suffix),
	};
}

/**
 * The text right before edit `count` runs, with the base of its batch when it has one.
 *
 * A batch with a base replaces the text before its first edit, so the text an
 * edit segment starts from is that base, not what the edits before it left.
 */
export function textBefore(replay: Replay, count: number): string {
	return replay.edits[count]?.reset ?? replay.textAt(count);
}

/**
 * The text on each side of a gap: what the history had and what it found next.
 *
 * A `final` gap ends at the saved answer; the others at the base of the batch
 * that follows. A gap the text did not cross has the same text on both sides.
 */
export function gapTexts(
	replay: Replay,
	segment: Extract<Segment, { type: "gap" }>,
	answerText: string | null,
): { before: string; after: string } {
	if (segment.reason === "final") {
		return { before: replay.finalText, after: answerText ?? "" };
	}
	const next = replay.edits[segment.beforeEdit];
	if (next?.reset != null) {
		return { before: replay.textAt(segment.beforeEdit), after: next.reset };
	}
	if (!next && replay.finalText !== replay.lastText) {
		return { before: replay.lastText, after: replay.finalText };
	}
	const same = replay.textAt(segment.beforeEdit);
	return { before: same, after: same };
}

/**
 * A duration from the start of the attempt, signed, with seconds always shown.
 *
 * @example
 * relativeTime(7_400); // => "+7s"
 * relativeTime(185_000); // => "+3m 05s"
 * relativeTime(3_730_000); // => "+1h 02m 10s"
 */
export function relativeTime(ms: number): string {
	const sign = ms < 0 ? "−" : "+";
	const total = Math.floor(Math.abs(ms) / 1000);
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const seconds = total % 60;
	const two = (n: number) => String(n).padStart(2, "0");
	if (hours > 0) return `${sign}${hours}h ${two(minutes)}m ${two(seconds)}s`;
	if (minutes > 0) return `${sign}${minutes}m ${two(seconds)}s`;
	return `${sign}${seconds}s`;
}

/// How a run of typing went: its pace and the spread of the intervals between keys.
export interface TypingStats {
	/// Units inserted per minute over the run, or `null` when it is too short to tell.
	charsPerMinute: number | null;
	/// Mean and standard deviation of the intervals between keys, or `null` without timing.
	intervalMs: { mean: number; deviation: number } | null;
}

/// The shortest run, in ms, whose pace is worth a number.
const PACE_MIN_MS = 2000;

/**
 * The pace and key intervals of an edit segment.
 *
 * @example
 * typingStats({ ...segment, inserted: 60, startPerfMs: 0, endPerfMs: 30_000 }).charsPerMinute; // => 120
 */
export function typingStats(
	segment: Pick<
		Extract<Segment, { type: "edits" }>,
		"inserted" | "startPerfMs" | "endPerfMs" | "timing"
	>,
): TypingStats {
	const duration = segment.endPerfMs - segment.startPerfMs;
	const timing = segment.timing;
	return {
		charsPerMinute:
			duration >= PACE_MIN_MS
				? Math.round((segment.inserted / duration) * 60_000)
				: null,
		intervalMs: timing
			? { mean: timing[1], deviation: Math.sqrt(timing[2] / timing[0]) }
			: null,
	};
}

/// The units an interval of the playback changed, by the kind of the edits.
export interface ActivityBin {
	typing: number;
	paste: number;
	delete: number;
	other: number;
}

/**
 * Splits the playback into `count` equal intervals and adds up the units each edit inserted and removed in the one it starts in.
 */
export function activityBins(
	edits: readonly ReplayEdit[],
	playback: Playback,
	count: number,
): ActivityBin[] {
	const bins: ActivityBin[] = Array.from({ length: count }, () => ({
		typing: 0,
		paste: 0,
		delete: 0,
		other: 0,
	}));
	const span = Math.max(playback.totalMs, 1);
	for (const edit of edits) {
		const at = playback.starts[edit.index] ?? 0;
		const bin = bins[Math.min(count - 1, Math.floor((at / span) * count))];
		if (!bin) continue;
		const units = edit.insertedText.length + edit.deleteCount;
		const kind =
			edit.kind === "typing" || edit.kind === "composition"
				? "typing"
				: edit.kind === "paste" || edit.kind === "delete"
					? edit.kind
					: "other";
		bin[kind] += units;
	}
	return bins;
}

/// An item of the attempt's telemetry, on the server clock.
export interface TimelineEvent {
	kind: string;
	serverMs: number;
}

/// One line of the replay's timeline: a segment of the answer or an event of the attempt.
export type TimelineItem<E extends TimelineEvent = TimelineEvent> =
	| { type: "segment"; segment: Segment; index: number }
	| { type: "event"; event: E };

/**
 * Lays the events of the attempt between the segments of the answer, by server time.
 *
 * The segments keep their order; an event goes before the first segment that
 * starts after it. A segment with no time never moves an event.
 */
export function timelineItems<E extends TimelineEvent>(
	segments: readonly Segment[],
	events: readonly E[],
	edits: readonly ReplayEdit[] = [],
): TimelineItem<E>[] {
	const pending = [...events].sort((a, b) => a.serverMs - b.serverMs);
	const items: TimelineItem<E>[] = [];
	let next = 0;
	segments.forEach((segment, index) => {
		const at = segmentStartMs(segment, edits);
		if (at !== null) {
			while (next < pending.length && (pending[next] as E).serverMs < at) {
				items.push({ type: "event", event: pending[next++] as E });
			}
		}
		items.push({ type: "segment", segment, index });
	});
	while (next < pending.length) {
		items.push({ type: "event", event: pending[next++] as E });
	}
	return items;
}

/**
 * When a segment starts on the server clock: its first edit, or for a gap the edit that follows it.
 *
 * A gap with no placed edit after it falls back to the arrival that revealed
 * it, which can be much later than the edits it holds.
 */
export function segmentStartMs(
	segment: Segment,
	edits: readonly ReplayEdit[] = [],
): number | null {
	if (segment.type === "edits") return segment.start?.serverMs ?? null;
	const next = edits[segment.beforeEdit]?.time;
	return next ? next.serverMs : (segment.receivedAt?.getTime() ?? null);
}

/// Applies one edit to `text`; out of bounds edits are a broken history.
function apply(
	text: string,
	edit: {
		position: number;
		deleteCount: number;
		insertedText: string;
		reset?: string | null;
	},
): string {
	const base = edit.reset ?? text;
	if (
		edit.position > base.length ||
		edit.deleteCount > base.length - edit.position
	) {
		throw new TypeError("Replacement exceeds document bounds");
	}
	return (
		base.slice(0, edit.position) +
		edit.insertedText +
		base.slice(edit.position + edit.deleteCount)
	);
}
