import { Command } from "commander";
import type { ExamId, SubmissionId } from "@/core/schemas/base";
import type { CourseRef } from "@/core/schemas/course";
import { prisma } from "@/db/client";
import { courseRefMatch } from "@/db/utils";
import type { AutosaveLog } from "@/services/autosave-log";
import { parseCourseSegment } from "@/urls";

/// What the migration did to one exam.
export interface ExportExamReport {
	/// `<discipline>/<instructor>_<edition>` of the exam's course.
	course: string;
	exam: string;
	/// Autosaves copied to the log, or that would be on a dry run.
	copied: number;
	/// Autosaves deleted, or that would be on a dry run.
	deleted: number;
	/// Bytes of payload copied.
	bytes: number;
}

export interface ExportReport {
	exams: ExportExamReport[];
	total: { copied: number; deleted: number; bytes: number };
}

/// The most ids one `DELETE` takes, well under SQLite's limit of bound parameters.
const DELETE_BATCH = 5000;

/// Attempts whose autosave ids are listed per query.
const ATTEMPTS_PER_QUERY = 200;

/// Autosaves whose payload is read and written per round.
const PAYLOADS_PER_ROUND = 200;

/// One autosave of a student's attempt, without its payload.
interface Entry {
	id: SubmissionId;
	createdAt: number;
	attempt: { publicId: string; authorId: string };
	questionId: number;
}

const newerFirst = (a: Entry, b: Entry) =>
	b.createdAt - a.createdAt || b.id - a.id;

/** Copies the autosaves of the database to the log of their exam and deletes the ones it no longer needs. */
export async function exportAutosaves(
	options: { course?: CourseRef; dryRun?: boolean; vacuum?: boolean },
	deps?: { log?: AutosaveLog },
): Promise<ExportReport> {
	const ownLog = deps?.log === undefined;
	const log =
		deps?.log ?? (await import("@/services/autosave-log")).autosaveLog;
	try {
		return await run(options, log);
	} finally {
		if (ownLog) await log.close();
	}
}

async function run(
	options: { course?: CourseRef; dryRun?: boolean; vacuum?: boolean },
	log: AutosaveLog,
): Promise<ExportReport> {
	if (options.course !== undefined) {
		const found = await prisma.course.findFirst({
			where: courseRefMatch(options.course),
			select: { id: true },
		});
		if (!found) throw new Error("No such course.");
	}
	const exams = await prisma.exam.findMany({
		where: options.course ? { course: courseRefMatch(options.course) } : {},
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
		orderBy: { id: "asc" },
	});

	const report: ExportReport = {
		exams: [],
		total: { copied: 0, deleted: 0, bytes: 0 },
	};
	for (const exam of exams) {
		const done = await exportExam(exam.id, !options.dryRun, log);
		if (done.copied === 0 && done.deleted === 0) continue;
		const { disciplineSlug, instructorId, editionSlug } = exam.course;
		report.exams.push({
			course: `${disciplineSlug}/${instructorId}_${editionSlug}`,
			exam: exam.slug,
			...done,
		});
		report.total.copied += done.copied;
		report.total.deleted += done.deleted;
		report.total.bytes += done.bytes;
	}
	if (options.vacuum && !options.dryRun) {
		await prisma.$executeRawUnsafe("VACUUM");
	}
	return report;
}

/// Copies, makes durable and then deletes (or only counts, if `write` is false) the autosaves of one exam.
async function exportExam(
	examId: number,
	write: boolean,
	log: AutosaveLog,
): Promise<{ copied: number; deleted: number; bytes: number }> {
	const entries = await listAutosaves(examId);
	entries.sort((a, b) => a.createdAt - b.createdAt || a.id - b.id);
	const slugs = await questionSlugs(entries);

	let bytes = 0;
	for (let from = 0; from < entries.length; from += PAYLOADS_PER_ROUND) {
		const chunk = entries.slice(from, from + PAYLOADS_PER_ROUND);
		const rows = await prisma.submission.findMany({
			where: { id: { in: chunk.map((e) => e.id) } },
			select: { id: true, publicId: true, payload: true },
		});
		const byId = new Map(rows.map((r) => [r.id, r]));
		for (const entry of chunk) {
			const row = byId.get(entry.id);
			if (!row) continue;
			bytes += Buffer.byteLength(JSON.stringify(row.payload));
			if (!write) continue;
			log.append(examId as ExamId, {
				at: new Date(entry.createdAt).toISOString(),
				response: entry.attempt.publicId,
				author: entry.attempt.authorId,
				question: slugs.get(entry.questionId) ?? "",
				kind: "AUTOSAVE",
				submission: row.publicId,
				payload: row.payload,
			});
		}
		// Backpressure: wait for the disk before reading more payloads.
		if (write) await log.flush(examId as ExamId);
	}
	if (write) await log.sync(examId as ExamId);

	const doomed = await deletable(entries);
	let deleted = doomed.length;
	if (write) {
		deleted = 0;
		for (let from = 0; from < doomed.length; from += DELETE_BATCH) {
			deleted += await deleteBatch(doomed.slice(from, from + DELETE_BATCH));
		}
	}
	return { copied: entries.length, deleted, bytes };
}

/// Every autosave of a student in the real attempts of the exam, read per group of attempts through the index of `responseId`.
async function listAutosaves(examId: number): Promise<Entry[]> {
	const attempts = await prisma.response.findMany({
		where: { examId, preview: false },
		select: { id: true, publicId: true, authorId: true },
		orderBy: { id: "asc" },
	});
	const entries: Entry[] = [];
	for (let from = 0; from < attempts.length; from += ATTEMPTS_PER_QUERY) {
		const chunk = attempts.slice(from, from + ATTEMPTS_PER_QUERY);
		const byId = new Map(chunk.map((a) => [a.id, a]));
		const rows = await prisma.submission.findMany({
			where: {
				responseId: { in: chunk.map((a) => a.id) },
				kind: "AUTOSAVE",
				createdById: null,
			},
			select: { id: true, createdAt: true, questionId: true, responseId: true },
		});
		for (const row of rows) {
			const attempt = byId.get(row.responseId);
			if (!attempt) continue;
			entries.push({
				id: row.id,
				createdAt: row.createdAt.getTime(),
				attempt,
				questionId: row.questionId,
			});
		}
	}
	return entries;
}

async function questionSlugs(entries: Entry[]): Promise<Map<number, string>> {
	const ids = [...new Set(entries.map((e) => e.questionId))];
	const slugs = new Map<number, string>();
	for (let from = 0; from < ids.length; from += DELETE_BATCH) {
		const rows = await prisma.questionRef.findMany({
			where: { id: { in: ids.slice(from, from + DELETE_BATCH) } },
			select: { id: true, slug: true },
		});
		for (const row of rows) slugs.set(row.id, row.slug);
	}
	return slugs;
}

/// The ids of the autosaves that are not the newest of their attempt and question and carry no feedback or regrade request.
async function deletable(entries: Entry[]): Promise<SubmissionId[]> {
	const newest = new Map<string, Entry>();
	for (const entry of entries) {
		const key = `${entry.attempt.publicId}/${entry.questionId}`;
		const current = newest.get(key);
		if (!current || newerFirst(entry, current) < 0) newest.set(key, entry);
	}
	const older = entries
		.filter(
			(e) => newest.get(`${e.attempt.publicId}/${e.questionId}`)?.id !== e.id,
		)
		.map((e) => e.id);

	const graded = new Set<SubmissionId>();
	for (let from = 0; from < older.length; from += DELETE_BATCH) {
		const ids = older.slice(from, from + DELETE_BATCH);
		const [feedback, regrade] = await Promise.all([
			prisma.feedback.findMany({
				where: { submissionId: { in: ids } },
				select: { submissionId: true },
			}),
			prisma.regradeRequest.findMany({
				where: { submissionId: { in: ids } },
				select: { submissionId: true },
			}),
		]);
		for (const row of [...feedback, ...regrade]) graded.add(row.submissionId);
	}
	return older.filter((id) => !graded.has(id));
}

/// Deletes the rows by id in one transaction, skipping any that got a feedback, a regrade request or a grading job since they were chosen, as those would be deleted with them.
async function deleteBatch(ids: SubmissionId[]): Promise<number> {
	if (ids.length === 0) return 0;
	const marks = ids.map(() => "?").join(",");
	return prisma.$transaction((tx) =>
		tx.$executeRawUnsafe(
			`DELETE FROM "Submission" WHERE "id" IN (${marks}) AND "kind" = 'AUTOSAVE'
			AND NOT EXISTS (SELECT 1 FROM "Feedback" f WHERE f."submissionId" = "Submission"."id")
			AND NOT EXISTS (SELECT 1 FROM "RegradeRequest" r WHERE r."submissionId" = "Submission"."id")
			AND NOT EXISTS (SELECT 1 FROM "GradingJob" j WHERE j."submissionId" = "Submission"."id")`,
			...ids,
		),
	);
}

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

export const exportAutosavesCommand = new Command("export-autosaves")
	.description(
		"Copy the autosaves of student attempts to the log file of their exam and delete the ones nobody needs",
	)
	.option("--course <course>", "e.g. cs101/ada_2026-2; default: every course")
	.option("--dry-run", "count what would be copied and deleted, write nothing")
	.option("--vacuum", "run VACUUM at the end to return the space to the disk")
	.action(
		async (options: {
			course?: string;
			dryRun?: boolean;
			vacuum?: boolean;
		}) => {
			let course: CourseRef | undefined;
			if (options.course !== undefined) {
				const [discipline = "", rest = ""] = options.course.split("/");
				const segment = parseCourseSegment(rest);
				if (!discipline || !segment) {
					console.error(
						`"${options.course}" is not a course: expected <discipline>/<instructor>_<edition>.`,
					);
					process.exitCode = 1;
					return;
				}
				course = { discipline, ...segment };
			}
			try {
				const [copy, del] = options.dryRun
					? ["would copy", "would delete"]
					: ["copied", "deleted"];
				const report = await exportAutosaves({
					...(course !== undefined && { course }),
					...(options.dryRun !== undefined && { dryRun: options.dryRun }),
					...(options.vacuum !== undefined && { vacuum: options.vacuum }),
				});
				for (const e of report.exams) {
					console.log(
						`${e.course}/${e.exam}: ${copy} ${e.copied} (${mb(e.bytes)}), ${del} ${e.deleted}`,
					);
				}
				const t = report.total;
				console.log(
					`total: ${copy} ${t.copied} (${mb(t.bytes)}), ${del} ${t.deleted}`,
				);
			} catch (error) {
				console.error(error instanceof Error ? error.message : error);
				process.exitCode = 1;
			}
		},
	);
