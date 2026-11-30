/**
 * Shapes of attempt events: what the exam page records outside the answer
 * fields (focus, visibility, copy, paste) and sends with the edit history.
 *
 * An event is a tuple `[kind, perfMs, data?]`, `perfMs` being the
 * `performance.now()` of the page, rounded. Extra keys in `data` are dropped.
 */
import { z } from "zod";
import { INT32_MAX } from "./answer-edit";

/// Most events one event batch may carry; lives here, away from `@/core/constants`, because the page imports it.
export const MAX_ATTEMPT_EVENTS_PER_BATCH = 500;

/// A counter the database stores in an `Int` column.
const counter = z.number().int().min(0).max(INT32_MAX);

/// Events that carry no data.
export const plainAttemptEventKind = z.enum([
	"load",
	"pagehide",
	"hidden",
	"visible",
	"blur",
	"focus",
	"offline",
	"online",
	"fullscreen-on",
	"fullscreen-off",
]);

export const resizeEventData = z.object({ width: counter, height: counter });

/// A copy or a paste; never the text itself.
///
/// `source` is where it happened: a paste always happens in an answer.
/// `internal` marks text that stays among the answers of the page: a copy or a cut from an answer, or a paste or a drop of a text the student had copied from one.
export const clipboardEventData = z.object({
	question: z.string().max(200).optional(),
	source: z.enum(["statement", "answer", "other"]),
	length: counter,
	blocked: z.boolean(),
	internal: z.boolean().optional(),
});

export const attemptEventTuple = z.union([
	z.tuple([plainAttemptEventKind, counter]),
	z.tuple([z.literal("resize"), counter, resizeEventData]),
	z.tuple([z.enum(["copy", "paste"]), counter, clipboardEventData]),
]);

export const attemptEventKind = z.enum([
	...plainAttemptEventKind.options,
	"resize",
	"copy",
	"paste",
]);

/// One batch of events as the page sends it; the service refuses one over `MAX_ATTEMPT_EVENTS_PER_BATCH` as too large.
export const attemptEventBatchInput = z.object({
	version: z.literal(1),
	batchId: z.string().min(1).max(200),
	events: z.array(attemptEventTuple).min(1),
});

export type AttemptEventKind = z.infer<typeof attemptEventKind>;
export type AttemptEventTuple = z.infer<typeof attemptEventTuple>;
export type ClipboardEventData = z.infer<typeof clipboardEventData>;
export type AttemptEventBatchInput = z.infer<typeof attemptEventBatchInput>;
