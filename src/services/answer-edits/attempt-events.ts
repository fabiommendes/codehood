import {
	type AttemptEventKind,
	type AttemptEventTuple,
	type ClipboardEventData,
	MAX_ATTEMPT_EVENTS_PER_BATCH,
} from "@/core/schemas/attempt-event";
import type { CoordinatorScheduler } from "./coordinator";

/// One batch of events as sent to the server; frozen until the server answers for it.
export interface PendingEventBatch {
	readonly version: 1;
	readonly batchId: string;
	readonly events: readonly Readonly<AttemptEventTuple>[];
}

/// The server's answer for one batch of events.
export interface EventBatchResult {
	readonly batchId: string;
	readonly kind: "accepted" | "conflict" | "closed" | "retry";
	readonly reason?: string;
}

/// The part of `window` and `document` the collector listens on.
interface ListenerTarget {
	addEventListener(type: string, listener: () => void): void;
	removeEventListener(type: string, listener: () => void): void;
}

export interface AttemptEventCollectorOptions {
	readonly window: ListenerTarget & {
		readonly innerWidth: number;
		readonly innerHeight: number;
	};
	readonly document: ListenerTarget & {
		readonly visibilityState: string;
		readonly fullscreenElement: unknown;
	};
	/// The page clock, `performance.now()`.
	readonly now: () => number;
	readonly scheduler: CoordinatorScheduler;
	readonly createBatchId: () => string;
	/// Called after each recorded event; its failure never reaches the collector.
	readonly onRecord?: () => void;
}

/// Quiet time after the last resize before the size is recorded.
const RESIZE_DEBOUNCE_MS = 500;

/**
 * Keep the events of an exam page in memory and hand them out in frozen batches.
 *
 * Nothing here throws: telemetry must never reach the answers or their history.
 */
export class AttemptEventCollector {
	private readonly options: AttemptEventCollectorOptions;
	private queue: Readonly<AttemptEventTuple>[] = [];
	/// The head of the queue as the batch it was sent as; it stays so until settled.
	private frozen: { batchId: string; count: number } | null = null;
	private closed = false;
	private cancels: (() => void)[] = [];
	private cancelResize: (() => void) | null = null;

	constructor(options: AttemptEventCollectorOptions) {
		this.options = options;
	}

	/** Start listening and record `load`; a second call does nothing. */
	start(): void {
		try {
			if (this.cancels.length > 0 || this.closed) return;
			const { window, document } = this.options;
			this.listen(window, "pagehide", () => this.push("pagehide"));
			this.listen(window, "blur", () => this.push("blur"));
			this.listen(window, "focus", () => this.push("focus"));
			this.listen(window, "offline", () => this.push("offline"));
			this.listen(window, "online", () => this.push("online"));
			this.listen(window, "resize", () => this.scheduleResize());
			this.listen(document, "visibilitychange", () =>
				this.push(document.visibilityState === "hidden" ? "hidden" : "visible"),
			);
			this.listen(document, "fullscreenchange", () =>
				this.push(
					document.fullscreenElement ? "fullscreen-on" : "fullscreen-off",
				),
			);
			this.push("load");
			// A page opened in a background tab never fires visibilitychange to say so.
			if (document.visibilityState === "hidden") this.push("hidden");
		} catch {
			/// Telemetry is best effort.
		}
	}

	/** Remove every listener and timer; what was recorded stays collectable. */
	stop(): void {
		const cancels = this.cancels;
		this.cancels = [];
		this.cancelResize?.();
		this.cancelResize = null;
		for (const cancel of cancels) {
			try {
				cancel();
			} catch {
				/// Nothing to do about a listener that cannot be removed.
			}
		}
	}

	/** Record a copy or a paste; only the fields of the contract are kept, never the text. */
	record(kind: "copy" | "paste", data: ClipboardEventData): void {
		this.push(kind, {
			...(data.question === undefined ? {} : { question: data.question }),
			source: data.source,
			length: data.length,
			blocked: data.blocked,
			...(data.internal ? { internal: true } : {}),
		});
	}

	/** The batch to send now, the same one until it is settled; null when there is nothing. */
	collect(): PendingEventBatch | null {
		try {
			if (this.closed || this.queue.length === 0) return null;
			this.frozen ??= {
				batchId: this.options.createBatchId(),
				count: Math.min(this.queue.length, MAX_ATTEMPT_EVENTS_PER_BATCH),
			};
			return {
				version: 1,
				batchId: this.frozen.batchId,
				events: this.queue.slice(0, this.frozen.count),
			};
		} catch {
			return null;
		}
	}

	/** Apply the server's answer: accepted and conflict drop the batch, retry keeps it, closed ends the collection. */
	settle(result: EventBatchResult): void {
		try {
			if (result.kind === "closed") {
				this.closed = true;
				this.queue = [];
				this.frozen = null;
				this.stop();
				return;
			}
			if (this.frozen?.batchId !== result.batchId) return;
			if (result.kind === "retry") return;
			this.queue.splice(0, this.frozen.count);
			this.frozen = null;
		} catch {
			/// Telemetry is best effort.
		}
	}

	private listen(
		target: ListenerTarget,
		type: string,
		handler: () => void,
	): void {
		const safe = () => {
			try {
				handler();
			} catch {
				/// A browser API that refuses a read costs one event, not the page.
			}
		};
		target.addEventListener(type, safe);
		this.cancels.push(() => target.removeEventListener(type, safe));
	}

	private scheduleResize(): void {
		this.cancelResize?.();
		this.cancelResize = this.options.scheduler.schedule(
			RESIZE_DEBOUNCE_MS,
			() => {
				this.cancelResize = null;
				const { innerWidth, innerHeight } = this.options.window;
				this.push("resize", {
					width: Math.max(0, Math.round(innerWidth)),
					height: Math.max(0, Math.round(innerHeight)),
				});
			},
		);
	}

	private push(kind: AttemptEventKind, data?: object): void {
		try {
			if (this.closed || this.cancels.length === 0) return;
			const perfMs = Math.max(0, Math.round(this.options.now()));
			this.queue.push(
				(data
					? [kind, perfMs, data]
					: [kind, perfMs]) as Readonly<AttemptEventTuple>,
			);
			this.options.onRecord?.();
		} catch {
			/// Telemetry is best effort.
		}
	}
}
