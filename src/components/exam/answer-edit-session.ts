import {
	answerEditAppendResult,
	answerEditInspectResult,
} from "@/core/schemas/answer-edit";
import type { ClipboardEventData } from "@/core/schemas/attempt-event";
import {
	AnswerEditAdapter,
	type AnswerEditAdapterOptions,
} from "@/services/answer-edits/adapter";
import { AttemptEventCollector } from "@/services/answer-edits/attempt-events";
import {
	AnswerEditCoordinator,
	type AttemptTransport,
	browserCoordinatorScheduler,
	type FieldResult,
} from "@/services/answer-edits/coordinator";
import { openIndexedDbEditStore } from "@/services/answer-edits/storage";

/// Loaded on demand by the exam page: nothing else imports it, so a page with the monitor off never fetches it.

/// The slice of `actions.answerHistory` the transport calls; the page injects it so this module never imports `astro:actions`.
export interface AnswerHistoryActions {
	inspect(input: Record<string, unknown>): Promise<ActionOutcome>;
	send(input: Record<string, unknown>): Promise<ActionOutcome>;
}

/// What an Astro action resolves to: the data or an error with a code. Astro's
/// `SafeResult` spells the missing half as `undefined`.
interface ActionOutcome {
	readonly data?: unknown;
	readonly error?:
		| { readonly code?: string; readonly message?: string }
		| undefined;
}

/// Error codes that would repeat for the same request, so the page stops asking.
const PERMANENT_ERRORS = new Set(["NOT_FOUND", "BAD_REQUEST"]);

/**
 * Build the transport that talks to the server's edit history through the actions.
 *
 * `inspect` calls share one request while it is in flight, whatever field they ask for.
 * An `enabled: false` in any answer calls `onDisabled`. A `NOT_FOUND` or `BAD_REQUEST`
 * stops further calls to that endpoint. Every failure rejects, which the coordinator retries.
 */
export function createActionTransport(options: {
	actions: AnswerHistoryActions;
	exam: { discipline: string; course: string; exam: string };
	onDisabled: () => void;
}): AttemptTransport {
	const { actions, exam } = options;
	const stopped = new Set<"inspect" | "send">();
	let inspection: { attemptId: string; answer: Promise<unknown> } | null = null;

	/// Run one action call and return its data, applying the shared error rules.
	async function call(
		endpoint: "inspect" | "send",
		input: Record<string, unknown>,
	): Promise<unknown> {
		if (stopped.has(endpoint))
			throw new Error(`The edit history ${endpoint} was refused for good`);
		const outcome = await actions[endpoint]({ ...exam, ...input });
		if (outcome?.error) {
			const { code, message } = outcome.error;
			if (code && PERMANENT_ERRORS.has(code)) stopped.add(endpoint);
			throw new Error(message || code || "The edit history call failed");
		}
		return outcome?.data;
	}

	/// Tell the page the server turned the history off, without letting its failure reach the coordinator.
	function notifyDisabled(): void {
		try {
			options.onDisabled();
		} catch {
			/// The page's callback is not the transport's concern.
		}
	}

	function inspectAttempt(attemptId: string): Promise<unknown> {
		if (inspection?.attemptId === attemptId) return inspection.answer;
		const answer = call("inspect", { attempt: attemptId }).finally(() => {
			if (inspection?.answer === answer) inspection = null;
		});
		inspection = { attemptId, answer };
		return answer;
	}

	return {
		async inspect(ref) {
			const parsed = answerEditInspectResult.safeParse(
				await inspectAttempt(ref.attemptId),
			);
			if (!parsed.success)
				throw new Error("Malformed answer from the edit history");
			if (!parsed.data.enabled) notifyDisabled();
			const field = parsed.data.fields.find(
				(candidate) =>
					candidate.question === ref.questionId &&
					candidate.field === ref.field,
			);
			return {
				text: field?.text ?? "",
				revision: field?.revision ?? 0,
				nextSeq: field?.nextSeq ?? 0,
				canWrite: field?.canWrite ?? true,
				receipts: field?.receipts ?? [],
			};
		},

		async send(request) {
			const parsed = answerEditAppendResult.safeParse(
				await call("send", {
					attempt: request.attemptId,
					...(request.pageId === undefined ? {} : { pageId: request.pageId }),
					...(request.sentPerfMs === undefined
						? {}
						: { sentPerfMs: request.sentPerfMs }),
					...(request.sentWallMs === undefined
						? {}
						: { sentWallMs: request.sentWallMs }),
					fields: request.fields.map(({ questionId, field, batch, gaps }) => ({
						question: questionId,
						field,
						...(batch ? { batch } : {}),
						...(gaps ? { gaps } : {}),
					})),
					...(request.events ? { events: request.events } : {}),
				}),
			);
			if (!parsed.success)
				throw new Error("Malformed answer from the edit history");
			if (!parsed.data.enabled) notifyDisabled();
			const fields = parsed.data.results.map((result): FieldResult => {
				const { question, field } = result;
				const named = { questionId: question, field };
				switch (result.kind) {
					case "accepted":
						return {
							...named,
							kind: "accepted",
							...(result.receipt !== undefined && { receipt: result.receipt }),
						};
					case "retry":
						return { ...named, kind: "retry" };
					default:
						return { ...named, kind: result.kind, message: result.reason };
				}
			});
			return {
				fields,
				...(parsed.data.events ? { events: parsed.data.events } : {}),
			};
		},
	};
}

/// Longest the final flush holds the submit button.
const FLUSH_CEILING_MS = 1500;

/// The history adapter of an attempt, which also records the copies and pastes of the page.
export class AnswerEditSession extends AnswerEditAdapter {
	private readonly events: AttemptEventCollector;

	constructor(
		options: AnswerEditAdapterOptions,
		events: AttemptEventCollector,
	) {
		super(options);
		this.events = events;
	}

	/** Record a copy or a paste for the attempt telemetry, never the text; never throws. */
	recordClipboard(kind: "copy" | "paste", data: ClipboardEventData): void {
		this.events.record(kind, data);
	}
}

/**
 * Open the session that records the edit history and the events of one attempt's page in this browser.
 *
 * Rejects when the browser storage cannot be opened; the caller treats that as "no history".
 * The event collector listens from here until the session is disposed or discarded.
 */
export async function openAnswerEditSession(options: {
	ownerId: string;
	attemptId: string;
	transport: AttemptTransport;
}): Promise<AnswerEditSession> {
	const { ownerId, attemptId, transport } = options;
	const store = await openIndexedDbEditStore({ ownerId, indexedDB });
	const scheduler = browserCoordinatorScheduler();
	/// Set below, once the coordinator exists; events recorded before that wait for the next delivery.
	let coordinator: AnswerEditCoordinator | null = null;
	const events = new AttemptEventCollector({
		window,
		document,
		now: () => performance.now(),
		scheduler,
		createBatchId: () => crypto.randomUUID(),
		onRecord: () => coordinator?.eventsRecorded(),
	});
	const owned = new AnswerEditCoordinator({
		ownerId,
		attemptId,
		pageId: crypto.randomUUID(),
		store,
		transport,
		events,
		scheduler,
		now: () => Date.now(),
		monotonicNow: () => performance.now(),
		random: () => Math.random(),
		createSessionId: () => crypto.randomUUID(),
	});
	coordinator = owned;
	events.start();
	return new AnswerEditSession(
		{
			coordinator: {
				register: (field, handle) => owned.register(field, handle),
				detach: (field) => owned.detach(field),
				persist: () => owned.persist(),
				flush: (flushOptions) => owned.flush(flushOptions),
				reportGap: (field, reason) => owned.reportGap(field, reason),
				dispose: () => {
					events.stop();
					return owned.dispose();
				},
				discard: () => {
					events.stop();
					return owned.discard();
				},
			},
			now: () => performance.now(),
			scheduler: browserCoordinatorScheduler(),
			createSessionId: () => crypto.randomUUID(),
			flushCeilingMs: FLUSH_CEILING_MS,
		},
		events,
	);
}

/**
 * Remove the local records of the given questions of an attempt, in the background; never rejects.
 *
 * A browser that cannot open its storage has nothing to remove.
 */
export async function removeAnswerEditRecords(options: {
	ownerId: string;
	attemptId: string;
	questionIds: readonly string[];
}): Promise<void> {
	try {
		const { ownerId, attemptId, questionIds } = options;
		const store = await openIndexedDbEditStore({ ownerId, indexedDB });
		await Promise.allSettled(
			questionIds.map((questionId) =>
				store.remove({ attemptId, questionId, field: "answer" }),
			),
		);
	} catch {
		/// The records expire on their own.
	}
}
