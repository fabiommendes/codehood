/**
 * What the instructor reads about how one answer was typed, computed from the
 * segments of its history without replaying it.
 */
import type { AnswerEditSummary } from "@/core/schemas/answer-edit";
import {
	ACTIVE_IDLE_MS,
	LARGE_INSERTION_UNITS,
	type SegmentBatch,
	type SegmentMarker,
	segmentAnswerEdits,
} from "./segments";

export type { AnswerEditSummary };
export { ACTIVE_IDLE_MS, LARGE_INSERTION_UNITS };

/// Most large insertions a summary lists.
export const MAX_LARGE_INSERTIONS = 20;

/// The columns of a stored `AnswerEditBatch` the summary reads.
export type SummaryBatch = Omit<SegmentBatch, "revision">;

/// A stored `AnswerEditGap` marker.
export type SummaryMarker = SegmentMarker;

type Gap = AnswerEditSummary["gaps"][number];

/**
 * Summarizes the edit history of one answer: active time, arrival times, edits per kind, pastes, large insertions, gaps and completeness.
 *
 * Every wall-clock time is the arrival time of a batch or marker; the session
 * clock of the edits is used only for durations.
 *
 * @params batches The batches of the field, in revision order.
 * @params blankText The answer the question starts from, or `null` when unknown.
 * @params anchorText The field's anchor text, or `null` when it has no anchor.
 * @params answerText The text of the last submission, or `null` when unanswered.
 * @params incomplete Whether a limit stopped the field or the whole attempt.
 */
export function summarizeAnswerEdits(args: {
	batches: readonly SummaryBatch[];
	markers: readonly SummaryMarker[];
	blankText?: string | null;
	anchorText: string | null;
	answerText: string | null;
	incomplete: boolean;
}): AnswerEditSummary {
	const { batches, incomplete } = args;
	const result = segmentAnswerEdits({
		...args,
		batches: batches.map((batch, i) => ({ ...batch, revision: i + 1 })),
		blankText: args.blankText ?? null,
		timeOf: () => null,
	});

	const largeInsertions: AnswerEditSummary["largeInsertions"] = [];
	const gaps: Gap[] = [];
	for (const segment of result.segments) {
		if (segment.type === "edits") {
			if (
				segment.attention.includes("large-insertion") &&
				largeInsertions.length < MAX_LARGE_INSERTIONS
			) {
				largeInsertions.push({
					kind: segment.kind,
					length: segment.inserted,
					receivedAt: segment.receivedAt,
				});
			}
			continue;
		}
		if (segment.reason === "start") {
			gaps.push({
				type: "start",
				removed: segment.removed,
				inserted: segment.inserted,
			});
			continue;
		}
		for (const marker of segment.markers)
			gaps.push({ type: "marker", ...marker });
		if (segment.reason === "rebase") {
			gaps.push({
				type: "rebase",
				removed: segment.removed,
				inserted: segment.inserted,
				receivedAt: segment.receivedAt as Date,
			});
		} else if (segment.reason === "final") {
			gaps.push({
				type: "final",
				removed: segment.removed,
				inserted: segment.inserted,
			});
		}
	}

	return {
		state: incomplete ? "incomplete" : batches.length > 0 ? "complete" : "none",
		activeMs: result.activeMs,
		firstAt: batches[0]?.receivedAt ?? null,
		lastAt: batches.at(-1)?.receivedAt ?? null,
		kinds: result.kinds,
		pastes: result.pastes,
		largeInsertions,
		gaps,
	};
}
