/**
 * The replay of one answer, in an editor window: the text at any point of its
 * edit history beside a timeline of segments and attempt events, and under
 * them a player with the activity along the replay. Everything is rebuilt here
 * from the stored batches.
 *
 * The window has the dots of the code editor: maximized, it takes the content
 * area and shows the statement beside the text.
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
import EditorWindow, {
	type WindowState,
} from "@/components/runner/EditorWindow";
import { createEditor, type RunnerEditor } from "@/components/runner/editor";
import type { AnswerEditHistoryResult } from "@/core/schemas/answer-edit";
import { m } from "@/i18n";
import { languageLabel } from "@/runner/languages";
import type { InputKind } from "@/services/answer-edits/codec";
import {
	type ActivityBin,
	activityBins,
	buildReplay,
	changedRange,
	checkReplay,
	editAtServerTime,
	frameAt,
	gapTexts,
	type Playback,
	playbackOf,
	type Replay,
	type ReplayCheck,
	relativeTime,
	segmentStartMs,
	type TextChange,
	type TimelineItem,
	textBefore,
	timelineItems,
	typingStats,
} from "@/services/answer-edits/replay";
import {
	type EditSegment,
	type GapSegment,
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
	/// Title of the window: the student and the question.
	label: string;
	/// The statement as HTML, shown beside the text while the window is maximized.
	statement: string;
	/// When the attempt started, in server ms: the zero of every time shown.
	start: number | null;
	/// Hides what would teach a student how the history reads them.
	present: boolean;
}

/// The props once the payload is read.
interface ReplayInput extends Omit<AnswerReplayProps, "payload"> {
	history: AnswerEditHistoryResult;
	events: ReplayEvent[];
}

/// The speeds the player offers.
const SPEEDS = [1, 2, 4, 8, 16] as const;

/// Columns of the activity strip.
const BINS = 160;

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
	const { payload, ...rest } = props;
	const input: ReplayInput = { ...decodeReplayPayload(payload), ...rest };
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

/// The change shown over the text: what a segment or a gap inserted and removed.
interface Shown {
	text: string;
	change: TextChange | null;
}

function Player(
	props: ReplayInput & { built: Extract<Built, { ok: true }> },
): JSX.Element {
	const { replay, playback, segmentation, check, items } = props.built;
	const total = replay.edits.length;
	const editSegments = segmentation.segments.filter(
		(segment): segment is EditSegment => segment.type === "edits",
	);
	const startOf = (segment: Segment) => segmentStartMs(segment, replay.edits);
	const origin = originOf(
		props.start,
		segmentation.segments.map(startOf),
		props.events,
	);
	const since = (serverMs: number | null) =>
		serverMs === null
			? m.exams_replay_time_unknown()
			: origin === null
				? clock(serverMs)
				: relativeTime(serverMs - origin);

	/// Playback ms; `pinned`, when set, fixes the edits shown regardless of it.
	const [position, setPosition] = createSignal(playback.totalMs);
	const [pinned, setPinned] = createSignal<number | null>(
		props.t === null ? total : editAtServerTime(replay.edits, props.t),
	);
	/// A gap picked on the timeline: the text shows what it changed.
	const [gap, setGap] = createSignal<GapSegment | null>(null);
	const [playing, setPlaying] = createSignal(false);
	const [speed, setSpeed] = createSignal<number>(1);
	const [windowState, setWindowState] = createSignal<WindowState>("inline");
	let playButton: HTMLButtonElement | undefined;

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
		if (gap()) return null;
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
	const shown = createMemo<Shown>(() => {
		const picked = gap();
		if (picked) {
			const { before, after } = gapTexts(
				replay,
				picked,
				props.history.answerText,
			);
			return { text: after, change: changedRange(before, after) };
		}
		const segment = current();
		return {
			text: text(),
			change: segment
				? changedRange(textBefore(replay, segment.firstEdit), text())
				: null,
		};
	});

	/// Shows exactly `count` edits, as a click on the timeline does.
	const pin = (count: number, picked: GapSegment | null = null) => {
		setPlaying(false);
		setPinned(count);
		setGap(picked);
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
	const seek = (value: number) => {
		setPinned(null);
		setGap(null);
		setPosition(Math.max(0, Math.min(value, playback.totalMs)));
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
		setGap(null);
		if (fixed !== null) setPinned(null);
		if (fixed === total || position() >= playback.totalMs) setPosition(0);
		setPlaying(true);
	};

	const shownTime = createMemo(() => {
		const picked = gap();
		if (picked) return startOf(picked);
		const { applied, fraction } = frame();
		const edit = replay.edits[fraction > 0 ? applied : applied - 1];
		return edit?.time?.serverMs ?? null;
	});
	const barPosition = () => {
		const fixed = pinned();
		if (fixed === null) return position();
		return fixed === 0 ? 0 : (playback.ends[fixed - 1] ?? 0);
	};
	/// Where a server instant falls on the playback: the start of the first edit at or after it.
	const playbackAt = (serverMs: number) => {
		const edit = editAtServerTime(replay.edits, serverMs);
		return edit < total ? (playback.starts[edit] ?? 0) : playback.totalMs;
	};

	const maximized = () => windowState() === "maximized";
	const languageName = props.language
		? languageLabel(props.language as LanguageId)
		: m.exams_replay_text();

	return (
		<div data-testid="answer-replay">
			<EditorWindow
				filename={props.label}
				language={languageName}
				actions={<Status check={check} history={props.history} />}
				stem={() => (
					<div
						data-testid="replay-window-statement"
						innerHTML={props.statement}
					/>
				)}
				onStateChange={setWindowState}
				onFocusEditor={() => playButton?.focus()}
				below={
					<Controls
						playback={playback}
						bins={activityBins(replay.edits, playback, BINS)}
						events={props.events.map((event) => ({
							event,
							at: playbackAt(event.serverMs),
						}))}
						segments={editSegments}
						position={barPosition()}
						playing={playing()}
						speed={speed()}
						applied={frame().applied}
						total={total}
						time={since(shownTime())}
						onSeek={seek}
						onToggle={toggle}
						onStep={step}
						onSpeed={setSpeed}
						playRef={(element) => {
							playButton = element;
						}}
					/>
				}
			>
				<div
					class={`flex flex-col lg:flex-row ${maximized() ? "h-full" : "h-[58vh]"}`}
					data-editor-fill
				>
					<section
						class="flex min-h-0 min-w-0 flex-1 flex-col"
						aria-label={m.exams_replay_answer()}
						data-editor-fill
					>
						<Show
							when={props.language}
							fallback={<TextView shown={shown()} mono={props.code} />}
						>
							{(language) => (
								<CodeView shown={shown()} language={language() as LanguageId} />
							)}
						</Show>
					</section>
					<Timeline
						items={items}
						current={current()}
						gap={gap()}
						replay={replay}
						history={props.history}
						segmentation={segmentation}
						origin={origin}
						present={props.present}
						since={since}
						startOf={startOf}
						onPick={(item) => {
							if (item.type === "event") {
								pin(editAtServerTime(replay.edits, item.event.serverMs));
							} else if (item.segment.type === "gap") {
								pin(item.segment.beforeEdit, item.segment);
							} else {
								pin(segmentEnd(item.segment));
							}
						}}
					/>
				</div>
			</EditorWindow>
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
			items: timelineItems(segmentation.segments, props.events, replay.edits),
		};
	} catch (error) {
		if (error instanceof TypeError) return { ok: false };
		throw error;
	}
}

/// The zero of the times shown: the start of the attempt, or anything placed before it.
function originOf(
	start: number | null,
	segmentStarts: readonly (number | null)[],
	events: readonly ReplayEvent[],
): number | null {
	const times = [
		...(start === null ? [] : [start]),
		...segmentStarts.filter((time): time is number => time !== null),
		...events.map((event) => event.serverMs),
	];
	return times.length > 0 ? Math.min(...times) : null;
}

/// The check and the state of the history, short, in the title bar.
function Status(props: {
	check: ReplayCheck;
	history: AnswerEditHistoryResult;
}): JSX.Element {
	const checks = {
		matches: [
			"badge-success",
			m.exams_replay_check_matches_short(),
			m.exams_replay_check_matches(),
		],
		differs: [
			"badge-error",
			m.exams_replay_check_differs_short(),
			m.exams_replay_check_differs(),
		],
		unverifiable: [
			"badge-ghost",
			m.exams_replay_check_unverifiable_short(),
			m.exams_replay_check_unverifiable(),
		],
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
	const [tone, short, long] = checks[props.check];
	return (
		<>
			<span
				class={`badge badge-sm badge-soft ${tone}`}
				title={long}
				data-testid="replay-check"
				data-check={props.check}
			>
				{short}
			</span>
			<Show when={props.history.state !== "complete"}>
				<span
					class="badge badge-sm badge-soft badge-warning"
					data-testid="replay-state"
					data-state={props.history.state}
				>
					{states[props.history.state]}
				</span>
			</Show>
			<span
				class="badge badge-sm badge-ghost"
				title={
					worstError > 0
						? m.exams_replay_precision_approximate({
								error: durationLabel(worstError),
							})
						: m.exams_replay_precision_exact()
				}
				data-testid="replay-precision"
				data-precision={worstError > 0 ? "approximate" : "exact"}
			>
				{worstError > 0
					? m.exams_replay_precision_approximate_short({
							error: durationLabel(worstError),
						})
					: m.exams_replay_precision_exact_short()}
			</span>
		</>
	);
}

/// A text answer, with what the current change inserted shaded and what it removed struck out.
function TextView(props: { shown: Shown; mono: boolean }): JSX.Element {
	let anchor: HTMLElement | undefined;
	createEffect(() => {
		props.shown;
		anchor?.scrollIntoView({ block: "nearest" });
	});
	const parts = createMemo(() => {
		const { text, change } = props.shown;
		if (!change) return { head: text, removed: "", inserted: "", tail: "" };
		return {
			head: text.slice(0, change.from),
			removed: change.removed,
			inserted: text.slice(change.from, change.to),
			tail: text.slice(change.to),
		};
	});
	return (
		<pre
			class="min-h-0 flex-1 overflow-auto p-4 text-sm leading-relaxed break-words whitespace-pre-wrap"
			classList={{ "font-sans": !props.mono, "font-mono": props.mono }}
			data-testid="replay-text"
		>
			{parts().head}
			<span ref={anchor} />
			<Show when={parts().removed}>
				<del class="bg-error/20 text-(--code-muted)">{parts().removed}</del>
			</Show>
			<Show when={parts().inserted}>
				<ins class="bg-success/25 no-underline">{parts().inserted}</ins>
			</Show>
			{parts().tail}
		</pre>
	);
}

/// A code answer in the read-only editor, with the current change marked.
function CodeView(props: { shown: Shown; language: LanguageId }): JSX.Element {
	let parent!: HTMLDivElement;
	let editor: RunnerEditor | null = null;
	let disposed = false;
	const [ready, setReady] = createSignal(false);
	onMount(() => {
		void createEditor({
			parent,
			doc: props.shown.text,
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
		const { text, change } = props.shown;
		if (!ready() || !editor) return;
		if (editor.getCode() !== text) editor.setCode(text);
		editor.setHighlight(change);
	});
	return (
		<div
			ref={parent}
			class="min-h-0 flex-1 overflow-auto"
			data-editor-fill
			data-testid="replay-code"
			data-code={props.shown.text}
		/>
	);
}

/// Colors of the activity by kind of edit, and their legend.
const ACTIVITY: {
	kind: keyof ActivityBin;
	fill: string;
	label: () => string;
}[] = [
	{
		kind: "typing",
		fill: "var(--color-info)",
		label: m.exams_edits_kind_typing,
	},
	{
		kind: "paste",
		fill: "var(--color-warning)",
		label: m.exams_edits_kind_paste,
	},
	{
		kind: "delete",
		fill: "var(--color-error)",
		label: m.exams_edits_kind_delete,
	},
	{ kind: "other", fill: "var(--code-muted)", label: m.exams_edits_kind_other },
];

/// Events drawn under the activity: the page or the window left the student's view.
const AWAY = new Set(["blur", "hidden", "pagehide", "offline"]);

/// The player: the activity strip, which seeks on click, and the controls.
function Controls(props: {
	playback: Playback;
	bins: ActivityBin[];
	events: { event: ReplayEvent; at: number }[];
	segments: readonly EditSegment[];
	position: number;
	playing: boolean;
	speed: number;
	applied: number;
	total: number;
	time: string;
	onSeek(value: number): void;
	onToggle(): void;
	onStep(direction: 1 | -1): void;
	onSpeed(value: number): void;
	playRef(element: HTMLButtonElement): void;
}): JSX.Element {
	const span = () => Math.max(props.playback.totalMs, 1);
	const x = (ms: number) => (ms / span()) * BINS;
	const peak = () =>
		Math.max(
			1,
			...props.bins.map((bin) =>
				Math.sqrt(bin.typing + bin.paste + bin.delete + bin.other),
			),
		);
	/// Bar heights grow with the square root of the units, so typing shows beside a paste.
	const bars = createMemo(() =>
		props.bins.flatMap((bin, index) => {
			const sum = bin.typing + bin.paste + bin.delete + bin.other;
			if (sum === 0) return [];
			const height = (Math.sqrt(sum) / peak()) * 30;
			let y = 32;
			return ACTIVITY.filter(({ kind }) => bin[kind] > 0).map(
				({ kind, fill }) => {
					const h = (bin[kind] / sum) * height;
					y -= h;
					return { x: index, y, h, fill };
				},
			);
		}),
	);
	let strip!: SVGSVGElement;
	const seekAt = (event: MouseEvent) => {
		const box = strip.getBoundingClientRect();
		props.onSeek(
			((event.clientX - box.left) / box.width) * props.playback.totalMs,
		);
	};
	return (
		<section
			class="flex flex-col gap-1.5 border-t border-(--code-border) bg-(--code-panel) px-3 py-2 text-xs"
			aria-label={m.exams_replay_player()}
		>
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: the range input under the strip seeks by keyboard. */}
			<svg
				ref={strip}
				viewBox={`0 0 ${BINS} 40`}
				preserveAspectRatio="none"
				class="h-12 w-full cursor-pointer"
				role="img"
				aria-label={m.exams_replay_activity()}
				data-testid="replay-activity"
				onClick={seekAt}
			>
				<For each={props.segments.filter((s) => s.attention.length > 0)}>
					{(segment) => (
						<rect
							x={x(props.playback.starts[segment.firstEdit] ?? 0) - 0.5}
							y={0}
							width={1}
							height={2}
							fill="var(--color-warning)"
						/>
					)}
				</For>
				<For each={bars()}>
					{(bar) => (
						<rect
							x={bar.x + 0.1}
							y={bar.y}
							width={0.8}
							height={bar.h}
							fill={bar.fill}
						/>
					)}
				</For>
				<For each={props.playback.breaks}>
					{(entry) => (
						<line
							x1={x(entry.at)}
							x2={x(entry.at)}
							y1={2}
							y2={32}
							stroke="var(--code-muted)"
							stroke-width={0.3}
							stroke-dasharray="1 1"
							vector-effect="non-scaling-stroke"
						>
							<title>
								{entry.kind === "page"
									? m.exams_replay_break_page()
									: m.exams_replay_break_pause({
											duration: durationLabel(entry.realMs ?? 0),
										})}
							</title>
						</line>
					)}
				</For>
				<For each={props.events.filter(({ event }) => AWAY.has(event.kind))}>
					{({ at }) => (
						<rect
							x={x(at) - 0.3}
							y={35}
							width={0.6}
							height={5}
							fill="var(--color-error)"
						/>
					)}
				</For>
				<line
					x1={x(props.position)}
					x2={x(props.position)}
					y1={0}
					y2={40}
					stroke="var(--code-fg)"
					stroke-width={1.5}
					vector-effect="non-scaling-stroke"
				/>
			</svg>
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
			<div class="flex flex-wrap items-center gap-2">
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					onClick={() => props.onStep(-1)}
					aria-label={m.exams_replay_previous()}
					title={m.exams_replay_previous()}
					data-testid="replay-previous"
				>
					⏮
				</button>
				<button
					ref={props.playRef}
					type="button"
					class="btn btn-primary btn-xs min-w-16"
					onClick={props.onToggle}
					data-testid="replay-play"
					disabled={props.total === 0}
				>
					{props.playing ? m.exams_replay_pause() : m.exams_replay_play()}
				</button>
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					onClick={() => props.onStep(1)}
					aria-label={m.exams_replay_next()}
					title={m.exams_replay_next()}
					data-testid="replay-next"
				>
					⏭
				</button>
				<select
					class="select select-xs w-16 bg-(--code-bg)"
					aria-label={m.exams_replay_speed()}
					value={props.speed}
					onChange={(event) => props.onSpeed(Number(event.currentTarget.value))}
				>
					<For each={SPEEDS}>
						{(value) => <option value={value}>{value}×</option>}
					</For>
				</select>
				<span
					class="font-mono text-sm tabular-nums text-(--code-fg)"
					data-testid="replay-time"
				>
					{props.time}
				</span>
				<span
					class="text-(--code-muted) tabular-nums"
					data-testid="replay-position"
					data-applied={props.applied}
				>
					{m.exams_replay_position({
						current: props.applied,
						total: props.total,
					})}
				</span>
				<span class="ml-auto flex flex-wrap items-center gap-3 text-(--code-muted)">
					<For each={ACTIVITY}>
						{(entry) => (
							<span class="flex items-center gap-1">
								<span
									class="inline-block size-2 rounded-sm"
									style={{ background: entry.fill }}
								/>
								{entry.label()}
							</span>
						)}
					</For>
				</span>
			</div>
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

/// The color of the rail of a timeline item, by what it is.
function railOf(item: TimelineItem<ReplayEvent>): string {
	if (item.type === "event") {
		return AWAY.has(item.event.kind) ? "bg-error/60" : "bg-base-content/20";
	}
	const segment = item.segment;
	if (segment.type === "gap") return "bg-warning";
	if (segment.derived === "wipe" || segment.kind === "delete")
		return "bg-error";
	if (segment.kind === "paste" || segment.derived === "large-insertion")
		return "bg-warning";
	if (segment.kind === "typing" || segment.kind === "composition")
		return "bg-info";
	return "bg-base-content/40";
}

const ATTENTION_LABELS = {
	paste: m.exams_edits_kind_paste,
	wipe: m.exams_replay_wipe,
	"large-insertion": m.exams_replay_large,
	gap: m.exams_replay_gap,
} as const;

/// The side column: when the attempt started, its numbers, then segments and events in order.
function Timeline(props: {
	items: TimelineItem<ReplayEvent>[];
	current: EditSegment | null;
	gap: GapSegment | null;
	replay: Replay;
	history: AnswerEditHistoryResult;
	segmentation: Segmentation;
	origin: number | null;
	present: boolean;
	since(serverMs: number | null): string;
	startOf(segment: Segment): number | null;
	onPick(item: TimelineItem<ReplayEvent>): void;
}): JSX.Element {
	let list!: HTMLOListElement;
	createEffect(() => {
		props.current;
		props.gap;
		list?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
	});
	return (
		<section
			class="flex max-h-[45%] min-h-0 shrink-0 flex-col border-t border-(--code-border) bg-base-100 text-base-content lg:max-h-none lg:w-[24rem] lg:border-t-0 lg:border-l"
			aria-label={m.exams_replay_segments()}
		>
			<Stats
				segmentation={props.segmentation}
				history={props.history}
				origin={props.origin}
			/>
			<ol
				ref={list}
				class="flex min-h-0 flex-1 flex-col overflow-y-auto text-sm"
				data-testid="replay-timeline"
			>
				<For each={props.items}>
					{(item) => (
						<TimelineEntry
							item={item}
							active={
								item.type === "segment" &&
								(item.segment === props.current || item.segment === props.gap)
							}
							replay={props.replay}
							answerText={props.history.answerText}
							present={props.present}
							since={props.since}
							startOf={props.startOf}
							onPick={() => props.onPick(item)}
						/>
					)}
				</For>
			</ol>
		</section>
	);
}

function TimelineEntry(props: {
	item: TimelineItem<ReplayEvent>;
	active: boolean;
	replay: Replay;
	answerText: string | null;
	present: boolean;
	since(serverMs: number | null): string;
	startOf(segment: Segment): number | null;
	onPick(): void;
}): JSX.Element {
	const [open, setOpen] = createSignal(false);
	const item = props.item;
	const at =
		item.type === "segment" ? props.startOf(item.segment) : item.event.serverMs;
	return (
		<li
			class="relative border-b border-edge/60"
			classList={{ "bg-base-300": props.active }}
			data-active={props.active ? "" : undefined}
		>
			<span
				class={`absolute inset-y-0 left-0 w-1 ${railOf(item)}`}
				aria-hidden="true"
			/>
			<div class="flex items-stretch">
				<button
					type="button"
					class="flex min-w-0 flex-1 items-baseline gap-3 py-1.5 pr-1 pl-3 text-left hover:bg-base-200"
					title={m.exams_replay_jump()}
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
					onClick={props.onPick}
				>
					<span class="w-20 shrink-0 font-mono text-xs text-muted tabular-nums">
						{props.since(at)}
					</span>
					<span class="flex min-w-0 flex-col gap-0.5">
						{item.type === "segment" ? (
							<SegmentLine segment={item.segment} />
						) : (
							<EventLine event={item.event} />
						)}
					</span>
				</button>
				<Show when={item.type === "segment"}>
					<button
						type="button"
						class="btn btn-ghost btn-xs h-auto self-stretch rounded-none px-2"
						aria-expanded={open()}
						aria-label={m.exams_replay_details()}
						title={m.exams_replay_details()}
						data-testid="replay-details-toggle"
						onClick={() => setOpen(!open())}
					>
						<span
							class="inline-block transition-transform"
							classList={{ "rotate-90": open() }}
							aria-hidden="true"
						>
							▸
						</span>
					</button>
				</Show>
			</div>
			<Show when={open() && item.type === "segment" ? item.segment : null}>
				{(segment) => (
					<SegmentDetails
						segment={segment()}
						replay={props.replay}
						answerText={props.answerText}
						present={props.present}
					/>
				)}
			</Show>
		</li>
	);
}

function SegmentLine(props: { segment: Segment }): JSX.Element {
	const segment = props.segment;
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
			<span class="font-medium">{title}</span>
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

/// What a segment did, in full: its times, its pace and the text it inserted and removed.
function SegmentDetails(props: {
	segment: Segment;
	replay: Replay;
	answerText: string | null;
	present: boolean;
}): JSX.Element {
	const segment = props.segment;
	const change = createMemo(() => {
		if (segment.type === "gap") {
			const { before, after } = gapTexts(
				props.replay,
				segment,
				props.answerText,
			);
			const range = changedRange(before, after);
			return {
				removed: range.removed,
				inserted: after.slice(range.from, range.to),
			};
		}
		const before = textBefore(props.replay, segment.firstEdit);
		const after = props.replay.textAt(segment.firstEdit + segment.editCount);
		const range = changedRange(before, after);
		return {
			removed: range.removed,
			inserted: after.slice(range.from, range.to),
		};
	});
	const facts = (): string[] => {
		if (segment.type === "gap") {
			return segment.markers.length > 0
				? [segment.markers.map((marker) => marker.reason).join(", ")]
				: [];
		}
		const lines = [
			m.exams_replay_duration({
				duration: durationLabel(segment.endPerfMs - segment.startPerfMs),
			}),
			m.exams_replay_revisions({
				first: segment.firstRevision,
				last: segment.lastRevision,
			}),
		];
		if (segment.start?.precision === "approximate") {
			lines.push(
				m.exams_replay_time_error({
					error: durationLabel(segment.start.maxErrorMs),
				}),
			);
		}
		if (!props.present) {
			const stats = typingStats(segment);
			if (stats.charsPerMinute !== null && segment.kind === "typing") {
				lines.push(m.exams_replay_pace({ value: stats.charsPerMinute }));
			}
			if (stats.intervalMs) {
				lines.push(
					m.exams_replay_intervals({
						mean: Math.round(stats.intervalMs.mean),
						deviation: Math.round(stats.intervalMs.deviation),
					}),
				);
			}
		}
		return lines;
	};
	return (
		<div
			class="flex flex-col gap-2 px-3 pt-1 pb-3 pl-6 text-xs"
			data-testid="replay-details"
		>
			<Show when={facts().length > 0}>
				<ul class="flex flex-wrap gap-x-4 gap-y-0.5 text-muted">
					<For each={facts()}>{(fact) => <li>{fact}</li>}</For>
				</ul>
			</Show>
			<Show
				when={change().removed || change().inserted}
				fallback={<p class="text-muted">{m.exams_replay_unchanged()}</p>}
			>
				<Show when={change().removed}>
					<ChangeText
						label={m.exams_replay_removed()}
						text={change().removed}
						kind="removed"
					/>
				</Show>
				<Show when={change().inserted}>
					<ChangeText
						label={m.exams_replay_inserted()}
						text={change().inserted}
						kind="inserted"
					/>
				</Show>
			</Show>
		</div>
	);
}

function ChangeText(props: {
	label: string;
	text: string;
	kind: "inserted" | "removed";
}): JSX.Element {
	return (
		<div>
			<p class="font-semibold">
				{props.label} ({props.text.length})
			</p>
			<pre
				class="mt-0.5 max-h-48 overflow-auto rounded-sm p-2 font-mono break-words whitespace-pre-wrap"
				classList={{
					"bg-success/15": props.kind === "inserted",
					"bg-error/15 line-through decoration-error/50":
						props.kind === "removed",
				}}
				data-testid={`replay-${props.kind}`}
			>
				{props.text}
			</pre>
		</div>
	);
}

function gapLabel(segment: GapSegment): string {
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
function reasonsOf(segment: GapSegment): string {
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
		<span class="text-muted">
			{label}
			{event.blocked ? ` (${m.exams_replay_event_blocked()})` : ""}
		</span>
	);
}

/// When the attempt started, once, and the numbers of the answer.
function Stats(props: {
	segmentation: Segmentation;
	history: AnswerEditHistoryResult;
	origin: number | null;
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
		<div class="border-b border-edge px-3 py-2 text-xs">
			<Show when={props.origin}>
				{(origin) => (
					<p class="font-semibold" data-testid="replay-started">
						{m.exams_replay_started({
							time: formatDateTime(new Date(origin()), { second: "2-digit" }),
						})}
					</p>
				)}
			</Show>
			<dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
				<dt class="text-muted">{m.exams_edits_active()}</dt>
				<dd data-testid="replay-active">
					{durationLabel(props.segmentation.activeMs)}
				</dd>
				<dt class="text-muted">{m.exams_edits_pastes()}</dt>
				<dd>
					{m.exams_edits_pastes_value({
						count: props.segmentation.pastes.count,
						chars: props.segmentation.pastes.chars,
					})}
				</dd>
				<dt class="text-muted">{m.exams_edits_kinds()}</dt>
				<dd>
					{kinds
						.map(
							([kind, count]) => `${KIND_LABELS[kind as InputKind]()} ${count}`,
						)
						.join(" · ")}
				</dd>
				<dt class="text-muted">{m.exams_replay_skew()}</dt>
				<dd data-testid="replay-skew">{skewLabel}</dd>
			</dl>
		</div>
	);
}

/// A server instant as a time of day with seconds, for when the attempt has no start.
function clock(serverMs: number): string {
	return formatDateTime(new Date(serverMs), {
		weekday: undefined,
		month: undefined,
		day: undefined,
		second: "2-digit",
	});
}
