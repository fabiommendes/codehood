import type { UserActor } from "@/auth/actor";
import type { CourseId } from "@/core/schemas/base";
import { db, type Exam, type Response } from "@/db";
import { m } from "@/i18n";
import { type ClipboardPolicy, clipboardPolicy } from "@/services/clipboard";
import { type EffectiveCodeRun, effectiveCodeRun } from "@/services/code-run";
import { copyMarkersOf } from "@/services/copy-marker";
import {
	type AttemptState,
	attemptOf,
	examPhase,
	examSchedule,
	examTypeLabels,
	previewAttemptState,
	timingFor,
} from "@/services/exam-state";
import type { CodeBlocksHtml } from "@/ui/code-blocks";
import { examBadge, formatDuration } from "@/ui/exam-display";
import { highlightQuestionCodeBlocks } from "@/ui/highlight-code-blocks";
import { highlightCodeBlocks, renderMarkdown } from "@/ui/markdown";
import {
	durationToMinutes,
	formatDateTime,
	toDuration,
} from "@/utils/schedule-time";
import { type AttemptView, loadAttemptView } from "./load-attempt-view";
import type { CourseException } from "./load-exam-exceptions";

export interface StudentExamInput {
	course: CourseId;
	exam: Exam;
	actor: UserActor;
	/// The exceptions of the exam by username, ignored by a preview.
	exceptions?: ReadonlyMap<string, CourseException>;
	now: Date;
	/// Reads the instructor's simulation instead of the actor's own attempt.
	preview: boolean;
}

/// Everything the student's part of the exam page draws on.
export interface StudentExam {
	attempt: Response | null;
	state: AttemptState;
	view: AttemptView;
	/// The line under the title: type, date, duration and tags.
	meta: string[];
	badge: { label: string; className: string };
	descriptionHtml: string | null;
	preambleHtml: string | null;
	/// The highlighted code of the exam's text attachments.
	attachmentCodeBlocks: CodeBlocksHtml;
	clipboard: ClipboardPolicy;
	copyMarkers: Record<string, string>;
	codeRun: EffectiveCodeRun;
	/// The anchors of the page, in page order, for the course card.
	sections: { id: string; label: string }[];
	now: Date;
}

/**
 * Builds the line under the title of an exam: type, date, duration with extra time, and tags.
 *
 * @param input.ownException The viewer's own exception, which moves the date and adds time.
 * @param input.unscheduled Whether an exam with no date says so instead of leaving it out.
 */
export function examMeta(input: {
	exam: Exam;
	shown: { scheduledAt: Date | null };
	ownException: CourseException | null;
	unscheduled: boolean;
}): string[] {
	const { exam, shown, ownException, unscheduled } = input;
	const personalExtra = ownException?.extraTime ?? null;
	return [
		examTypeLabels[exam.type],
		ownException?.scheduledAt
			? m.exams_detail_new_date({
					date: formatDateTime(ownException.scheduledAt),
				})
			: shown.scheduledAt
				? formatDateTime(shown.scheduledAt)
				: unscheduled
					? m.exams_not_scheduled()
					: null,
		personalExtra
			? m.exams_detail_duration_personal({
					// The class's own extra time is part of the duration the student's extra comes on top of.
					duration: formatDuration(
						exam.duration && exam.extraTime
							? toDuration(
									durationToMinutes(exam.duration) +
										durationToMinutes(exam.extraTime),
								)
							: exam.duration,
						shown.scheduledAt,
					),
					extra: formatDuration(personalExtra),
				})
			: exam.extraTime
				? m.exams_detail_duration_extra({
						duration: formatDuration(exam.duration, shown.scheduledAt),
						extra: formatDuration(exam.extraTime),
					})
				: formatDuration(exam.duration, shown.scheduledAt),
		exam.tags.length > 0 ? exam.tags.join(", ") : null,
	].filter((part): part is string => part !== null);
}

/**
 * Loads what the student's part of an exam page shows, for a student or for the instructor's simulation.
 *
 * A preview reads the simulation and gives the actor no personal exception; everything else is the same.
 */
export async function loadStudentExam(
	input: StudentExamInput,
): Promise<StudentExam> {
	const { course, exam, actor, now, preview } = input;
	// A simulation answers the exam as scheduled for the class: no student's exception applies.
	const exceptions = preview ? new Map() : (input.exceptions ?? new Map());
	const schedule = examSchedule(exam, exceptions);
	const ownException = preview
		? null
		: (exceptions.get(actor.username) ?? null);
	const shown = timingFor(schedule, preview ? null : actor.username);

	// The student's newest attempt; practice exams open one per session. A simulation is a response of its own, flagged `preview`.
	const readAttempt = async () =>
		(
			await db.response.findMany(
				{
					course,
					exam: exam.slug,
					author: actor.username,
					...(preview
						? { preview: true }
						: { practice: exam.type === "PRACTICE" ? undefined : false }),
				},
				{ actor },
			)
		).at(-1) ?? null;
	let attempt = await readAttempt();
	// A simulation never expires into a grade, so only the student's attempt takes the state of their own window.
	const stateOf = (current: Response | null) =>
		preview
			? previewAttemptState(schedule.base, current, now)
			: attemptOf(schedule, actor.username, current, now);
	let state = stateOf(attempt);
	// An attempt that ran out of time was never closed by anyone: grade its objective answers before the student reads the result.
	if (
		!preview &&
		attempt &&
		exam.type !== "PRACTICE" &&
		(state.kind === "submitted" || state.kind === "results")
	) {
		const settled = await db.response.settleExpired(
			{ course, exam: exam.slug, author: actor.username },
			{ actor },
		);
		if (settled > 0) {
			attempt = await readAttempt();
			state = stateOf(attempt);
		}
	}

	const view = await loadAttemptView({
		course,
		exam,
		actor,
		schedule,
		attempt,
		state,
		granted: await db.examQuestion.forAttempt(
			{ course, exam: exam.slug },
			{ actor },
		),
		now,
	});

	// Rendered like a resource note: PLAINTEXT/HTML text is shown as-is rather
	// than interpreted, since neither is safe to trust with raw markup.
	const render = async (text: string) =>
		text && exam.format === "MARKDOWN"
			? await highlightCodeBlocks(renderMarkdown(text))
			: null;
	return {
		attempt,
		state,
		view,
		meta: examMeta({ exam, shown, ownException, unscheduled: false }),
		badge: examBadge(examPhase(shown, now), state),
		descriptionHtml: await render(exam.description ?? ""),
		preambleHtml: await render(exam.preamble ?? ""),
		attachmentCodeBlocks: await highlightQuestionCodeBlocks({
			attachments: exam.attachments,
		}),
		// What the student may not copy or paste, and the marker of each question they copy from; PRACTICE exams inject nothing.
		clipboard: clipboardPolicy(exam, ownException),
		copyMarkers: copyMarkersOf(exam, actor.username),
		codeRun: effectiveCodeRun(exam),
		sections: [
			...(exam.preamble
				? [{ id: "instructions", label: m.exams_detail_instructions() }]
				: []),
			{ id: "questions", label: m.exams_detail_questions_heading() },
		],
		now,
	};
}
