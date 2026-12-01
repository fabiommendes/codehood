/**
 * Fixed limits and durations, the same on every instance. Nothing here reads
 * the environment or the instance configuration, so the browser may import
 * it; settings of the running instance are in `@/config/instance`.
 */

/// The most the `text` of the fenced attachments of one question may sum to, in UTF-8 bytes.
export const MAX_FENCED_ATTACHMENT_BYTES = 256 * 1024;

/// How long a temporary clone token of a team member lasts, counted from its creation.
export const TEAM_TEMP_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

/** How long an unattached blob survives before garbage collection may take it. */
export const BLOB_GC_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * How long a practice session stays open.
 *
 * A student who answers the same question again within the window continues
 * the session they were in; after it, they start a new one.
 */
export const PRACTICE_SESSION_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * How long after an attempt's deadline the server still accepts an answer.
 *
 * It absorbs network latency, client retries and clock skew, so an answer typed
 * in time is not lost for being delivered a few seconds late. It is never shown
 * to students: their countdown still ends at the deadline.
 */
export const EXAM_ANSWER_GRACE_MS = 10_000;

/// How long after an attempt closes the server still stores edit-history batches.
export const ANSWER_HISTORY_LATE_MS = 30_000;

/// Largest text of one field the edit history keeps: the snapshot, a base text and the anchor, in UTF-8 bytes.
export const MAX_ANSWER_HISTORY_TEXT_BYTES = 128 * 1024;

/// Most edits one batch may carry.
export const MAX_ANSWER_HISTORY_BATCH_EDITS = 5000;

/// Largest JSON of one batch item, in UTF-8 bytes.
export const MAX_ANSWER_HISTORY_BATCH_BYTES = 512 * 1024;

/// Most edits the history of one attempt may hold.
export const MAX_ANSWER_HISTORY_ATTEMPT_EDITS = 100_000;

/// Most bytes the batches of one attempt may add up to.
export const MAX_ANSWER_HISTORY_ATTEMPT_BYTES = 4 * 1024 * 1024;

/// Bytes of items one append call processes before it answers `retry` to the rest.
export const MAX_ANSWER_HISTORY_REQUEST_BYTES = 2 * 1024 * 1024;

/// Most attempt events the history of one attempt may hold.
export const MAX_ATTEMPT_EVENTS = 20_000;

/// Most bytes the event batches of one attempt may add up to.
export const MAX_ATTEMPT_EVENT_BYTES = 1024 * 1024;
