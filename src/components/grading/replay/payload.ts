/**
 * The data of the replay island as one JSON string.
 *
 * Astro tags every value of an island's props, which triples the size of the
 * edit tuples; a string crosses as it is.
 */
import type { AnswerEditHistoryResult } from "@/core/schemas/answer-edit";

/// One event of the attempt as the replay shows it.
export interface ReplayEvent {
	kind: string;
	serverMs: number;
	/// Characters of a copy or paste.
	length: number | null;
	blocked: boolean;
	/// A copy from an answer, or a paste of text copied from one.
	internal: boolean;
}

export interface ReplayPayload {
	history: AnswerEditHistoryResult;
	events: ReplayEvent[];
}

/// Keys whose values are dates in the payload.
const DATE_KEYS = new Set(["receivedAt", "incompleteAt"]);

/** Writes the payload for the island. */
export function encodeReplayPayload(payload: ReplayPayload): string {
	return JSON.stringify(payload);
}

/** Reads the payload written by `encodeReplayPayload`, with its dates back. */
export function decodeReplayPayload(text: string): ReplayPayload {
	return JSON.parse(text, (key, value) =>
		DATE_KEYS.has(key) && typeof value === "string" ? new Date(value) : value,
	) as ReplayPayload;
}
