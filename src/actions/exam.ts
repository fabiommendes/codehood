import { defineAction } from "astro:actions";
import { requireUser } from "@/auth/require-user";
import { FieldError, InvalidData, NotFound } from "@/core/error";
import {
	examAnswer,
	examParams,
	examReopenAttempt,
	examSetAnswerHistory,
} from "@/core/schemas/exam";
import {
	examExceptionRemove,
	examExceptionSave,
} from "@/core/schemas/exam-exception";
import { db } from "@/db";
import { effectiveAnswerHistory } from "@/services/answer-history";
import { parseCourseParams } from "@/urls";
import { parseLocalDateTime, toDuration } from "@/utils/schedule-time";
import { withServiceErrors } from "./helpers";

export const exam = {
	/** Opens the actor's attempt at an exam that is open now, or the instructor's simulation of it. */
	start: defineAction({
		input: examParams,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.response.create(
				{ course: parseCourseParams(input), exam: input.exam },
				{ actor },
			);
		}),
	}),

	/** Replaces the instructor's simulation of an exam with a new one (instructor only). */
	restartPreview: defineAction({
		input: examParams,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.response.restartPreview(
				{ course: parseCourseParams(input), exam: input.exam },
				{ actor },
			);
		}),
	}),

	/**
	 * Records the actor's answer to one question of their open attempt.
	 *
	 * Answers with the server clock and the exam's
	 * effective answer-history switch. A `SUBMIT` also answers with the sends
	 * of the question, so the page needs no second call for the counter.
	 */
	answer: defineAction({
		input: examAnswer,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			const { payload, question, kind, ...rest } = input;
			const course = parseCourseParams(rest);
			const saved = await db.response.answer(
				{ course, exam: input.exam, question, payload, kind },
				{ actor },
			);
			// Read only after the save, and never allowed to fail it.
			const sends =
				kind === "SUBMIT"
					? await db.gradingJob
							.forStudent({ response: saved.response, question }, { actor })
							.catch(() => undefined)
					: undefined;
			// The page measures its clock offset from this stamp.
			return {
				serverNow: Date.now(),
				duplicate: saved.duplicate,
				answerHistory: saved.answerHistory,
				...(sends === undefined ? {} : { sends }),
			};
		}),
	}),

	/** Ends the exam now: completes it and closes the attempts in progress (instructor only). */
	close: defineAction({
		input: examParams,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.exam.close(
				{ course: parseCourseParams(input), slug: input.exam },
				{ actor },
			);
		}),
	}),

	/** Releases the exam's grades to its students (instructor only). */
	releaseGrades: defineAction({
		input: examParams,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			const released = await db.exam.releaseGrades(
				{ course: parseCourseParams(input), slug: input.exam },
				{ actor },
			);
			return { releasedAt: released.gradesReleasedAt };
		}),
	}),

	/**
	 * Turns the recording of the exam's edit history on or off (instructor only).
	 *
	 * Answers with the effective switch after the change.
	 */
	setAnswerHistory: defineAction({
		input: examSetAnswerHistory,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			const { enabled, ...rest } = input;
			const updated = await db.exam.setAnswerHistory(
				{ course: parseCourseParams(rest), slug: input.exam },
				enabled,
				{ actor },
			);
			return { answerHistory: effectiveAnswerHistory(updated) };
		}),
	}),

	/** Closes the actor's attempt; no further answers are accepted. */
	finish: defineAction({
		input: examParams,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.response.finish(
				{ course: parseCourseParams(input), exam: input.exam },
				{ actor },
			);
		}),
	}),

	/**
	 * Reopens one student's closed attempt so they can keep answering (instructor only).
	 *
	 * A thin layer over `db.response.update` with `acceptingSubmissions: true`
	 * on the student's graded attempt; the answers already given stay.
	 *
	 * @throws {@link NotFound} If the course, the exam or the attempt does not exist.
	 * @throws {@link NotAllowed} If the actor does not own the course.
	 * @throws {@link InvalidData} If the student's personal window has already closed.
	 */
	reopenAttempt: defineAction({
		input: examReopenAttempt,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			const course = parseCourseParams(input);
			const [attempt] = await db.response.findMany(
				{ course, exam: input.exam, author: input.username, practice: false },
				{ actor },
			);
			if (!attempt) throw new NotFound("response");
			await db.response.update(
				{ publicId: attempt.publicId, course },
				{ acceptingSubmissions: true },
				{ actor },
			);
		}),
	}),

	/**
	 * Grants or changes one student's exception on an exam (instructor only).
	 *
	 * A thin layer over `db.examException.upsert`: an empty extra time or date
	 * clears that part. A rule the service refuses shows on its field.
	 *
	 * The dialog sends the version of the exception the page loaded, or
	 * `"none"` when the page showed none: then the save only creates, so an
	 * exception another tab granted meanwhile is not overwritten. Without a
	 * version the save is unconditional, as in every other action.
	 */
	saveException: defineAction({
		input: examExceptionSave,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			try {
				await db.examException.upsert(
					{
						course: parseCourseParams({
							discipline: input.discipline,
							course: input.course,
						}),
						exam: input.exam,
						username: input.username,
						extraTime: input.extraMinutes
							? toDuration(input.extraMinutes)
							: null,
						scheduledAt: input.scheduledAt
							? parseLocalDateTime(input.scheduledAt)
							: null,
						note: input.note || null,
						allowCopy: input.allowCopy ?? false,
						allowPaste: input.allowPaste ?? false,
					},
					{ actor, expectedUpdatedAt: input.updatedAt },
				);
			} catch (error) {
				if (!(error instanceof InvalidData)) throw error;
				const [field, issues] = Object.entries(error.errors)[0] ?? [];
				const message = issues?.[0]?.message ?? error.message;
				throw new FieldError(
					field === "extraTime" ? "extraMinutes" : (field ?? "$"),
					message,
				);
			}
		}),
	}),

	/** Removes one student's exception, taking them back to the exam's own timing (instructor only). */
	removeException: defineAction({
		input: examExceptionRemove,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.examException.delete(
				{
					course: parseCourseParams(input),
					exam: input.exam,
					username: input.username,
				},
				{ actor },
			);
		}),
	}),
};
