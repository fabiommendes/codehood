import type { AnswerEditEventsResult } from "@/core/schemas/answer-edit";
import type { ClipboardEventData } from "@/core/schemas/attempt-event";

/// One event as the events operation of the answer edit service returns it.
type StoredEvent = AnswerEditEventsResult["events"][number];

/** A copy or a paste of one question, with the time it happened on the server clock. */
export interface QuestionClipboardEvent {
	kind: "copy" | "paste";
	length: number;
	blocked: boolean;
	/// Text that stayed among the answers: copied from an answer, or pasted after such a copy.
	internal: boolean;
	serverMs: number;
}

/** What an attempt's events say about the student's time away from the answer fields. */
export interface AttemptTelemetry {
	/// Milliseconds the page was hidden.
	hiddenMs: number;
	/// How many times the page lost focus.
	blurs: number;
	/// How many times the page entered full screen.
	fullscreenEntries: number;
	/// How many times the window was resized.
	resizes: number;
	/// Copies and pastes by question slug, oldest first.
	clipboard: Map<string, QuestionClipboardEvent[]>;
}

/**
 * Totals the events of an attempt: time hidden, focus losses, full screen entries, resizes and the copies and pastes of each question.
 *
 * A `hidden` without a later `visible` lasts until `endMs`, the end of the attempt; without one it counts as zero.
 * A `load` of another page closes it too, since a reloaded or reopened page emits no `visible`; a page that loads hidden records a `hidden` of its own, which reopens it.
 * At the same instant a `load` comes first, so that `hidden` follows the load it belongs to.
 * A second `hidden` before a `visible` does not restart the count.
 */
export function attemptTelemetry(
	events: readonly StoredEvent[],
	endMs: number | null,
): AttemptTelemetry {
	const sorted = [...events].sort(
		(a, b) =>
			a.serverMs - b.serverMs ||
			Number(b.kind === "load") - Number(a.kind === "load"),
	);
	const telemetry: AttemptTelemetry = {
		hiddenMs: 0,
		blurs: 0,
		fullscreenEntries: 0,
		resizes: 0,
		clipboard: new Map(),
	};
	let hiddenSince: number | null = null;
	let hiddenPage: string | null = null;
	for (const event of sorted) {
		switch (event.kind) {
			case "hidden":
				if (hiddenSince === null) {
					hiddenSince = event.serverMs;
					hiddenPage = event.pageId;
				}
				break;
			case "load":
				if (hiddenSince !== null && event.pageId !== hiddenPage) {
					telemetry.hiddenMs += Math.max(0, event.serverMs - hiddenSince);
					hiddenSince = null;
				}
				break;
			case "visible":
				if (hiddenSince !== null) {
					telemetry.hiddenMs += Math.max(0, event.serverMs - hiddenSince);
					hiddenSince = null;
				}
				break;
			case "blur":
				telemetry.blurs += 1;
				break;
			case "fullscreen-on":
				telemetry.fullscreenEntries += 1;
				break;
			case "resize":
				telemetry.resizes += 1;
				break;
			case "copy":
			case "paste": {
				const data = event.data as Partial<ClipboardEventData> | null;
				const question = data?.question;
				if (!question) break;
				const list = telemetry.clipboard.get(question) ?? [];
				list.push({
					kind: event.kind,
					length: data.length ?? 0,
					blocked: data.blocked ?? false,
					internal: data.internal === true,
					serverMs: event.serverMs,
				});
				telemetry.clipboard.set(question, list);
				break;
			}
		}
	}
	if (hiddenSince !== null && endMs !== null) {
		telemetry.hiddenMs += Math.max(0, endMs - hiddenSince);
	}
	return telemetry;
}

/** The counts of a question's copies and pastes and the first few of them, for a list that stays short. */
export interface ClipboardSummary {
	copies: number;
	pastes: number;
	/// Copies and pastes of text that stayed among the answers, counted in `copies` and `pastes` too.
	internal: number;
	shown: readonly QuestionClipboardEvent[];
	/// Events left out of `shown`.
	more: number;
}

/** Counts a question's copies and pastes and keeps the first `limit` of them to list. */
export function clipboardSummary(
	events: readonly QuestionClipboardEvent[],
	limit = 10,
): ClipboardSummary {
	const copies = events.filter((event) => event.kind === "copy").length;
	return {
		copies,
		pastes: events.length - copies,
		internal: events.filter((event) => event.internal).length,
		shown: events.slice(0, limit),
		more: Math.max(0, events.length - limit),
	};
}
