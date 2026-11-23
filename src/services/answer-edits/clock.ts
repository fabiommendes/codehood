/**
 * The server clock of an attempt: how the `performance.now()` of each page load
 * maps to the server's UTC time.
 *
 * Each request carries the page clock at its send (`sentPerfMs`) and the server
 * stamps its arrival (`receivedAt`). The smallest `receivedAt - sentPerfMs` of a
 * page is the offset, as in the minimum filter of NTP: the fastest request
 * weighs and a late retry does not. Pure, so it runs in the browser too.
 */
import { decodeEdits } from "./codec";

/// A request jump of the student's wall clock (ms) past which a new segment starts.
const SEGMENT_JUMP_MS = 1000;

/// Longest interval between two collections of a monitor (ms), the error of data from before the time axis.
const MAX_COLLECTION_INTERVAL_MS = 65_000;

/// One request as the clock sees it.
export interface ClockSample {
	/// The page load that sent it; null for data from before the time axis.
	pageId: string | null;
	sessionId: string;
	receivedAt: Date;
	/// The page clock at the send; null for data from before the time axis.
	sentPerfMs: number | null;
	clientSentAt: Date | null;
	/// The page clock at the end of the last edit of a batch with no `sentPerfMs`.
	lastEditPerfMs: number | null;
}

/// A stretch of one page clock that maps to the server clock by a single offset.
export interface ClockSegment {
	/// The `pageId`, or the `sessionId` in data from before the time axis.
	key: string;
	fromPerfMs: number;
	toPerfMs: number;
	/// Server time minus page time, in ms.
	offsetMs: number;
	precision: "exact" | "approximate";
	maxErrorMs: number;
	/// The smallest `receivedAt - clientSentAt` of the segment, for display only.
	clientSkewMs: number | null;
}

export interface ServerClock {
	version: 1;
	segments: readonly ClockSegment[];
}

/// The fields of a stored batch that `clockSamplesOf` reads; `edits` is only needed when `sentPerfMs` is null.
export interface ClockBatchRow {
	sessionId: string;
	timeOriginMs: number;
	edits?: unknown;
	pageId: string | null;
	sentPerfMs: number | null;
	clientSentAt: Date | null;
	receivedAt: Date;
}

/// The fields of a stored gap marker or telemetry batch that `clockSamplesOf` reads.
export interface ClockEventRow {
	pageId: string | null;
	sentPerfMs: number | null;
	clientSentAt: Date | null;
	receivedAt: Date;
}

/**
 * Builds the clock from the requests of an attempt.
 *
 * The result does not depend on the order of `samples`.
 */
export function buildServerClock(samples: readonly ClockSample[]): ServerClock {
	const exact = new Map<string, ClockSample[]>();
	const approximate = new Map<string, ClockSample[]>();
	for (const sample of samples) {
		const key = sample.pageId ?? sample.sessionId;
		if (sample.sentPerfMs !== null) push(exact, key, sample);
		else if (sample.lastEditPerfMs !== null) push(approximate, key, sample);
	}
	const segments: ClockSegment[] = [];
	for (const [key, group] of exact) segments.push(...exactSegments(key, group));
	for (const [key, group] of approximate) {
		if (!exact.has(key)) segments.push(approximateSegment(key, group));
	}
	segments.sort(
		(a, b) =>
			compare(a.key, b.key) ||
			a.fromPerfMs - b.fromPerfMs ||
			a.toPerfMs - b.toPerfMs,
	);
	return { version: 1, segments };
}

/**
 * Converts a time of a page clock to the server's, or null when `key` has no segment.
 *
 * A time outside every segment of the key uses the nearest one.
 */
export function toServerTime(
	clock: ServerClock,
	key: string,
	perfMs: number,
): {
	serverMs: number;
	precision: "exact" | "approximate";
	maxErrorMs: number;
} | null {
	let best: ClockSegment | null = null;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (const segment of clock.segments) {
		if (segment.key !== key) continue;
		const distance =
			perfMs < segment.fromPerfMs
				? segment.fromPerfMs - perfMs
				: perfMs > segment.toPerfMs
					? perfMs - segment.toPerfMs
					: 0;
		if (distance < bestDistance) {
			best = segment;
			bestDistance = distance;
		}
	}
	if (!best) return null;
	return {
		serverMs: perfMs + best.offsetMs,
		precision: best.precision,
		maxErrorMs: best.maxErrorMs,
	};
}

/**
 * The samples of stored rows: a stamped batch, gap or event batch gives the
 * time axis of its request, an old batch the end of its last edit.
 *
 * A gap or event batch without a time axis, and an old batch whose edits do not
 * decode, carry nothing and are dropped.
 */
export function clockSamplesOf(rows: {
	batches: readonly ClockBatchRow[];
	gaps: readonly ClockEventRow[];
	events?: readonly ClockEventRow[];
}): ClockSample[] {
	const samples: ClockSample[] = [];
	for (const row of rows.batches) {
		const base = {
			pageId: row.pageId,
			sessionId: row.sessionId,
			receivedAt: row.receivedAt,
			sentPerfMs: row.sentPerfMs,
			clientSentAt: row.clientSentAt,
		};
		if (row.sentPerfMs !== null) {
			samples.push({ ...base, lastEditPerfMs: null });
			continue;
		}
		const lastEditPerfMs = endOfLastEdit(row);
		if (lastEditPerfMs !== null) samples.push({ ...base, lastEditPerfMs });
	}
	for (const row of [...rows.gaps, ...(rows.events ?? [])]) {
		if (row.pageId === null || row.sentPerfMs === null) continue;
		samples.push({
			pageId: row.pageId,
			sessionId: "",
			receivedAt: row.receivedAt,
			sentPerfMs: row.sentPerfMs,
			clientSentAt: row.clientSentAt,
			lastEditPerfMs: null,
		});
	}
	return samples;
}

//
// Utilities
//

function push(
	groups: Map<string, ClockSample[]>,
	key: string,
	sample: ClockSample,
): void {
	const group = groups.get(key);
	if (group) group.push(sample);
	else groups.set(key, [sample]);
}

function compare(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/// The page clock at the end of the last edit of a batch, or null when its edits do not decode.
function endOfLastEdit(row: ClockBatchRow): number | null {
	try {
		const edits = decodeEdits({
			version: 1,
			timeOriginMs: row.timeOriginMs,
			edits: row.edits,
		});
		const last = edits.at(-1);
		return last ? last.startMs + last.durationMs : null;
	} catch (error) {
		if (error instanceof TypeError) return null;
		throw error;
	}
}

/// The segments of one page: a new one starts when the wall clock jumps against the page clock.
function exactSegments(key: string, group: ClockSample[]): ClockSegment[] {
	const ordered = [...group].sort(
		(a, b) =>
			(a.sentPerfMs as number) - (b.sentPerfMs as number) ||
			(a.clientSentAt?.getTime() ?? -1) - (b.clientSentAt?.getTime() ?? -1) ||
			a.receivedAt.getTime() - b.receivedAt.getTime(),
	);
	const runs: ClockSample[][] = [];
	let previousDrift: number | null = null;
	for (const sample of ordered) {
		const drift =
			sample.clientSentAt === null
				? null
				: sample.clientSentAt.getTime() - (sample.sentPerfMs as number);
		const jumped =
			drift !== null &&
			previousDrift !== null &&
			Math.abs(drift - previousDrift) > SEGMENT_JUMP_MS;
		if (jumped || runs.length === 0) runs.push([sample]);
		else runs[runs.length - 1]?.push(sample);
		if (drift !== null) previousDrift = drift;
	}
	return runs.map((run) => {
		let offsetMs = Number.POSITIVE_INFINITY;
		let skew: number | null = null;
		for (const sample of run) {
			const received = sample.receivedAt.getTime();
			offsetMs = Math.min(offsetMs, received - (sample.sentPerfMs as number));
			if (sample.clientSentAt !== null) {
				const diff = received - sample.clientSentAt.getTime();
				skew = skew === null ? diff : Math.min(skew, diff);
			}
		}
		return {
			key,
			fromPerfMs: run[0]?.sentPerfMs as number,
			toPerfMs: run[run.length - 1]?.sentPerfMs as number,
			offsetMs,
			precision: "exact",
			maxErrorMs: 0,
			clientSkewMs: skew,
		};
	});
}

/// The single segment of a session of data from before the time axis, placed by the end of each batch's last edit.
function approximateSegment(key: string, group: ClockSample[]): ClockSegment {
	let from = Number.POSITIVE_INFINITY;
	let to = Number.NEGATIVE_INFINITY;
	let offsetMs = Number.POSITIVE_INFINITY;
	for (const sample of group) {
		const perf = sample.lastEditPerfMs as number;
		from = Math.min(from, perf);
		to = Math.max(to, perf);
		offsetMs = Math.min(offsetMs, sample.receivedAt.getTime() - perf);
	}
	return {
		key,
		fromPerfMs: from,
		toPerfMs: to,
		offsetMs,
		precision: "approximate",
		maxErrorMs: MAX_COLLECTION_INTERVAL_MS,
		clientSkewMs: null,
	};
}
