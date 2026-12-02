/**
 * What the instructor's home page counts in the courses they teach, read by
 * aggregation instead of loading every attempt with its answers and every
 * grading pass of the course.
 *
 * The home needs, per attempt of a visible graded exam, its timing, whether it
 * is the empty attempt and how many answers wait for a verdict. The rule that
 * decides `pending` is {@link examResult}'s, with its newest-submission tie,
 * its code sends, `WILL_NOT_GRADE`, the adjustments and the scores that are no
 * verdict: rewriting it in SQL would give a second rule to keep in step. So
 * the database picks the few rows the rule reads (no payload, no comment, no
 * question document) and the rule runs on them here.
 */

import type { SubmissionId } from "@/core/schemas/base";
import {
	type AdjustmentOp,
	examResult,
	type ResultAdjustment,
	type ResultFeedback,
	type ResultSubmission,
	unweighted,
} from "@/services/exam-result";
import { hiddenExamStatuses } from "@/services/exam-state";
import { yieldToEventLoop } from "@/utils/concurrency";
import type { PrismaTx } from "../client";
import { countQuestionsWithProblems } from "./question.service";

/// One attempt as the home counts it.
export interface AttemptStatistics {
	/// The attempt's `publicId`.
	attempt: string;
	/// The student's username.
	author: string;
	createdAt: Date;
	acceptingSubmissions: boolean;
	/// Whether the instructor created it and the student sent nothing to it, see {@link isEmptyAttempt}.
	empty: boolean;
	/// How many of its answers have no verdict, as {@link examResult} counts them.
	pending: number;
}

/// What the home counts in one course.
export interface CourseStatistics {
	/// Students actively enrolled.
	enrolled: number;
	/// Questions of the course whose document breaks a rule of the mdq spec.
	questionsWithProblems: number;
	/// The graded attempts of each visible, non-practice exam, by exam slug. An exam without attempts is left out.
	attempts: Map<string, AttemptStatistics[]>;
	/// The `OPEN` regrade requests of each exam, by exam slug: how many, and when the oldest was made.
	regrades: Map<string, { open: number; oldest: Date }>;
}

/// How many ids one query takes; Prisma splits a longer `in` list under SQLite's limit of bound parameters.
const ID_CHUNK = 5000;

/**
 * The submissions the result of the attempts in the JSON array bound to `?` depends on, without their payloads.
 *
 * For each question of an attempt: the newest submissions of each kind (the
 * newest of all is among them; all of them when several share the newest
 * time, and {@link examResult} breaks the tie by id) and every `SUBMIT` and
 * `FINAL`. Every step is answered by the index on
 * `(responseId, questionId, kind, createdAt, status)`, so no row is read: a
 * row carries its payload, and the rows of one attempt lie far apart.
 */
const RESULT_SUBMISSIONS_SQL = `
	WITH pairs AS (
		SELECT DISTINCT s.responseId AS r, s.questionId AS q, s.kind AS k
		FROM json_each(?) a
		CROSS JOIN Submission s ON s.responseId = a.value
	),
	newest AS (
		SELECT r, q, k, (
			SELECT max(t.createdAt) FROM Submission t
			WHERE t.responseId = r AND t.questionId = q AND t.kind = k
		) AS m FROM pairs
	)
	SELECT t.id, t.responseId, t.questionId, t.kind, t.status, t.createdAt
	FROM newest n
	CROSS JOIN Submission t
	WHERE t.responseId = n.r AND t.questionId = n.q AND t.kind = n.k AND t.createdAt = n.m
	UNION
	SELECT s.id, s.responseId, s.questionId, s.kind, s.status, s.createdAt
	FROM json_each(?) a
	CROSS JOIN Submission s ON s.responseId = a.value
	WHERE s.kind IN ('SUBMIT', 'FINAL')`;

/// A row of {@link RESULT_SUBMISSIONS_SQL}. The dates come back as the text SQLite stores.
interface ResultSubmissionRow {
	id: number | bigint;
	responseId: number | bigint;
	questionId: number | bigint;
	kind: "AUTOSAVE" | "SUBMIT" | "FINAL";
	status: NonNullable<ResultSubmission["status"]>;
	createdAt: string;
}

/**
 * Counts what the home shows for the course `courseId`.
 *
 * Reads the graded (`slotKey` 0), real (not `preview`) attempts of the
 * course's visible non-practice exams, the result rows of their
 * submissions, the grading passes on those (score and dates only), their
 * active adjustments, the open regrade requests and the latest version of each
 * question of the course, which the mdq rules need whole
 * ({@link countQuestionsWithProblems}).
 *
 * The caller checks that the actor teaches the course.
 */
export async function courseStatistics(
	tx: PrismaTx,
	courseId: number,
): Promise<CourseStatistics> {
	// One after the other, letting other requests in between: the driver is
	// synchronous, so running them together would not overlap them anyway.
	const enrolled = await tx.enrollment.count({
		where: { courseId, status: "ACTIVE" },
	});
	await yieldToEventLoop();
	const questionsWithProblems = await countQuestionsWithProblems(tx, courseId);
	await yieldToEventLoop();
	const attempts = await attemptStatistics(tx, courseId);
	await yieldToEventLoop();
	const regrades = await openRegrades(tx, courseId);
	return { enrolled, questionsWithProblems, attempts, regrades };
}

// Private utilities -----------------------------------------------------------

/// The attempts of the course's visible graded exams, each with its pending count, by exam slug.
async function attemptStatistics(
	tx: PrismaTx,
	courseId: number,
): Promise<Map<string, AttemptStatistics[]>> {
	const visible = {
		courseId,
		type: { not: "PRACTICE" as const },
		status: { notIn: [...hiddenExamStatuses] },
	};
	const [rows, examQuestions] = await Promise.all([
		tx.response.findMany({
			where: { exam: visible, slotKey: 0, preview: false },
			select: {
				id: true,
				publicId: true,
				authorId: true,
				createdById: true,
				createdAt: true,
				acceptingSubmissions: true,
				exam: { select: { slug: true } },
			},
			orderBy: { createdAt: "asc" },
		}),
		tx.questionsForExam.findMany({
			where: { exam: visible },
			select: {
				exam: { select: { slug: true } },
				questionRef: { select: { id: true, slug: true } },
			},
		}),
	]);
	const byExam = new Map<string, AttemptStatistics[]>();
	if (rows.length === 0) return byExam;

	// Which questions an exam has is all `pending` reads of it: not their order, not their weight.
	const slugsOf = new Map<string, string[]>();
	// A submission to a question the exam no longer has counts for nothing, so this map is all the slugs it needs.
	const slugById = new Map<number, string>();
	for (const { exam, questionRef } of examQuestions) {
		slugById.set(questionRef.id, questionRef.slug);
		const list = slugsOf.get(exam.slug);
		if (list) list.push(questionRef.slug);
		else slugsOf.set(exam.slug, [questionRef.slug]);
	}

	const ids = rows.map((row) => row.id);
	// Each step below holds the event loop for tens of milliseconds on a full course.
	await yieldToEventLoop();
	const [submissions, adjustments, answered] = await Promise.all([
		resultSubmissions(tx, ids, slugById),
		activeAdjustments(tx, ids),
		studentAnswered(
			tx,
			rows.filter((row) => row.createdById !== null).map((row) => row.id),
		),
	]);
	await yieldToEventLoop();
	const passes = await passesOn(
		tx,
		[...submissions.values()].flat().map((s) => Number(s.publicId)),
	);
	// Each attempt gets only the passes on its own submissions: `examResult` scans what it is given once per question.
	const passesOf = new Map<string, ResultFeedback[]>();
	for (const pass of passes) {
		const list = passesOf.get(pass.submission);
		if (list) list.push(pass);
		else passesOf.set(pass.submission, [pass]);
	}

	await yieldToEventLoop();
	for (const row of rows) {
		const slugs = slugsOf.get(row.exam.slug) ?? [];
		const own = submissions.get(row.id) ?? [];
		const result = examResult(
			unweighted(slugs),
			own,
			own.flatMap((submission) => passesOf.get(submission.publicId) ?? []),
			adjustments.get(row.id) ?? [],
		);
		const entry: AttemptStatistics = {
			attempt: row.publicId,
			author: row.authorId,
			createdAt: row.createdAt,
			acceptingSubmissions: row.acceptingSubmissions,
			empty: row.createdById !== null && !answered.has(row.id),
			pending: result.pending,
		};
		const list = byExam.get(row.exam.slug);
		if (list) list.push(entry);
		else byExam.set(row.exam.slug, [entry]);
	}
	return byExam;
}

/// The submissions the results of the attempts `ids` read, by attempt, without their payloads; each `publicId` holds the row id. Submissions to questions outside `slugById` are left out.
async function resultSubmissions(
	tx: PrismaTx,
	ids: number[],
	slugById: ReadonlyMap<number, string>,
): Promise<Map<number, ResultSubmission[]>> {
	const attempts = JSON.stringify(ids);
	const rows = await tx.$queryRawUnsafe<ResultSubmissionRow[]>(
		RESULT_SUBMISSIONS_SQL,
		attempts,
		attempts,
	);
	const byAttempt = new Map<number, ResultSubmission[]>();
	for (const row of rows) {
		const question = slugById.get(Number(row.questionId));
		if (question === undefined) continue;
		const id = Number(row.id) as SubmissionId;
		const submission: ResultSubmission = {
			id,
			publicId: String(id),
			question,
			kind: row.kind,
			status: row.status,
			createdAt: new Date(row.createdAt),
		};
		const attempt = Number(row.responseId);
		const list = byAttempt.get(attempt);
		if (list) list.push(submission);
		else byAttempt.set(attempt, [submission]);
	}
	return byAttempt;
}

/// The grading passes on the submissions `ids`, in the order {@link examResult} breaks ties by: creation, then id. Only the score and dates are read.
async function passesOn(
	tx: PrismaTx,
	ids: number[],
): Promise<ResultFeedback[]> {
	const rows: {
		id: number;
		submissionId: number;
		score: string;
		createdAt: Date;
		updatedAt: Date;
	}[] = [];
	for (let start = 0; start < ids.length; start += ID_CHUNK) {
		rows.push(
			...(await tx.feedback.findMany({
				where: { submissionId: { in: ids.slice(start, start + ID_CHUNK) } },
				select: {
					id: true,
					submissionId: true,
					score: true,
					createdAt: true,
					updatedAt: true,
				},
			})),
		);
	}
	rows.sort(
		(a, b) =>
			a.submissionId - b.submissionId ||
			a.createdAt.getTime() - b.createdAt.getTime() ||
			a.id - b.id,
	);
	return rows.map((row) => ({
		submission: String(row.submissionId),
		score: row.score,
		feedback: null,
		updatedAt: row.updatedAt,
	}));
}

/// The adjustments not revoked of the attempts `ids`, by attempt.
async function activeAdjustments(
	tx: PrismaTx,
	ids: number[],
): Promise<Map<number, ResultAdjustment[]>> {
	const byAttempt = new Map<number, ResultAdjustment[]>();
	for (let start = 0; start < ids.length; start += ID_CHUNK) {
		const rows = await tx.examAdjustment.findMany({
			where: {
				revokedAt: null,
				responseId: { in: ids.slice(start, start + ID_CHUNK) },
			},
			select: {
				responseId: true,
				op: true,
				value: true,
				questionRef: { select: { slug: true } },
			},
		});
		for (const row of rows) {
			const adjustment: ResultAdjustment = {
				question: row.questionRef?.slug ?? null,
				op: row.op as AdjustmentOp,
				value: row.value,
				reason: null,
			};
			const list = byAttempt.get(row.responseId);
			if (list) list.push(adjustment);
			else byAttempt.set(row.responseId, [adjustment]);
		}
	}
	return byAttempt;
}

/// Which of the attempts `ids` hold a submission the student made.
async function studentAnswered(
	tx: PrismaTx,
	ids: number[],
): Promise<Set<number>> {
	const answered = new Set<number>();
	for (let start = 0; start < ids.length; start += ID_CHUNK) {
		const rows = await tx.submission.groupBy({
			by: ["responseId"],
			where: {
				responseId: { in: ids.slice(start, start + ID_CHUNK) },
				createdById: null,
			},
		});
		for (const row of rows) answered.add(row.responseId);
	}
	return answered;
}

/// The `OPEN` regrade requests on real attempts of the course, counted by exam slug with the oldest date.
async function openRegrades(
	tx: PrismaTx,
	courseId: number,
): Promise<Map<string, { open: number; oldest: Date }>> {
	const rows = await tx.regradeRequest.findMany({
		where: {
			status: "OPEN",
			submission: { response: { preview: false, exam: { courseId } } },
		},
		select: {
			createdAt: true,
			submission: {
				select: { response: { select: { exam: { select: { slug: true } } } } },
			},
		},
	});
	const byExam = new Map<string, { open: number; oldest: Date }>();
	for (const { createdAt, submission } of rows) {
		const exam = submission.response.exam.slug;
		const seen = byExam.get(exam);
		if (!seen) byExam.set(exam, { open: 1, oldest: createdAt });
		else {
			seen.open++;
			if (createdAt < seen.oldest) seen.oldest = createdAt;
		}
	}
	return byExam;
}
