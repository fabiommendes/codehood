import { Attachment } from "mdq";
import { z } from "zod";
import { m } from "@/i18n";
import {
	buffer,
	courseId,
	duration,
	examId,
	instant,
	questionRefId,
	rev,
	slug,
	username,
} from "./base";
import { blobHash } from "./blob";
import { courseRef } from "./course";
import { submissionKindRequested, submissionPayload } from "./submission";

export const examStatus = z.enum([
	"DRAFT",
	"ARCHIVED",
	"SCHEDULED",
	"ONGOING",
	"COMPLETED",
]);

export const examType = z.enum(["PRACTICE", "QUIZ", "EXAM"]);

export const textFormat = z.enum(["PLAINTEXT", "MARKDOWN", "HTML"]);

/// How long an exam runs. A zero length is refused: an untimed exam has none.
export const examDuration = duration.refine(
	(d) => (d.hours ?? 0) + (d.minutes ?? 0) > 0,
	{ message: m.forms_schema_duration_positive() },
);

/// A question in an exam, pinned to the version the exam was assembled with.
export const examQuestionSchema = z.object({
	id: questionRefId,
	slug: slug,
	version: z.string().min(1).nullable(),
	/// What the question counts for in the exam total, from the `weight` of the version the exam uses. Output only.
	weight: z.number().nonnegative(),
});

/// A question reference on the way in, by slug within the exam's own course.
export const examQuestionInput = z.object({
	slug: slug,
	version: z.string().min(1).nullish(),
});

export const examSchema = z.object({
	id: examId,
	slug: slug,

	type: examType,
	status: examStatus,

	title: z.string().min(1),
	description: z.string().nullable(),
	preamble: z.string().nullable(),
	format: textFormat,

	scheduledAt: z.date().nullable(),
	duration: duration.nullable(),
	extraTime: duration.nullable(),

	/// Whether students may run code in answer mode. Null means on.
	allowCodeRun: z.boolean().nullable(),

	/// Whether the exam blocks copying from its page, or pasting into its answers.
	blockCopy: z.boolean(),
	blockPaste: z.boolean(),

	/// Whether the browser records the edit history of open answers. Null follows
	/// the exam type. Server-side state: output only, never written through
	/// `examCreate` or `examUpdate`.
	answerHistory: z.boolean().nullable(),

	/// When the instructor released an `EXAM`'s grades. Read-only here.
	gradesReleasedAt: z.date().nullable(),

	/// When the versions of the questions were frozen. Output only.
	questionsFrozenAt: z.date().nullable(),

	author: z.string(),
	rev: rev.nullable(),

	tags: z.array(z.string().min(1)),
	questions: z.array(examQuestionSchema),

	createdAt: z.date(),
	updatedAt: z.date(),
});

/// An attachment as an exam read returns it: with its `origin` for whoever writes the exam, without it for a student.
export const examAttachmentView = z.object({
	name: z.string().min(1),
	format: z.string().min(1),
	text: z.string().optional(),
	origin: z.string().min(1).optional(),
	label: z.string().optional(),
});

/// Map from the name of a link attachment to the sha256 of its bytes.
export const examFiles = z.record(z.string().min(1), blobHash);

/// The exam as the service returns it: `attachments` is empty for a student
/// before the exam opens, and `files` is only there for whoever writes the exam.
export const examFullSchema = examSchema.extend({
	attachments: z.array(examAttachmentView).optional(),
	files: examFiles.optional(),
});

export const examCreate = examSchema
	.omit({
		id: true,
		author: true,
		extraTime: true,
		answerHistory: true,
		gradesReleasedAt: true,
		questionsFrozenAt: true,
		createdAt: true,
		updatedAt: true,
	})
	.extend({
		course: courseRef,

		type: examType.optional(),
		status: examStatus.optional(),
		format: textFormat.optional(),

		description: z.string().nullish(),
		preamble: z.string().nullish(),
		scheduledAt: instant.nullish(),
		duration: examDuration.nullish(),
		allowCodeRun: z.boolean().nullish(),
		blockCopy: z.boolean().optional(),
		blockPaste: z.boolean().optional(),
		rev: rev.nullish(),

		tags: z.array(z.string().min(1)).optional(),
		questions: z.array(examQuestionInput).optional(),
	});

/// Extra time is granted to an existing exam, so only an update carries it.
export const examUpdate = examCreate
	.omit({ slug: true, course: true })
	.extend({ extraTime: duration.nullish() })
	.partial();

/// What an exam write carries about its attachments. `blobs` (sha256 to bytes) is for the REST hook that reads multipart parts.
const examWriteFields = {
	attachments: z.array(Attachment).optional(),
	files: examFiles.optional(),
	blobs: z.record(blobHash, buffer).optional(),
};

/// The `examCreate` the service takes: the attachments and their bytes on top.
export const examWriteCreate = examCreate.extend(examWriteFields);

/// The `examUpdate` the service takes: the attachments and their bytes on top.
export const examWriteUpdate = examUpdate.extend(examWriteFields);

export const examPK = z.union([
	z.object({ id: examId }),
	z.object({ course: courseRef, slug: slug }),
]);

export const examFilterBase = z.object({
	exams: z.array(slug).optional(),
	statuses: z.array(examStatus).optional(),
	types: z.array(examType).optional(),
	tags: z.array(z.string().min(1)).optional(),
});

export const examFilter = examFilterBase.extend({ course: courseRef });

/// Exams of several courses at once, for views that span all of a user's courses.
export const examFilterByCourses = examFilterBase.extend({
	courseIds: z.array(courseId),
});

/// An exam paired with the id of the course it belongs to, which `examSchema` does not carry.
export const courseExamSchema = z.object({
	courseId: courseId,
	exam: examSchema,
});

/// The course and exam the exam actions address, as the page's URL segments.
export const examParams = z.object({
	discipline: z.string().min(1),
	course: z.string().min(1),
	exam: z.string().min(1),
});

/// The instructor's switch for the edit history of one exam, addressed by URL segments.
export const examSetAnswerHistory = examParams.extend({ enabled: z.boolean() });

/// One answer to one question of the actor's open attempt, addressed by URL segments.
export const examAnswer = examParams.extend({
	question: z.string().min(1),
	payload: submissionPayload,
	kind: submissionKindRequested.optional(),
});

/// Reopens one student's attempt at an exam, addressed by URL segments.
export const examReopenAttempt = examParams.extend({ username: username });
