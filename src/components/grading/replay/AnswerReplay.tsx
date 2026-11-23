/**
 * The replay of one answer: the text at any point of its edit history, a
 * player over the edits, the timeline of segments and attempt events, and the
 * statistics of the answer. Everything is rebuilt here from the stored batches.
 */
import type { LanguageId } from "@codehood/runner/protocol";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	type JSX,
	onCleanup,
	onMount,
	Show,
} from "solid-js";
import { createEditor, type RunnerEditor } from "@/components/runner/editor";
import type { AnswerEditHistoryResult } from "@/core/schemas/answer-edit";
import { m } from "@/i18n";
import type { InputKind } from "@/services/answer-edits/codec";
import {
	buildReplay,
	changedRange,
	checkReplay,
	editAtServerTime,
	frameAt,
	type Playback,
	playbackOf,
	type Replay,
	type ReplayCheck,
	segmentStartMs,
	type TimelineItem,
	timelineItems,
} from "@/services/answer-edits/replay";
import {
	type EditSegment,
	type Segment,
	type Segmentation,
	segmentAnswerEdits,
	timeOfClock,
} from "@/services/answer-edits/segments";
import { durationLabel } from "@/utils/duration-label";
import { formatDateTime } from "@/utils/schedule-time";
import { decodeReplayPayload, type ReplayEvent } from "./payload";

export interface AnswerReplayProps {
	/// The history and the events, as `encodeReplayPayload` writes them.
	payload: string;
	/// The runner language of a code answer, shown in the editor; `null` shows the answer as text.
	language: string | null;
	/// Whether the answer is code, shown in a monospaced font when it has no `language`.
	code: boolean;
	/// The moment to open at, in server ms; `null` opens at the end.
	t: number | null;
}

/// The props once the payload is read.
interface ReplayInput {
	history: AnswerEditHistoryResult;
	events: ReplayEvent[];
	language: string | null;
	code: boolean;
	t: number | null;
}

/// The speeds the player offers.
const SPEEDS = [1, 2, 4, 8, 16] as const;

/// What the history gives once rebuilt, or why it could not be.
type Built =
	| {
			ok: true;
			replay: Replay;
			playback: Playback;
			segmentation: Segmentation;
			check: ReplayCheck;
			items: TimelineItem<ReplayEvent>[];
	  }
	| { ok: false };

/** Rebuilds the answer from its history and plays it. */
export default function AnswerReplay(props: AnswerReplayProps): JSX.Element {
	const input: ReplayInput = {
		...decodeReplayPayload(props.payload),
		language: props.language,
		code: props.code,
		t: props.t,
	};
	const built = rebuild(input);
	return (
		<Show
			when={built.ok ? built : null}
			fallback={
				<div role="alert" class="alert alert-error" data-testid="replay-failed">
					<span>{m.exams_replay_failed()}</span>
					<button
						type="button"
						class="btn btn-sm"
						onClick={() => window.location.reload()}
					>
						{m.exams_replay_retry()}
					</button>
				</div>
			}
		>
			{(ready) => <Player {...input} built={ready()} />}
		</Show>
	);
}

function Player(
	props: ReplayInput & { built: Extract<Built, { ok: true }> },
): JSX.Element {
	const { replay, playback, segmentation, check, items } = props.built;
	const total = replay.edits.length;
	const editSegments = segmentation.segments.filter(
		(segment): segment is EditSegment => segment.type === "edits",
	);

	/// Playback ms; `pinned`, when set, fixes the edits shown regardless of it.
	const [position, setPosition] = createSignal(playback.totalMs);
	const [pinned, setPinned] = createSignal<number | null>(
		props.t === null ? total : editAtServerTime(replay.edits, props.t),
	);
	const [playing, setPlaying] = createSignal(false);
	const [speed, setSpeed] = createSignal<number>(1);

	const frame = createMemo(() => {
		const fixed = pinned();
		return fixed === null
			? frameAt(playback, position())
			: { applied: fixed, fraction: 0 };
	});
	const text = createMemo(() => {
		const { applied, fraction } = frame();
		const running = replay.edits[applied];
		return fraction > 0 && running?.kind === "typing"
			? replay.partialText(applied, fraction)
			: replay.textAt(applied);
	});
	/// The edit segment holding the last edit shown, or the running one.
	const current = createMemo(() => {
		const { applied, fraction } = frame();
		const edit = fraction > 0 ? applied : applied - 1;
		if (edit < 0) return null;
		return (
			editSegments.find(
				(segment) =>
					segment.firstEdit <= edit &&
					edit < segment.firstEdit + segment.editCount,
			) ?? null
		);
	});
	const before = createMemo(() => {
		const segment = current();
		return segment ? replay.textAt(segment.firstEdit) : null;
	});
	const highlight = createMemo(() => {
		const base = before();
		return base === null ? null : changedRange(base, text());
	});

	/// Shows exactly `count` edits, as a click on the timeline does.
	const pin = (count: number) => {
		setPlaying(false);
		setPinned(count);
		setPosition(count === 0 ? 0 : (playback.ends[count - 1] ?? 0));
	};
	const segmentEnd = (segment: Segment) =>
		segment.type === "edits"
			? segment.firstEdit + segment.editCount
			: segment.beforeEdit;
	const step = (direction: 1 | -1) => {
		const { applied } = frame();
		const ends = [
			...new Set(segmentation.segments.map((segment) => segmentEnd(segment))),
		].sort((a, b) => a - b);
		const target =
			direction > 0
				? ends.find((end) => end > applied)
				: ends.reverse().find((end) => end < applied);
		pin(target ?? (direction > 0 ? total : 0));
	};

	let lastTick = 0;
	let request = 0;
	const tick = (now: number) => {
		const elapsed = (now - lastTick) * speed();
		lastTick = now;
		const next = Math.min(position() + elapsed, playback.totalMs);
		setPosition(next);
		if (next >= playback.totalMs) setPlaying(false);
		else request = requestAnimationFrame(tick);
	};
	createEffect(() => {
		if (!playing()) {
			if (request) cancelAnimationFrame(request);
			request = 0;
			return;
		}
		lastTick = performance.now();
		request = requestAnimationFrame(tick);
	});
	// Runs on the server too, where no frame was ever requested.
	onCleanup(() => {
		if (request) cancelAnimationFrame(request);
	});
	const toggle = () => {
		if (playing()) {
			setPlaying(false);
			return;
		}
		const fixed = pinned();
		if (fixed !== null) setPinned(null);
		if (fixed === total || position() >= playback.totalMs) setPosition(0);
		setPlaying(true);
	};

	const shownTime = createMemo(() => {
		const { applied, fraction } = frame();
		const edit = replay.edits[fraction > 0 ? applied : applied - 1];
		return edit?.time ?? null;
	});

	return (
		<div class="flex flex-col gap-4" data-testid="answer-replay">
			<Status check={check} history={props.history} />
			<div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
				<section
					class="flex min-w-0 flex-col gap-3"
					aria-label={m.exams_replay_answer()}
				>
					<Show
						when={props.language}
						fallback={
							<TextView
								text={text()}
								highlight={highlight()}
								mono={props.code}
							/>
						}
					>
						{(language) => (
							<CodeView
								text={text()}
								highlight={highlight()}
								language={language() as LanguageId}
							/>
						)}
					</Show>
					<section
						class="flex flex-col gap-2 rounded-box border border-edge bg-base-100 p-3"
						aria-label={m.exams_replay_player()}
					>
						<div class="flex flex-wrap items-center gap-2">
							<button
								type="button"
								class="btn btn-sm"
								onClick={() => step(-1)}
								data-testid="replay-previous"
							>
								{m.exams_replay_previous()}
							</button>
							<button
								type="button"
								class="btn btn-primary btn-sm"
								onClick={toggle}
								data-testid="replay-play"
								disabled={total === 0}
							>
								{playing() ? m.exams_replay_pause() : m.exams_replay_play()}
							</button>
							<button
								type="button"
								class="btn btn-sm"
								onClick={() => step(1)}
								data-testid="replay-next"
							>
								{m.exams_replay_next()}
							</button>
							<label class="ml-auto flex items-center gap-2 text-sm">
								{m.exams_replay_speed()}
								<select
									class="select select-sm w-20"
									value={speed()}
									onChange={(event) =>
										setSpeed(Number(event.currentTarget.value))
									}
								>
									<For each={SPEEDS}>
										{(value) => <option value={value}>{value}×</option>}
									</For>
								</select>
							</label>
						</div>
						<Bar
							playback={playback}
							segments={editSegments}
							position={
								pinned() === null
									? position()
									: pinned() === 0
										? 0
										: (playback.ends[(pinned() as number) - 1] ?? 0)
							}
							onSeek={(value) => {
								setPinned(null);
								setPosition(value);
							}}
						/>
						<p class="flex flex-wrap gap-x-4 text-sm text-muted">
							<span
								data-testid="replay-position"
								data-applied={frame().applied}
							>
								{m.exams_replay_position({
									current: frame().applied,
									total,
								})}
							</span>
							<span data-testid="replay-time">
								{shownTime() ? clock(shownTime()?.serverMs ?? 0) : ""}
							</span>
						</p>
						<p class="text-xs text-muted">{m.exams_replay_constant_rate()}</p>
					</section>
					<Stats segmentation={segmentation} history={props.history} />
				</section>
				<Timeline
					items={items}
					current={current()}
					onPick={(item) => {
						if (item.type === "segment") pin(segmentEnd(item.segment));
						else pin(editAtServerTime(replay.edits, item.event.serverMs));
					}}
				/>
			</div>
		</div>
	);
}

/// Rebuilds everything the player needs, once; a history that does not decode is a failure.
function rebuild(props: ReplayInput): Built {
	const { history } = props;
	try {
		const timeOf = timeOfClock(history.clock);
		const replay = buildReplay({
			batches: history.batches,
			blankText: history.blankText,
			timeOf,
		});
		const segmentation = segmentAnswerEdits({
			batches: history.batches,
			markers: history.markers,
			blankText: history.blankText,
			anchorText: history.field?.text ?? null,
			answerText: history.answerText,
			incomplete: history.state === "incomplete",
			timeOf,
		});
		return {
			ok: true,
			replay,
			playback: playbackOf(replay.edits),
			segmentation,
			check: checkReplay({
				state: history.state,
				finalText: replay.finalText,
				answerText: history.answerText,
			}),
			items: timelineItems(segmentation.segments, props.events),
		};
	} catch (error) {
		if (error instanceof TypeError) return { ok: false };
		throw error;
	}
}

/// The state of the history and how far its times can be trusted.
function Status(props: {
	check: ReplayCheck;
	history: AnswerEditHistoryResult;
}): JSX.Element {
	const checks = {
		matches: ["badge-success", m.exams_replay_check_matches()],
		differs: ["badge-error", m.exams_replay_check_differs()],
		unverifiable: ["badge-ghost", m.exams_replay_check_unverifiable()],
	} as const;
	const states = {
		complete: m.exams_edits_state_complete(),
		incomplete: m.exams_edits_state_incomplete(),
		none: m.exams_edits_state_none(),
	};
	const worstError = Math.max(
		0,
		...props.history.clock.segments
			.filter((segment) => segment.precision === "approximate")
			.map((segment) => segment.maxErrorMs),
	);
	return (
		<div class="flex flex-col gap-2">
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<span
					class={`badge ${checks[props.check][0]}`}
					data-testid="replay-check"
					data-check={props.check}
				>
					{checks[props.check][1]}
				</span>
				<span
					class={`badge ${props.history.state === "incomplete" ? "badge-warning" : "badge-outline"}`}
					data-testid="replay-state"
					data-state={props.history.state}
				>
					{states[props.history.state]}
				</span>
				<span
					class="badge badge-outline"
					data-testid="replay-precision"
					data-precision={worstError > 0 ? "approximate" : "exact"}
				>
					{worstError > 0
						? m.exams_replay_precision_approximate({
								error: durationLabel(worstError),
							})
						: m.exams_replay_precision_exact()}
				</span>
			</div>
			<p class="text-sm text-base-content/70">{m.exams_edits_disclaimer()}</p>
		</div>
	);
}

/// A text answer with the current segment shaded.
function TextView(props: {
	text: string;
	highlight: { from: number; to: number } | null;
	mono: boolean;
}): JSX.Element {
	let mark: HTMLElement | undefined;
	createEffect(() => {
		props.highlight;
		mark?.scrollIntoView({ block: "nearest" });
	});
	const parts = createMemo(() => {
		const range = props.highlight;
		if (!range) return { head: props.text, mid: "", tail: "" };
		return {
			head: props.text.slice(0, range.from),
			mid: props.text.slice(range.from, range.to),
			tail: props.text.slice(range.to),
		};
	});
	return (
		<pre
			class="max-h-[60vh] min-h-40 overflow-auto whitespace-pre-wrap break-words rounded-box border border-edge bg-base-100 p-4 text-sm"
			classList={{ "font-sans": !props.mono, "font-mono": props.mono }}
			data-testid="replay-text"
		>
			{parts().head}
			<mark ref={mark} class="bg-warning/40 text-base-content">
				{parts().mid}
			</mark>
			{parts().tail}
		</pre>
	);
}

/// A code answer in the read-only editor, with the current segment shaded.
function CodeView(props: {
	text: string;
	highlight: { from: number; to: number } | null;
	language: LanguageId;
}): JSX.Element {
	let parent!: HTMLDivElement;
	let editor: RunnerEditor | null = null;
	let disposed = false;
	const [ready, setReady] = createSignal(false);
	onMount(() => {
		void createEditor({
			parent,
			doc: props.text,
			language: props.language,
			readOnly: true,
			label: m.exams_replay_answer(),
			tabHint: m.runner_editor_tab_hint(),
			onChange: () => {},
			onRun: () => {},
			onFocus: () => {},
		}).then((created) => {
			if (disposed) created.destroy();
			else {
				editor = created;
				setReady(true);
			}
		});
	});
	onCleanup(() => {
		disposed = true;
		editor?.destroy();
	});
	createEffect(() => {
		if (!ready() || !editor) return;
		if (editor.getCode() !== props.text) editor.setCode(props.text);
		editor.setHighlight(props.highlight);
	});
	return (
		<div
			ref={parent}
			class="max-h-[60vh] overflow-auto rounded-box border border-edge"
			data-testid="replay-code"
			data-code={props.text}
		/>
	);
}

/// The playback bar, with the segments that deserve a look and the breaks marked on it.
function Bar(props: {
	playback: Playback;
	segments: readonly EditSegment[];
	position: number;
	onSeek(value: number): void;
}): JSX.Element {
	const total = () => Math.max(props.playback.totalMs, 1);
	const at = (ms: number) => `${(ms / total()) * 100}%`;
	return (
		<div class="relative pt-3">
			<div class="pointer-events-none absolute inset-x-0 top-0 h-2">
				<For each={props.segments.filter((s) => s.attention.length > 0)}>
					{(segment) => (
						<span
							class="absolute top-0 h-2 w-1 rounded-sm bg-warning"
							style={{
								left: at(props.playback.starts[segment.firstEdit] ?? 0),
							}}
						/>
					)}
				</For>
				<For each={props.playback.breaks}>
					{(entry) => (
						<span
							class="absolute top-0 h-2 w-0.5 bg-base-content/50"
							style={{ left: at(entry.at) }}
							title={
								entry.kind === "page"
									? m.exams_replay_break_page()
									: m.exams_replay_break_pause({
											duration: durationLabel(entry.realMs ?? 0),
										})
							}
						/>
					)}
				</For>
			</div>
			<input
				type="range"
				class="range range-xs w-full"
				min={0}
				max={props.playback.totalMs}
				step="any"
				value={props.position}
				aria-label={m.exams_replay_seek()}
				data-testid="replay-seek"
				onInput={(event) => props.onSeek(Number(event.currentTarget.value))}
			/>
		</div>
	);
}

/// The side list: segments of the answer and events of the attempt, in order.
function Timeline(props: {
	items: TimelineItem<ReplayEvent>[];
	current: EditSegment | null;
	onPick(item: TimelineItem<ReplayEvent>): void;
}): JSX.Element {
	return (
		<section
			class="flex max-h-[80vh] flex-col overflow-hidden rounded-box border border-edge bg-base-100"
			aria-label={m.exams_replay_segments()}
		>
			<h3 class="border-b border-edge px-3 py-2 text-sm font-semibold">
				{m.exams_replay_segments()}
			</h3>
			<ol
				class="flex flex-col overflow-y-auto text-sm"
				data-testid="replay-timeline"
			>
				<For each={props.items}>
					{(item) => (
						<li>
							<button
								type="button"
								class="flex w-full flex-col items-start gap-0.5 px-3 py-1.5 text-left hover:bg-base-200"
								classList={{
									"bg-base-300":
										item.type === "segment" && item.segment === props.current,
								}}
								data-testid={
									item.type === "segment" ? "replay-segment" : "replay-event"
								}
								data-type={
									item.type === "segment"
										? item.segment.type === "gap"
											? `gap:${item.segment.reason}`
											: (item.segment.derived ?? item.segment.kind)
										: item.event.kind
								}
								data-attention={
									item.type === "segment"
										? item.segment.attention.join(" ")
										: undefined
								}
								onClick={() => props.onPick(item)}
							>
								{item.type === "segment" ? (
									<SegmentLine segment={item.segment} />
								) : (
									<EventLine event={item.event} />
								)}
							</button>
						</li>
					)}
				</For>
			</ol>
		</section>
	);
}

const KIND_LABELS: Record<InputKind, () => string> = {
	typing: m.exams_edits_kind_typing,
	paste: m.exams_edits_kind_paste,
	delete: m.exams_edits_kind_delete,
	undo: m.exams_edits_kind_undo,
	redo: m.exams_edits_kind_redo,
	composition: m.exams_edits_kind_composition,
	other: m.exams_edits_kind_other,
};

const ATTENTION_LABELS = {
	paste: m.exams_edits_kind_paste,
	wipe: m.exams_replay_wipe,
	"large-insertion": m.exams_replay_large,
	gap: m.exams_replay_gap,
} as const;

function SegmentLine(props: { segment: Segment }): JSX.Element {
	const segment = props.segment;
	const start = segmentStartMs(segment);
	const title =
		segment.type === "edits"
			? `${KIND_LABELS[segment.kind]()} · ${m.exams_replay_segment_edits({
					count: segment.editCount,
					inserted: segment.inserted,
					removed: segment.removed,
				})}`
			: gapLabel(segment);
	return (
		<>
			<span class="flex w-full items-baseline justify-between gap-2">
				<span class="font-medium">{title}</span>
				<span class="shrink-0 text-xs text-muted tabular-nums">
					{start === null ? m.exams_replay_time_unknown() : clock(start)}
				</span>
			</span>
			<Show when={segment.attention.length > 0}>
				<span class="flex flex-wrap gap-1">
					<For each={segment.attention}>
						{(code) => (
							<span class="badge badge-warning badge-xs">
								{ATTENTION_LABELS[code]()}
							</span>
						)}
					</For>
				</span>
			</Show>
		</>
	);
}

function gapLabel(segment: Extract<Segment, { type: "gap" }>): string {
	const change = { inserted: segment.inserted, removed: segment.removed };
	switch (segment.reason) {
		case "start":
			return m.exams_replay_gap_start(change);
		case "rebase":
			return `${m.exams_replay_gap_rebase(change)}${reasonsOf(segment)}`;
		case "marker":
			return m.exams_replay_gap_marker({
				reason: segment.markers.map((marker) => marker.reason).join(", "),
			});
		case "final":
			return m.exams_replay_gap_final(change);
		case "limit":
			return m.exams_replay_gap_limit();
	}
}

/// The reasons of the page markers merged into a gap, in parentheses, or nothing.
function reasonsOf(segment: Extract<Segment, { type: "gap" }>): string {
	return segment.markers.length > 0
		? ` (${segment.markers.map((marker) => marker.reason).join(", ")})`
		: "";
}

const EVENT_LABELS: Record<string, () => string> = {
	load: m.exams_replay_event_load,
	pagehide: m.exams_replay_event_pagehide,
	hidden: m.exams_replay_event_hidden,
	visible: m.exams_replay_event_visible,
	blur: m.exams_replay_event_blur,
	focus: m.exams_replay_event_focus,
	offline: m.exams_replay_event_offline,
	online: m.exams_replay_event_online,
	"fullscreen-on": m.exams_replay_event_fullscreen_on,
	"fullscreen-off": m.exams_replay_event_fullscreen_off,
	resize: m.exams_replay_event_resize,
};

function EventLine(props: { event: ReplayEvent }): JSX.Element {
	const event = props.event;
	const label =
		event.kind === "copy"
			? m.exams_replay_event_copy({ length: event.length ?? 0 })
			: event.kind === "paste"
				? m.exams_replay_event_paste({ length: event.length ?? 0 })
				: (EVENT_LABELS[event.kind]?.() ?? event.kind);
	return (
		<span class="flex w-full items-baseline justify-between gap-2 text-muted">
			<span>
				{label}
				{event.blocked ? ` (${m.exams_replay_event_blocked()})` : ""}
			</span>
			<span class="shrink-0 text-xs tabular-nums">{clock(event.serverMs)}</span>
		</span>
	);
}

/// The numbers of the summary, from the same segments, plus the student's clock.
function Stats(props: {
	segmentation: Segmentation;
	history: AnswerEditHistoryResult;
}): JSX.Element {
	const kinds = Object.entries(props.segmentation.kinds).filter(
		([, count]) => count > 0,
	);
	const skews = props.history.clock.segments
		.map((segment) => segment.clientSkewMs)
		.filter((skew): skew is number => skew !== null);
	/// Server minus student: positive when the student's clock is behind.
	const skew = skews.length > 0 ? Math.min(...skews) : null;
	const skewLabel =
		skew === null
			? m.exams_replay_skew_unknown()
			: Math.abs(skew) < 1000
				? m.exams_replay_skew_right()
				: skew > 0
					? m.exams_replay_skew_behind({ duration: durationLabel(skew) })
					: m.exams_replay_skew_ahead({ duration: durationLabel(-skew) });
	return (
		<section class="rounded-box border border-edge bg-base-100 p-3 text-sm">
			<h3 class="font-semibold">{m.exams_replay_stats()}</h3>
			<dl class="mt-2 grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2">
				<div>
					<dt class="text-muted">{m.exams_edits_active()}</dt>
					<dd class="font-medium" data-testid="replay-active">
						{durationLabel(props.segmentation.activeMs)}
					</dd>
				</div>
				<div>
					<dt class="text-muted">{m.exams_edits_pastes()}</dt>
					<dd class="font-medium">
						{m.exams_edits_pastes_value({
							count: props.segmentation.pastes.count,
							chars: props.segmentation.pastes.chars,
						})}
					</dd>
				</div>
				<div class="sm:col-span-2">
					<dt class="text-muted">{m.exams_edits_kinds()}</dt>
					<dd class="font-medium">
						{kinds
							.map(
								([kind, count]) =>
									`${KIND_LABELS[kind as InputKind]()} ${count}`,
							)
							.join(" · ")}
					</dd>
				</div>
				<div>
					<dt class="text-muted">{m.exams_replay_skew()}</dt>
					<dd class="font-medium" data-testid="replay-skew">
						{skewLabel}
					</dd>
				</div>
			</dl>
		</section>
	);
}

/// A server instant as a time of day with seconds, in the server's zone.
function clock(serverMs: number): string {
	return formatDateTime(new Date(serverMs), {
		weekday: undefined,
		month: undefined,
		day: undefined,
		second: "2-digit",
	});
}
