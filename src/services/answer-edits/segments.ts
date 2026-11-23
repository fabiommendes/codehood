/**
 * Groups the edit history of one answer into segments: runs of edits, edits
 * that stand out on their own, and gaps where the history did not see the text
 * change. The summary and the replay read the same segments, so they never
 * disagree on a threshold.
 *
 * Only the tuples and the text lengths are read; nothing is replayed.
 */
import {
	type AnswerEdit,
	decodeEdits,
	type EditTiming,
	type InputKind,
} from "./codec";

/// The longest pause between two edits of a session that still counts as typing.
export const ACTIVE_IDLE_MS = 60_000;

/// Insertions of at least this many UTF-16 units are large.
export const LARGE_INSERTION_UNITS = 100;

/// An edit that removes at least this fraction of the text, and `WIPE_MIN_UNITS`, is a wipe.
export const WIPE_FRACTION = 0.5;

/// The fewest UTF-16 units a partial wipe removes; emptying the text is a wipe at any size.
export const WIPE_MIN_UNITS = 200;

/// Typing whose intervals vary less than this (standard deviation over mean) is regular.
export const REGULAR_RHYTHM_MAX_CV = 0.15;

/// The fewest intervals between keys the regular rhythm rule judges.
export const REGULAR_RHYTHM_MIN_INTERVALS = 30;

/// A stored `AnswerEditBatch`, as the segments read it.
export interface SegmentBatch {
	revision: number;
	sessionId: string;
	timeOriginMs: number;
	/// `EditTuple[]` as stored; decoding validates it.
	edits: unknown;
	receivedAt: Date;
	baseReason: "start" | "rebase" | null;
	baseText: string | null;
	gapBefore: string | null;
}

/// A stored `AnswerEditGap` marker.
export interface SegmentMarker {
	reason: string;
	receivedAt: Date;
}

/// An instant on the server's clock, with how far it can be from the truth.
export interface ServerTime {
	serverMs: number;
	precision: "exact" | "approximate";
	maxErrorMs: number;
}

/// Converts a time on the page's clock, in the batch that holds it, to the server's clock.
export type TimeOf = (batch: SegmentBatch, perfMs: number) => ServerTime | null;

/// Why a segment deserves a look, each from a rule of this module.
export type AttentionCode =
	| "paste"
	| "wipe"
	| "large-insertion"
	| "regular-rhythm"
	| "gap";

/// A run of edits of one kind, or one edit that stands out on its own.
export interface EditSegment {
	type: "edits";
	/// The input kind the page observed for every edit of the segment.
	kind: InputKind;
	/// Set when one edit stands out by its size: it is then the only edit.
	derived: "wipe" | "large-insertion" | null;
	/// Index of the first edit among all the edits of the field, in revision order.
	firstEdit: number;
	editCount: number;
	firstRevision: number;
	lastRevision: number;
	sessionId: string;
	/// UTF-16 units inserted and removed by the edits.
	inserted: number;
	removed: number;
	/// Start of the first edit and end of the last one, on the page's clock.
	startPerfMs: number;
	endPerfMs: number;
	start: ServerTime | null;
	end: ServerTime | null;
	/// Arrival of the batch of the first edit.
	receivedAt: Date;
	/// Intervals between keys of every edit, combined.
	timing: EditTiming | null;
	attention: AttentionCode[];
}

/// A stretch where the history did not see how the text changed.
export interface GapSegment {
	type: "gap";
	/**
	 * `start`: the first batch began from a text other than the blank answer.
	 * `rebase`: a batch replaced the text the server held.
	 * `marker`: the page reported a loss and the next batch went on as usual.
	 * `final`: the saved answer differs from the last text of the history.
	 * `limit`: a limit stopped the history.
	 */
	reason: "start" | "rebase" | "marker" | "final" | "limit";
	/// UTF-16 units the text lost and gained across the gap, by common prefix and suffix.
	removed: number;
	inserted: number;
	/// The page's markers merged into this gap.
	markers: SegmentMarker[];
	/// Arrival of the batch or marker that revealed the gap; `null` at the end.
	receivedAt: Date | null;
	/// Index of the edit that follows the gap; the edit count when none does.
	beforeEdit: number;
	attention: ["gap"];
}

export type Segment = EditSegment | GapSegment;

/// The segments of one field and the totals the summary shows.
export interface Segmentation {
	segments: Segment[];
	editCount: number;
	/// Time spent typing: intervals between starts, capped at `ACTIVE_IDLE_MS`, plus the duration of each session's last edit.
	activeMs: number;
	kinds: Record<InputKind, number>;
	pastes: { count: number; chars: number };
}

/**
 * Splits the history of one field into edit segments and gaps, in the order the text changed.
 *
 * Consecutive edits of one kind form a segment; a pause over
 * `ACTIVE_IDLE_MS`, a change of session or a gap opens another. An edit that
 * wipes the text or inserts a large block stands alone.
 *
 * @params batches The batches of the field, in revision order.
 * @params markers The field's gap markers.
 * @params blankText The answer the question starts from, or `null` when unknown.
 * @params anchorText The field's anchor text, or `null` when it has no anchor.
 * @params answerText The saved answer, or `null` when unanswered.
 * @params incomplete Whether a limit stopped the field or the whole attempt.
 * @params timeOf Converts a page time to the server's clock.
 */
export function segmentAnswerEdits(args: {
	batches: readonly SegmentBatch[];
	markers: readonly SegmentMarker[];
	blankText: string | null;
	anchorText: string | null;
	answerText: string | null;
	incomplete: boolean;
	timeOf: TimeOf;
}): Segmentation {
	const { batches, blankText, anchorText, answerText, incomplete, timeOf } =
		args;
	const markers = [...args.markers].sort(
		(a, b) => a.receivedAt.getTime() - b.receivedAt.getTime(),
	);
	const segments: Segment[] = [];
	const kinds = emptyKinds();
	const pastes = { count: 0, chars: 0 };
	const lastBySession = new Map<string, AnswerEdit>();
	let activeMs = 0;
	let editIndex = 0;
	let length = blankText?.length ?? 0;
	let markerIndex = 0;
	let open: {
		segment: EditSegment;
		last: AnswerEdit;
		batch: SegmentBatch;
	} | null = null;

	const close = () => {
		if (open) segments.push(finish(open.segment));
		open = null;
	};
	const pendingMarkers = (before: Date | null): SegmentMarker[] => {
		const taken: SegmentMarker[] = [];
		while (
			markerIndex < markers.length &&
			(before === null ||
				(markers[markerIndex] as SegmentMarker).receivedAt <= before)
		) {
			taken.push(markers[markerIndex++] as SegmentMarker);
		}
		return taken;
	};
	const gap = (
		reason: GapSegment["reason"],
		change: { removed: number; inserted: number },
		taken: SegmentMarker[],
		receivedAt: Date | null,
	) => {
		close();
		segments.push({
			type: "gap",
			reason,
			...change,
			markers: taken,
			receivedAt,
			beforeEdit: editIndex,
			attention: ["gap"],
		});
	};

	batches.forEach((batch, batchIndex) => {
		const taken = pendingMarkers(batch.receivedAt);
		if (batch.baseReason !== null && batch.baseText !== null) {
			if (
				batchIndex === 0 &&
				batch.baseReason === "start" &&
				blankText !== null &&
				batch.baseText !== blankText
			) {
				gap(
					"start",
					changeBetween(blankText, batch.baseText),
					[],
					batch.receivedAt,
				);
			}
			length = batch.baseText.length;
		}
		if (batch.baseReason === "rebase" && batch.gapBefore !== null) {
			gap(
				"rebase",
				changeBetween(batch.gapBefore, batch.baseText ?? ""),
				taken,
				batch.receivedAt,
			);
		} else if (taken.length > 0) {
			gap(
				"marker",
				{ removed: 0, inserted: 0 },
				taken,
				taken[0]?.receivedAt ?? null,
			);
		}

		const edits = decodeEdits({
			version: 1,
			timeOriginMs: batch.timeOriginMs,
			edits: batch.edits,
		});
		for (const edit of edits) {
			kinds[edit.kind]++;
			const inserted = edit.insertedText.length;
			if (edit.kind === "paste") {
				pastes.count++;
				pastes.chars += inserted;
			}
			const previous = lastBySession.get(batch.sessionId);
			if (previous) {
				activeMs += Math.min(
					Math.max(edit.startMs - previous.startMs, 0),
					ACTIVE_IDLE_MS,
				);
			}
			lastBySession.set(batch.sessionId, edit);

			const before = length;
			const removed = Math.min(edit.deleteCount, before);
			length = before - removed + inserted;
			const derived = isWipe(before, removed, length)
				? "wipe"
				: inserted >= LARGE_INSERTION_UNITS
					? "large-insertion"
					: null;

			const current = open as typeof open;
			const joins =
				current !== null &&
				derived === null &&
				current.segment.derived === null &&
				current.segment.kind === edit.kind &&
				current.segment.sessionId === batch.sessionId &&
				edit.startMs - (current.last.startMs + current.last.durationMs) <=
					ACTIVE_IDLE_MS;
			if (current && joins) {
				const segment = current.segment;
				segment.editCount++;
				segment.lastRevision = batch.revision;
				segment.inserted += inserted;
				segment.removed += removed;
				segment.endPerfMs = edit.startMs + edit.durationMs;
				segment.end = timeOf(batch, segment.endPerfMs);
				segment.timing = combineTiming(segment.timing, edit.timing);
				open = { segment, last: edit, batch };
			} else {
				close();
				const endPerfMs = edit.startMs + edit.durationMs;
				open = {
					segment: {
						type: "edits",
						kind: edit.kind,
						derived,
						firstEdit: editIndex,
						editCount: 1,
						firstRevision: batch.revision,
						lastRevision: batch.revision,
						sessionId: batch.sessionId,
						inserted,
						removed,
						startPerfMs: edit.startMs,
						endPerfMs,
						start: timeOf(batch, edit.startMs),
						end: timeOf(batch, endPerfMs),
						receivedAt: batch.receivedAt,
						timing: edit.timing,
						attention: [],
					},
					last: edit,
					batch,
				};
			}
			editIndex++;
		}
	});

	for (const edit of lastBySession.values()) activeMs += edit.durationMs;

	const trailing = pendingMarkers(null);
	const finalChange =
		anchorText !== null && answerText !== null && anchorText !== answerText
			? changeBetween(anchorText, answerText)
			: null;
	if (finalChange) {
		gap("final", finalChange, trailing, null);
	} else if (trailing.length > 0) {
		gap(
			incomplete ? "limit" : "marker",
			{ removed: 0, inserted: 0 },
			trailing,
			trailing[0]?.receivedAt ?? null,
		);
	}
	const last = segments.at(-1);
	if (incomplete && !(last?.type === "gap" && last.reason === "limit")) {
		gap("limit", { removed: 0, inserted: 0 }, [], null);
	}
	close();

	return { segments, editCount: editIndex, activeMs, kinds, pastes };
}

/**
 * Combines the interval statistics of two runs of keys, as if their samples were one.
 *
 * Returns `null` when neither run has statistics, and the other run when only one does.
 *
 * @example
 * combineTiming([2, 2, 2], [1, 5, 0]); // => [3, 3, 8]
 */
export function combineTiming(
	a: EditTiming | null,
	b: EditTiming | null,
): EditTiming | null {
	if (!a) return b;
	if (!b) return a;
	const count = a[0] + b[0];
	const delta = b[1] - a[1];
	const weight = b[0] / count;
	return [
		count,
		a[1] + delta * weight,
		a[2] + b[2] + delta * delta * a[0] * weight,
	];
}

/// Units removed from `before` and inserted to make `after`, found by their common prefix and suffix, which never overlap.
export function changeBetween(
	before: string,
	after: string,
): { removed: number; inserted: number } {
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
		removed: before.length - prefix - suffix,
		inserted: after.length - prefix - suffix,
	};
}

/// Whether an edit that took a text of `before` units to `after` units, removing `removed`, wiped it.
function isWipe(before: number, removed: number, after: number): boolean {
	if (removed === 0) return false;
	if (after === 0) return true;
	return removed >= WIPE_MIN_UNITS && removed >= WIPE_FRACTION * before;
}

/// Fills in the attention points of a finished edit segment.
function finish(segment: EditSegment): EditSegment {
	const attention: AttentionCode[] = [];
	if (segment.kind === "paste") attention.push("paste");
	if (segment.derived === "wipe") attention.push("wipe");
	if (segment.inserted >= LARGE_INSERTION_UNITS && segment.editCount === 1) {
		attention.push("large-insertion");
	}
	if (isRegular(segment.timing)) attention.push("regular-rhythm");
	segment.attention = attention;
	return segment;
}

/// Whether interval statistics are numerous and steady enough to be called regular.
function isRegular(timing: EditTiming | null): boolean {
	if (!timing) return false;
	const [count, mean, m2] = timing;
	if (count < REGULAR_RHYTHM_MIN_INTERVALS || mean <= 0) return false;
	const cv = Math.sqrt(m2 / (count - 1)) / mean;
	return cv < REGULAR_RHYTHM_MAX_CV;
}

function emptyKinds(): Record<InputKind, number> {
	return {
		typing: 0,
		paste: 0,
		delete: 0,
		undo: 0,
		redo: 0,
		composition: 0,
		other: 0,
	};
}
