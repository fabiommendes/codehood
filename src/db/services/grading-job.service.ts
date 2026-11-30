/**
 * The queue of submissions waiting for an external worker.
 *
 * A worker authenticated by a `BOT` API key claims jobs, holds a lease on each
 * while it grades, and reports a runner report or a failure. Every transition
 * is a compare-and-swap on the job's state (and holder), so two workers never
 * share a job. The job's owner is the instructor of the course: the key's
 * owner has to teach a course to take its jobs.
 */

import type { z } from "zod";
import type { Actor, UserActor } from "@/auth/actor";
import { ensurePerm } from "@/auth/permissions";
import {
	ImproperBehavior,
	InvalidData,
	NotAllowed,
	NotFound,
} from "@/core/error";
import {
	type ExamId,
	publicId,
	type QuestionDataId,
	type QuestionRefId,
} from "@/core/schemas/base";
import {
	DEFAULT_CLAIM_LIMIT,
	DEFAULT_LEASE_MS,
	gradingJobClaim,
	gradingJobFail,
	gradingJobFailed,
	gradingJobInstructorQuery,
	gradingJobInstructorView,
	gradingJobQueue,
	gradingJobRenew,
	gradingJobRenewed,
	gradingJobReport,
	gradingJobRequeued,
	gradingJobResult,
	gradingJobSchema,
	gradingJobSettle,
	gradingJobSettled,
	gradingJobStudentBatchQuery,
	gradingJobStudentBatchView,
	gradingJobStudentQuery,
	gradingJobStudentView,
	gradingJobSummary,
	gradingJobTotals,
	MAX_JOB_ATTEMPTS,
} from "@/core/schemas/grading-job";
import { scoreValue } from "@/core/score";
import type { ServiceOptsWithoutTx } from "@/db/base-service";
import { touch } from "@/db/conditional-write";
import { defineService, op } from "@/db/define-service";
import { parseJsonColumn } from "@/db/json-columns";
import { m } from "@/i18n";
import type { CodeQuestion, QuestionDocument } from "@/mdq";
import {
	DEFAULT_CODE_ATTEMPTS,
	DEFAULT_CODE_PENALTY,
	decideReport,
	type SentSubmission,
	spentAttempts,
	studentReportView,
} from "@/services/code-grading";
import {
	examResult,
	newestPassesFirst,
	resultPolicy,
	unweighted,
} from "@/services/exam-result";
import { parseCourseParams } from "@/urls";
import type { Prisma, PrismaTx } from "../client";
import { courseRefWhere, valueOrNotFound } from "../utils";
import {
	type ExamGrant,
	grantedDocument,
	issueExamGrant,
	unsafePinnedDocument,
} from "./exam-questions";
import { examReleaseSelect, makeFeedbackService } from "./feedback.service";
import {
	promoteExpiredSends,
	settleCancelledSends,
	unsettledCancelledSends,
} from "./grading-job-queue";

//
// Type definitions
//
export type GradingJobClaim = z.input<typeof gradingJobClaim>;
export type GradingJobRenew = z.input<typeof gradingJobRenew>;
export type GradingJobFail = z.infer<typeof gradingJobFail>;
export type GradingJobQueue = z.infer<typeof gradingJobQueue>;
export type GradingJobSettle = z.infer<typeof gradingJobSettle>;
export type GradingJobStudentQuery = z.infer<typeof gradingJobStudentQuery>;
export type Job = z.infer<typeof gradingJobSchema>;
export type GradingJobResult = z.infer<typeof gradingJobResult>;
export type GradingJobSummary = z.infer<typeof gradingJobSummary>;
export type GradingJobInstructorQuery = z.infer<
	typeof gradingJobInstructorQuery
>;
export type GradingJobInstructorView = z.infer<typeof gradingJobInstructorView>;
export type GradingJobStudentView = z.infer<typeof gradingJobStudentView>;
export type GradingJobStudentBatchQuery = z.infer<
	typeof gradingJobStudentBatchQuery
>;
export type GradingJobStudentBatchView = z.infer<
	typeof gradingJobStudentBatchView
>;

/// What a job needs from its submission, response, exam and course.
const jobInclude = {
	submission: {
		select: {
			id: true,
			publicId: true,
			kind: true,
			status: true,
			payload: true,
			responseId: true,
			question: { select: { id: true, latestId: true } },
			response: {
				select: {
					authorId: true,
					exam: {
						select: {
							id: true,
							slug: true,
							course: {
								select: {
									disciplineSlug: true,
									instructorId: true,
									editionSlug: true,
								},
							},
						},
					},
				},
			},
		},
	},
} satisfies Prisma.GradingJobInclude;

type DbJob = Prisma.GradingJobGetPayload<{ include: typeof jobInclude }>;

/** The service of `client` (the shared client by default). */
export const makeGradingJobService = defineService()((client) => {
	const feedback = makeFeedbackService(client);

	/**
	 * Gives back the jobs whose lease ran out, then takes up to `limit` queued
	 * jobs of the listed workers for the bot, oldest first.
	 *
	 * Only courses the key's owner teaches count. First it sends the last autosave of the attempts that timed out unsent. A job another claim took
	 * first is skipped.
	 *
	 * @throws {@link NotAllowed} The actor is not authenticated by a `BOT` key.
	 * @throws {@link InvalidData} The `course` is not a Course URL.
	 */
	const claim = op({
		args: [gradingJobClaim],
		returns: gradingJobSchema.array(),
		run: async (
			tx: PrismaTx,
			input: GradingJobClaim,
			opts: ServiceOptsWithoutTx,
		): Promise<Job[]> => {
			const bot = botName(opts.actor);
			const owner = (opts.actor as UserActor).username;
			const now = new Date();
			await tx.gradingJob.updateMany({
				where: { state: "CLAIMED", leaseUntil: { lt: now } },
				data: { state: "QUEUED", claimedBy: null, leaseUntil: null },
			});

			const courseUrl =
				input.course === undefined ? null : parseUrl(input.course);
			if (courseUrl !== null && courseUrl.instructor !== owner) return [];

			await promoteExpiredSends(tx, {
				instructor: owner,
				workers: input.workers,
				...(input.questions ? { questions: input.questions } : {}),
				...(input.exam ? { exam: input.exam } : {}),
				course: {
					...(input.discipline ? { disciplineSlug: input.discipline } : {}),
					...(courseUrl
						? {
								disciplineSlug: courseUrl.discipline,
								editionSlug: courseUrl.edition,
							}
						: {}),
				},
			});

			const rows = await tx.gradingJob.findMany({
				where: {
					state: "QUEUED",
					worker: { in: input.workers },
					submission: {
						...(input.questions
							? { question: { slug: { in: input.questions } } }
							: {}),
						response: {
							exam: {
								...(input.exam ? { slug: input.exam } : {}),
								course: {
									instructorId: owner,
									...(input.discipline
										? { disciplineSlug: input.discipline }
										: {}),
									...(courseUrl
										? {
												disciplineSlug: courseUrl.discipline,
												editionSlug: courseUrl.edition,
											}
										: {}),
								},
							},
						},
					},
				},
				orderBy: [{ createdAt: "asc" }, { id: "asc" }],
				take: input.limit ?? DEFAULT_CLAIM_LIMIT,
				include: jobInclude,
			});

			const leaseUntil = new Date(
				now.getTime() + (input.leaseMs ?? DEFAULT_LEASE_MS),
			);
			const jobs: Job[] = [];
			for (const row of rows) {
				const { count } = await tx.gradingJob.updateMany({
					where: { id: row.id, state: "QUEUED" },
					data: { state: "CLAIMED", claimedBy: bot, leaseUntil },
				});
				if (count === 0) continue;
				jobs.push(await toJob(tx, row, leaseUntil));
			}
			return jobs;
		},
	});

	/**
	 * Extends the lease of a job the bot holds, and returns when it now ends.
	 *
	 * @throws {@link NotAllowed} The actor is no `BOT` key, or its owner does not teach the course; status 409 when the bot does not hold the job.
	 * @throws {@link NotFound} No job for the submission.
	 */
	const renew = op({
		args: [publicId, gradingJobRenew],
		returns: gradingJobRenewed,
		run: async (
			tx: PrismaTx,
			submission: string,
			input: GradingJobRenew,
			opts: ServiceOptsWithoutTx,
		): Promise<{ leaseUntil: string }> => {
			const { job, bot } = await heldJob(tx, submission, opts.actor);
			const leaseUntil = new Date(
				Date.now() + (input.leaseMs ?? DEFAULT_LEASE_MS),
			);
			await swap(tx, job, bot, { leaseUntil });
			return { leaseUntil: leaseUntil.toISOString() };
		},
	});

	/**
	 * Gives up a job the bot holds: with `retry` the attempt counts and the job is `FAILED` at the third, without it the job simply returns to the queue.
	 *
	 * @throws {@link NotAllowed} The actor is no `BOT` key, or its owner does not teach the course; status 409 when the bot does not hold the job.
	 * @throws {@link NotFound} No job for the submission.
	 */
	const fail = op({
		args: [publicId, gradingJobFail],
		returns: gradingJobFailed,
		run: async (
			tx: PrismaTx,
			submission: string,
			input: GradingJobFail,
			opts: ServiceOptsWithoutTx,
		): Promise<{ state: DbJob["state"] }> => {
			const { job, bot } = await heldJob(tx, submission, opts.actor);
			return { state: await giveUp(tx, job, bot, input) };
		},
	});

	/**
	 * Applies a runner report to the job the bot holds: a retry, a failed pretest, or a grade written as the bot's own pass.
	 *
	 * The report is kept on the submission whatever it decided.
	 *
	 * @throws {@link NotAllowed} The actor is no `BOT` key, or its owner does not teach the course; status 409 when the bot does not hold the job.
	 * @throws {@link NotFound} No job for the submission.
	 * @throws {@link InvalidData} The report is invalid or does not serve the question.
	 */
	const complete = op({
		args: [publicId, gradingJobReport],
		returns: gradingJobResult,
		run: async (
			tx: PrismaTx,
			submission: string,
			report: unknown,
			opts: ServiceOptsWithoutTx,
		): Promise<GradingJobResult> => {
			const { job, bot } = await heldJob(tx, submission, opts.actor);
			const { submission: sent } = job;
			const question = await codeDocument(tx, job);
			const decision = decideReport(question, report);

			await tx.submission.update({
				where: { id: sent.id },
				data: { runnerReport: report as Prisma.InputJsonValue },
			});

			if (decision.outcome === "retry") {
				const state = await giveUp(tx, job, bot, {
					error: decision.error,
					retry: true,
				});
				return { state, status: sent.status };
			}

			await swap(tx, job, bot, { state: "DONE", leaseUntil: null });
			if (decision.outcome === "pretest-failed") {
				await tx.submission.update({
					where: { id: sent.id },
					data: { status: "PRETEST_FAILED" },
				});
				await touch(tx, "response", { id: sent.responseId }, {});
				return { state: "DONE", status: "PRETEST_FAILED" };
			}

			await feedback.create(
				{
					submission: { id: sent.id },
					ref: bot,
					score: scoreText(decision.score),
					feedback: decision.feedback,
				},
				{ actor: opts.actor, tx },
			);
			return {
				state: "DONE",
				status: "GRADED_AUTOMATICALLY",
				score: decision.score,
			};
		},
	});

	/**
	 * Puts the failed jobs of a question back in the queue with their attempts cleared, and returns how many.
	 *
	 * @throws {@link NotFound} No such course.
	 * @throws {@link NotAllowed} The actor does not teach the course.
	 */
	const requeueFailed = op({
		args: [gradingJobQueue],
		returns: gradingJobRequeued,
		run: async (
			tx: PrismaTx,
			input: GradingJobQueue,
			opts: ServiceOptsWithoutTx,
		): Promise<{ requeued: number }> => {
			const course = await managedCourse(tx, input, opts.actor);
			const { count } = await tx.gradingJob.updateMany({
				where: {
					state: "FAILED",
					id: { in: await failedJobIds(tx, course.id, input) },
				},
				data: {
					state: "QUEUED",
					attempts: 0,
					lastError: null,
					claimedBy: null,
					leaseUntil: null,
				},
			});
			return { requeued: count };
		},
	});

	/**
	 * Marks as `WILL_NOT_GRADE` the sends of the course's real attempts whose job was cancelled and that still wait for a grade.
	 *
	 * Repairs the sends replaced before sending began to settle them.
	 * Returns how many it marked, or with `dryRun` how many it would mark.
	 *
	 * @throws {@link NotFound} No such course.
	 * @throws {@link NotAllowed} The actor does not teach the course.
	 */
	const settleCancelled = op({
		args: [gradingJobSettle],
		returns: gradingJobSettled,
		run: async (
			tx: PrismaTx,
			input: GradingJobSettle,
			opts: ServiceOptsWithoutTx,
		): Promise<{ settled: number }> => {
			const course = await managedCourse(tx, input, opts.actor);
			const where = {
				response: { preview: false, exam: { courseId: course.id } },
			} satisfies Prisma.SubmissionWhereInput;
			if (input.dryRun) {
				const settled = await tx.submission.count({
					where: unsettledCancelledSends(where),
				});
				return { settled };
			}
			return { settled: await settleCancelledSends(tx, where) };
		},
	});

	/**
	 * The jobs of a question by state, the failed ones with their error, and when the instructor's `BOT` keys were last used.
	 *
	 * @throws {@link NotFound} No such course.
	 * @throws {@link NotAllowed} The actor does not teach the course.
	 */
	const summary = op({
		transaction: false,
		args: [gradingJobQueue],
		returns: gradingJobSummary,
		run: async (
			tx: PrismaTx,
			input: GradingJobQueue,
			opts: ServiceOptsWithoutTx,
		): Promise<GradingJobSummary> => {
			const course = await managedCourse(tx, input, opts.actor);
			const [grouped, failed, keys] = await Promise.all([
				tx.$queryRawUnsafe<
					{ state: keyof GradingJobSummary["counts"]; n: number | bigint }[]
				>(
					`SELECT j.state AS state, COUNT(*) AS n ${QUEUE_JOBS_SQL} GROUP BY j.state`,
					...queueParams(course.id, input),
				),
				tx.gradingJob.findMany({
					where: {
						state: "FAILED",
						id: { in: await failedJobIds(tx, course.id, input) },
					},
					select: {
						attempts: true,
						lastError: true,
						submission: {
							select: {
								publicId: true,
								response: { select: { authorId: true } },
							},
						},
					},
					orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
				}),
				tx.apiKey.findMany({
					where: { kind: "BOT", createdById: course.instructor.username },
					select: { name: true, lastUsedAt: true },
					orderBy: { name: "asc" },
				}),
			]);
			const counts = {
				QUEUED: 0,
				CLAIMED: 0,
				DONE: 0,
				FAILED: 0,
				CANCELLED: 0,
			};
			for (const row of grouped) counts[row.state] = Number(row.n);
			return {
				counts,
				failures: failed.map((row) => ({
					submission: row.submission.publicId,
					student: row.submission.response.authorId,
					attempts: row.attempts,
					lastError: row.lastError,
				})),
				keys,
			};
		},
	});

	/**
	 * A student's sent submissions of one question, each with its job state and what the student may see of its report, and the attempts left.
	 *
	 * @throws {@link NotFound} No such answer or question.
	 * @throws {@link NotAllowed} The actor is not the author of the answer.
	 */
	const forStudent = op({
		transaction: false,
		args: [gradingJobStudentQuery],
		returns: gradingJobStudentView,
		run: async (
			tx: PrismaTx,
			input: GradingJobStudentQuery,
			opts: ServiceOptsWithoutTx,
		): Promise<GradingJobStudentView> => {
			const views = await studentViews(
				tx,
				{ response: input.response, questions: [input.question] },
				opts.actor,
			);
			return valueOrNotFound("question", views[input.question]);
		},
	});

	/**
	 * The same as `forStudent` for several questions of one answer, keyed by question slug; a slug that is not a question of the answer's exam is left out.
	 *
	 * @throws {@link NotFound} No such answer.
	 * @throws {@link NotAllowed} The actor is not the author of the answer.
	 */
	const forStudentQuestions = op({
		transaction: false,
		args: [gradingJobStudentBatchQuery],
		returns: gradingJobStudentBatchView,
		run: (
			tx: PrismaTx,
			input: GradingJobStudentBatchQuery,
			opts: ServiceOptsWithoutTx,
		): Promise<GradingJobStudentBatchView> =>
			studentViews(tx, input, opts.actor),
	});

	/**
	 * The sent submissions of one question for each of the listed answers, with job state, score, discount, the submission that counts and the raw runner report.
	 *
	 * @throws {@link NotFound} An answer or the question does not exist.
	 * @throws {@link NotAllowed} The actor does not teach the course of an answer.
	 * @throws {@link InvalidData} The answers belong to different courses.
	 */
	const forInstructor = op({
		transaction: false,
		args: [gradingJobInstructorQuery],
		returns: gradingJobInstructorView,
		run: async (
			tx: PrismaTx,
			input: GradingJobInstructorQuery,
			opts: ServiceOptsWithoutTx,
		): Promise<GradingJobInstructorView> => {
			if (input.responses.length === 0) return {};
			const responses = await tx.response.findMany({
				where: { publicId: { in: input.responses } },
				select: {
					id: true,
					publicId: true,
					exam: {
						select: {
							type: true,
							courseId: true,
							course: {
								select: {
									id: true,
									instructor: { select: { username: true } },
								},
							},
						},
					},
				},
			});
			const found = new Set(responses.map((row) => row.publicId));
			if (input.responses.some((id) => !found.has(id))) {
				throw new NotFound("response");
			}
			const courses = new Map(
				responses.map((row) => [row.exam.courseId, row.exam.course]),
			);
			for (const course of courses.values()) {
				ensurePerm(opts.actor, "grading-job.manage", course);
			}
			if (courses.size > 1) {
				throw new InvalidData({
					responses: [
						{ code: "invalid", message: m.errors_grading_job_one_course() },
					],
				});
			}

			const question = valueOrNotFound(
				"question",
				await tx.questionRef.findFirst({
					where: {
						courseId: responses[0]?.exam.courseId as number,
						slug: input.question,
					},
					select: { id: true, attempts: true, penalty: true },
				}),
			);
			const rows = await tx.submission.findMany({
				where: {
					responseId: { in: responses.map((row) => row.id) },
					questionId: question.id,
					kind: { in: ["SUBMIT", "FINAL"] },
				},
				select: {
					id: true,
					publicId: true,
					responseId: true,
					kind: true,
					status: true,
					createdAt: true,
					runnerReport: true,
					gradingJob: { select: { state: true, lastError: true } },
					feedbacks: {
						select: { score: true, feedback: true, updatedAt: true },
					},
				},
				orderBy: [{ createdAt: "asc" }, { id: "asc" }],
			});

			const attempts = question.attempts ?? DEFAULT_CODE_ATTEMPTS;
			const result: GradingJobInstructorView = {};
			for (const response of responses) {
				const practice = response.exam.type === "PRACTICE";
				const own = rows.filter((row) => row.responseId === response.id);
				const policy = resultPolicy(response.exam.type, {
					...(question.penalty === null
						? {}
						: { [input.question]: Number(question.penalty) }),
				});
				const [outcome] = examResult(
					unweighted([input.question]),
					own.map((row) => ({ ...row, question: input.question })),
					own.flatMap((row) =>
						row.feedbacks.map((pass) => ({
							...pass,
							submission: row.publicId,
						})),
					),
					// The queue works on the original grade, not the sanctioned one.
					[],
					policy,
				).questions;
				const weighed = new Map(
					(outcome?.codeAttempts ?? []).map((entry) => [
						entry.submission,
						entry,
					]),
				);
				result[response.publicId] = {
					attempts,
					penalty: practice
						? 0
						: (policy.codePenalty?.[input.question] ?? DEFAULT_CODE_PENALTY),
					submissions: own.map((row) => {
						const pass = newestPassesFirst(row.feedbacks)[0];
						const score = pass ? scoreValue(pass.score) : null;
						const weight = weighed.get(row.publicId);
						return {
							submission: row.publicId,
							kind: row.kind,
							createdAt: row.createdAt,
							jobState: row.gradingJob?.state ?? null,
							...(row.gradingJob?.lastError
								? { lastError: row.gradingJob.lastError }
								: {}),
							status: row.status,
							...(score === null ? {} : { score }),
							...(weight
								? { discounted: weight.discounted, counts: weight.counts }
								: {}),
							...(row.runnerReport === null
								? {}
								: { report: row.runnerReport }),
						};
					}),
				};
			}
			return result;
		},
	});

	/**
	 * Counts the submissions, the jobs by state and the leases in force, across every course.
	 *
	 * @throws {@link NotAllowed} The actor does not manage the system.
	 */
	const totals = op({
		transaction: false,
		returns: gradingJobTotals,
		run: async (tx: PrismaTx, opts: ServiceOptsWithoutTx) => {
			ensurePerm(opts.actor, "system.manage");
			const [submissions, grouped, leases] = await Promise.all([
				tx.submission.count(),
				tx.gradingJob.groupBy({ by: ["state"], _count: { _all: true } }),
				tx.gradingJob.count({
					where: { state: "CLAIMED", leaseUntil: { gt: new Date() } },
				}),
			]);
			const jobs = { QUEUED: 0, CLAIMED: 0, DONE: 0, FAILED: 0, CANCELLED: 0 };
			for (const row of grouped) jobs[row.state] = row._count._all;
			return { submissions, jobs, leases };
		},
	});

	return {
		claim,
		renew,
		fail,
		complete,
		requeueFailed,
		settleCancelled,
		summary,
		totals,
		forStudent,
		forStudentQuestions,
		forInstructor,
	};
});

/** The service, as built by {@link makeGradingJobService}. */
export type GradingJobService = ReturnType<typeof makeGradingJobService>;

// Private utilities -----------------------------------------------------------

/// The bot name of `actor`, which must be authenticated by a `BOT` key.
function botName(actor: Actor): string {
	const { bot } = actor as UserActor;
	ensurePerm(actor, "grading-job.work", { bot });
	return bot as string;
}

/// A 409: the job is not the bot's to touch.
function conflict(message: string): NotAllowed {
	return new NotAllowed("grading-job.work", { status: 409, message });
}

/// The job of a submission as the bot holds it, or the 409 that says it does not.
async function heldJob(
	tx: PrismaTx,
	submission: string,
	actor: Actor,
): Promise<{ job: DbJob; bot: string }> {
	const bot = botName(actor);
	const job = valueOrNotFound(
		"grading-job",
		await tx.gradingJob.findFirst({
			where: { submission: { publicId: submission } },
			include: jobInclude,
		}),
	);
	const course = job.submission.response.exam.course;
	if (course.instructorId !== (actor as UserActor).username) {
		throw new NotAllowed("grading-job.work");
	}
	if (
		job.state === "DONE" ||
		job.state === "FAILED" ||
		job.state === "CANCELLED"
	) {
		throw conflict(m.errors_grading_job_closed());
	}
	if (job.state !== "CLAIMED" || job.claimedBy !== bot) {
		throw conflict(m.errors_grading_job_not_held());
	}
	return { job, bot };
}

/// Writes `data` on a job the bot holds, refusing with a 409 when it stopped holding it meanwhile.
async function swap(
	tx: PrismaTx,
	job: DbJob,
	bot: string,
	data: Prisma.GradingJobUpdateManyMutationInput,
): Promise<void> {
	const { count } = await tx.gradingJob.updateMany({
		where: { id: job.id, state: "CLAIMED", claimedBy: bot },
		data,
	});
	if (count === 0) throw conflict(m.errors_grading_job_not_held());
}

/// Releases a held job: it returns to the queue, or is `FAILED` once it spent its attempts. Returns the new state.
async function giveUp(
	tx: PrismaTx,
	job: DbJob,
	bot: string,
	input: { error: string; retry: boolean },
): Promise<DbJob["state"]> {
	const attempts = job.attempts + (input.retry ? 1 : 0);
	const state = attempts >= MAX_JOB_ATTEMPTS ? "FAILED" : "QUEUED";
	await swap(tx, job, bot, {
		state,
		attempts,
		leaseUntil: null,
		...(input.retry ? { lastError: input.error } : {}),
		// A failed job keeps its holder for the record; a queued one has none.
		...(state === "QUEUED" ? { claimedBy: null } : {}),
	});
	return state;
}

/// What the author of an answer sees of their sends of each of `questions`, by slug; a slug that is not a question of the answer's exam is left out.
async function studentViews(
	tx: PrismaTx,
	input: GradingJobStudentBatchQuery,
	actor: Actor,
): Promise<GradingJobStudentBatchView> {
	const response = valueOrNotFound(
		"response",
		await tx.response.findUnique({
			where: { publicId: input.response },
			select: {
				id: true,
				authorId: true,
				preview: true,
				exam: { select: { id: true, ...examReleaseSelect(actor) } },
			},
		}),
	);
	const { exam } = response;
	ensurePerm(actor, "grading-job.read", {
		id: response.id,
		author: { username: response.authorId },
		course: exam.course,
	});

	// Without a grant the sends are listed, but no report leaves.
	const grant = await issueExamGrant(tx, { response: input.response }, actor);
	const questions = await tx.questionRef.findMany({
		where: {
			courseId: exam.courseId,
			slug: { in: input.questions },
			questionsForExams: { some: { examId: exam.id } },
		},
		select: { id: true, slug: true, latestId: true, attempts: true },
	});
	const rows = await tx.submission.findMany({
		where: {
			responseId: response.id,
			questionId: { in: questions.map((question) => question.id) },
			kind: { in: ["SUBMIT", "FINAL"] },
		},
		select: {
			questionId: true,
			publicId: true,
			kind: true,
			status: true,
			createdAt: true,
			runnerReport: true,
			gradingJob: { select: { state: true } },
		},
		orderBy: [{ createdAt: "asc" }, { id: "asc" }],
	});
	const released = grant?.view === "review";

	const views: GradingJobStudentBatchView = {};
	for (const question of questions) {
		const own = rows.filter((row) => row.questionId === question.id);
		const attempts = question.attempts ?? DEFAULT_CODE_ATTEMPTS;
		const visibility = {
			// A simulation shows its grades like a practice exam does.
			mode: response.preview ? "PRACTICE" : exam.type,
			attempts,
			released,
		};
		const reported = own.some(
			(row) => row.gradingJob?.state === "DONE" && row.runnerReport !== null,
		);
		// The document is only read to show a report, and most polls find none yet.
		const document =
			grant && reported
				? await grantedCodeDocument(tx, grant, actor, question.slug)
				: undefined;
		const sent: SentSubmission[] = own.map((row) => ({
			kind: row.kind,
			status: row.status,
			jobState: row.gradingJob?.state ?? null,
		}));
		views[question.slug] = {
			attempts,
			attemptsLeft:
				response.preview || exam.type === "PRACTICE"
					? null
					: Math.max(0, attempts - spentAttempts(sent)),
			submissions: own.map((row) => {
				const view =
					document &&
					row.gradingJob?.state === "DONE" &&
					row.runnerReport !== null
						? reportView(document, row.runnerReport, visibility)
						: undefined;
				return {
					submission: row.publicId,
					kind: row.kind,
					createdAt: row.createdAt,
					jobState: row.gradingJob?.state ?? null,
					status: row.status,
					...(view ? { report: view } : {}),
				};
			}),
		};
	}
	return views;
}

/// The private document of the version of the question that the exam pins, or the latest.
export async function privateDocument(
	tx: PrismaTx,
	examId: ExamId,
	question: { id: QuestionRefId; latestId: QuestionDataId | null },
): Promise<QuestionDocument> {
	const inExam = await tx.questionsForExam.findUnique({
		where: { examId_questionRefId: { examId, questionRefId: question.id } },
		select: { version: true },
	});
	const data = valueOrNotFound(
		"question-version",
		await unsafePinnedDocument(
			tx,
			{
				id: question.id,
				latestId: question.latestId,
				version: inExam?.version ?? null,
			},
			{ privatePayload: true },
		),
	);
	return parseJsonColumn("QuestionData.privatePayload", data.privatePayload);
}

/// The code question of the grant, read as the student sees it.
async function grantedCodeDocument(
	tx: PrismaTx,
	grant: ExamGrant,
	actor: Actor,
	slug: string,
): Promise<CodeQuestion> {
	const document = await grantedDocument(tx, grant, actor, slug);
	if (document.type !== "code") {
		throw new ImproperBehavior("a grading job points at a non-code question");
	}
	return document;
}

/// The code question a job grades.
async function codeDocument(
	tx: PrismaTx,
	job:
		| {
				examId: ExamId;
				question: { id: QuestionRefId; latestId: QuestionDataId | null };
		  }
		| DbJob,
): Promise<CodeQuestion> {
	const examId = "examId" in job ? job.examId : job.submission.response.exam.id;
	const question = "examId" in job ? job.question : job.submission.question;
	const document = await privateDocument(tx, examId, question);
	if (document.type !== "code") {
		throw new ImproperBehavior("a grading job points at a non-code question");
	}
	return document;
}

/// The job a worker receives for a claimed row.
async function toJob(tx: PrismaTx, row: DbJob, leaseUntil: Date): Promise<Job> {
	const { submission } = row;
	const { exam } = submission.response;
	const { course } = exam;
	return {
		submission: submission.publicId,
		kind: submission.kind as Job["kind"],
		worker: row.worker,
		question: await codeDocument(tx, row),
		exam: exam.slug,
		course: `${course.disciplineSlug}/${course.instructorId}_${course.editionSlug}`,
		student: submission.response.authorId,
		answer: typeof submission.payload === "string" ? submission.payload : "",
		leaseUntil: leaseUntil.toISOString(),
	};
}

/// The jobs of one question of one exam in a course, as `FROM … WHERE`.
///
/// Raw SQL that walks from the attempts of the exam down to their sends: the
/// relation filter of Prisma starts at `GradingJob` and reads the whole table.
/// Only a `SUBMIT` or a `FINAL` has a job, and naming the kinds keeps the walk
/// on the index, away from the autosaves of the question.
const QUEUE_JOBS_SQL = `FROM Exam e
	CROSS JOIN QuestionRef q
	CROSS JOIN ResponseRef r ON r.examId = e.id
	CROSS JOIN Submission s ON s.responseId = r.id AND s.questionId = q.id
		AND s.kind IN ('SUBMIT', 'FINAL')
	CROSS JOIN GradingJob j ON j.submissionId = s.id
	WHERE e.courseId = ? AND e.slug = ? AND q.courseId = ? AND q.slug = ?`;

/// The parameters of {@link QUEUE_JOBS_SQL}.
function queueParams(
	courseId: number,
	input: { exam: string; question: string },
): (number | string)[] {
	return [courseId, input.exam, courseId, input.question];
}

/// The ids of the failed jobs of one question of one exam in a course.
async function failedJobIds(
	tx: PrismaTx,
	courseId: number,
	input: { exam: string; question: string },
): Promise<number[]> {
	const rows = await tx.$queryRawUnsafe<{ id: number | bigint }[]>(
		`SELECT j.id AS id ${QUEUE_JOBS_SQL} AND j.state = 'FAILED'`,
		...queueParams(courseId, input),
	);
	return rows.map((row) => Number(row.id));
}

/// The course of a queue, which the actor must teach.
async function managedCourse(
	tx: PrismaTx,
	input: Pick<GradingJobQueue, "course">,
	actor: Actor,
) {
	const course = valueOrNotFound(
		"course",
		await tx.course.findUnique({
			where: courseRefWhere(input.course),
			select: { id: true, instructor: { select: { username: true } } },
		}),
	);
	ensurePerm(actor, "grading-job.manage", course);
	return course;
}

/// The Course URL `<discipline>/<instructor>_<edition>` split into its parts.
function parseUrl(url: string) {
	const [discipline = "", ...rest] = url.split("/");
	return parseCourseParams({ discipline, course: rest.join("/") });
}

/// A score as the exact decimal text a pass stores, without float noise or an exponent.
export function scoreText(value: number): string {
	if (Math.abs(value) < 5e-10) return "0";
	return value.toFixed(9).replace(/\.?0+$/, "");
}

/// What the student may see of a stored report, or nothing if it no longer fits the question.
function reportView(
	document: CodeQuestion,
	report: unknown,
	visibility: Parameters<typeof studentReportView>[2],
) {
	try {
		return studentReportView(document, report, visibility);
	} catch (error) {
		if (error instanceof InvalidData) return undefined;
		throw error;
	}
}
