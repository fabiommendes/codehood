import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { m } from "@/i18n";
import { EDITION_RE, RESERVED_USERNAMES, USERNAME_INPUT_RE } from "@/urls";

// Must run before any schema calls .openapi(...) — every schema module imports
// this one first, so this is the one place that needs to call it.
extendZodWithOpenApi(z);

// =============================================================================
//                              Branding
// =============================================================================

export const apiKeyId = z.number().int().brand("ApiKeyId");
export type ApiKeyId = z.infer<typeof apiKeyId>;

export const assignmentId = z.number().int().brand("AssignmentId");
export type AssignmentId = z.infer<typeof assignmentId>;

export const attachmentId = z.number().int().brand("AttachmentId");
export type AttachmentId = z.infer<typeof attachmentId>;

export const answerEditBatchId = z.number().int().brand("AnswerEditBatchId");
export type AnswerEditBatchId = z.infer<typeof answerEditBatchId>;

export const answerEditFieldId = z.number().int().brand("AnswerEditFieldId");
export type AnswerEditFieldId = z.infer<typeof answerEditFieldId>;

export const answerEditGapId = z.number().int().brand("AnswerEditGapId");
export type AnswerEditGapId = z.infer<typeof answerEditGapId>;

export const answerEditHistoryId = z
	.number()
	.int()
	.brand("AnswerEditHistoryId");
export type AnswerEditHistoryId = z.infer<typeof answerEditHistoryId>;

export const blobId = z.number().int().brand("BlobId");
export type BlobId = z.infer<typeof blobId>;

export const calendarEventId = z.number().int().brand("CalendarEventId");
export type CalendarEventId = z.infer<typeof calendarEventId>;

export const componentId = z.number().int().brand("ComponentId");
export type ComponentId = z.infer<typeof componentId>;

export const componentBuildId = z.number().int().brand("ComponentBuildId");
export type ComponentBuildId = z.infer<typeof componentBuildId>;

export const courseId = z.number().int().brand("CourseId");
export type CourseId = z.infer<typeof courseId>;

export const examId = z.number().int().brand("ExamId");
export type ExamId = z.infer<typeof examId>;

export const examExceptionId = z.number().int().brand("ExamExceptionId");
export type ExamExceptionId = z.infer<typeof examExceptionId>;

export const feedbackId = z.number().int().brand("FeedbackId");
export type FeedbackId = z.infer<typeof feedbackId>;

export const gradeColumnId = z.number().int().brand("GradeColumnId");
export type GradeColumnId = z.infer<typeof gradeColumnId>;

export const inviteId = z.number().int().brand("InviteId");
export type InviteId = z.infer<typeof inviteId>;

export const passphraseId = z.number().int().brand("PassphraseId");
export type PassphraseId = z.infer<typeof passphraseId>;

export const questionRefId = z.number().int().brand("QuestionRefId");
export type QuestionRefId = z.infer<typeof questionRefId>;

export const questionDataId = z.number().int().brand("QuestionDataId");
export type QuestionDataId = z.infer<typeof questionDataId>;

export const regradeRequestId = z.number().int().brand("RegradeRequestId");
export type RegradeRequestId = z.infer<typeof regradeRequestId>;

export const reportId = z.number().int().brand("ReportId");
export type ReportId = z.infer<typeof reportId>;

export const responseId = z.number().int().brand("ResponseId");
export type ResponseId = z.infer<typeof responseId>;

export const submissionId = z.number().int().brand("SubmissionId");
export type SubmissionId = z.infer<typeof submissionId>;

export const repositoryId = z.number().int().brand("RepositoryId");
export type RepositoryId = z.infer<typeof repositoryId>;

export const resourceId = z.number().int().brand("ResourceId");
export type ResourceId = z.infer<typeof resourceId>;

export const rollCallId = z.number().int().brand("RollCallId");
export type RollCallId = z.infer<typeof rollCallId>;

export const sessionId = z.number().int().brand("SessionId");
export type SessionId = z.infer<typeof sessionId>;

export const teamId = z.number().int().brand("TeamId");
export type TeamId = z.infer<typeof teamId>;

export const timeSlotId = z.number().int().brand("TimeSlotId");
export type TimeSlotId = z.infer<typeof timeSlotId>;

export const attemptEventBatchId = z
	.number()
	.int()
	.brand("AttemptEventBatchId");
export type AttemptEventBatchId = z.infer<typeof attemptEventBatchId>;

export const attendanceId = z.number().int().brand("AttendanceId");
export type AttendanceId = z.infer<typeof attendanceId>;

export const enrollmentId = z.number().int().brand("EnrollmentId");
export type EnrollmentId = z.infer<typeof enrollmentId>;

export const examAdjustmentId = z.number().int().brand("ExamAdjustmentId");
export type ExamAdjustmentId = z.infer<typeof examAdjustmentId>;

export const gradeValueId = z.number().int().brand("GradeValueId");
export type GradeValueId = z.infer<typeof gradeValueId>;

export const gradingJobId = z.number().int().brand("GradingJobId");
export type GradingJobId = z.infer<typeof gradingJobId>;

export const groupId = z.number().int().brand("GroupId");
export type GroupId = z.infer<typeof groupId>;

export const groupMembershipId = z.number().int().brand("GroupMembershipId");
export type GroupMembershipId = z.infer<typeof groupMembershipId>;

export const inviteRedemptionId = z.number().int().brand("InviteRedemptionId");
export type InviteRedemptionId = z.infer<typeof inviteRedemptionId>;

export const rubricId = z.number().int().brand("RubricId");
export type RubricId = z.infer<typeof rubricId>;

export const rubricItemId = z.number().int().brand("RubricItemId");
export type RubricItemId = z.infer<typeof rubricItemId>;

export const teamPushId = z.number().int().brand("TeamPushId");
export type TeamPushId = z.infer<typeof teamPushId>;

// We do not brand since it is not likely to be confused with other numeric IDs.
// due to both its type (not an int) and name (not id).
/// Accepts uppercase and yields lowercase, so `Ada` and `ada` are one account.
export const username = z
	.string()
	.trim()
	.regex(USERNAME_INPUT_RE, m.forms_schema_username_invalid())
	.toLowerCase()
	.openapi({ example: "ada" });
export type UserId = z.infer<typeof username>;

/// A username for a new account: {@link username} minus the reserved names.
export const newUsername = username.refine(
	(name) => !RESERVED_USERNAMES.has(name),
	m.forms_schema_username_reserved(),
);

// =============================================================================
//                          Generic Primitives
// =============================================================================

/// Flat, so a slug is always exactly one URL segment. The CLI normalizes
/// repository paths into this form; the server still refuses anything else.
export const slug = z
	.string()
	.max(200)
	.regex(/^[a-z0-9][a-z0-9._\-]*$/, m.forms_schema_slug_invalid())
	.openapi({ example: "intro-to-recursion" });
export type Slug = z.infer<typeof slug>;

/// An opaque random identifier, safe to place in a URL or hand to a client.
export const publicId = z
	.string()
	.max(64)
	.regex(/^[A-Za-z0-9_\-]+$/, m.forms_schema_public_id_invalid())
	.openapi({ example: "k3Vx9QpL2a" });
export type PublicId = z.infer<typeof publicId>;

// TODO: validate with proper validator
export const slugHash = z.string().min(1);
export type SlugHash = z.infer<typeof slugHash>;

/// Revision marker supplied by the writer, opaque to the server. The CLI uses it
/// to tell whether the stored copy of an entity matches its local one.
export const rev = z.string().min(1);

// TODO: validate with proper validator
export const mimeType = z.string().min(1);
export type MimeType = z.infer<typeof mimeType>;

/// The edition slug identifier
export const editionSlug = z
	.string()
	.regex(EDITION_RE, m.forms_schema_edition_slug_invalid())
	.openapi({ example: "2026-1" });
export type EditionSlug = z.infer<typeof editionSlug>;

/**
 * A calendar date as `YYYY-MM-DD`, with no time zone and no time of day.
 *
 * It is what `<input type="date">` submits and what a JSON body carries. A
 * blank field is rejected (Astro hands it to the schema as `null`), and so are
 * impossible days ("2026-02-30") and instants ("2026-08-01T13:00:00Z").
 */
export const isoDate = z.iso
	.date()
	.brand<"IsoDate">()
	.openapi({ type: "string", format: "date", example: "2026-08-03" });
export type { IsoDate } from "@/typing/iso-date";

/**
 * A point in time an input schema accepts as a `Date` or as the ISO 8601
 * string a JSON body carries ("2026-08-01T13:00:00Z").
 *
 * The string must declare its offset, since a local reading would depend on
 * the server's timezone. Unlike `z.coerce.date()`, `null`, numbers and other
 * date formats are rejected. Output schemas keep `z.date()`.
 */
export const instant = z
	.union([
		z.date(),
		z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
	])
	.openapi({ type: "string", format: "date-time" });

/**
 * The `updatedAt` of the row an edit form was loaded from, sent back as the
 * version the write expects (ADR 0013).
 *
 * Absent means an unconditional write. A hidden form field carries it as the
 * ISO text of {@link instant}; a JSON body may carry the same text.
 */
export const rowVersion = instant.optional();

/**
 * The version a form that both creates and edits sends: the {@link rowVersion}
 * of the row it loaded, or `"none"` when it loaded none, which parses to
 * `null` and makes the write only create (the `If-None-Match: *` of a form).
 *
 * Absent means an unconditional write, as in {@link rowVersion}.
 */
export const upsertVersion = z
	.union([z.literal("none").transform(() => null), instant])
	.optional();

export const buffer = z
	.custom<Buffer>((v) => Buffer.isBuffer(v), "Expected a Buffer")
	.openapi({ type: "string", format: "binary" });

/// A wall clock reading, hour and minute, both zero-indexed. Not an instant
/// and not a duration: see `src/utils/schedule-time.ts` for the conversions
/// to and from minutes-since-midnight.
export const clockTime = z.object({
	hour: z.number().int().min(0).max(23),
	minute: z.number().int().min(0).max(59),
});
export type ClockTime = z.infer<typeof clockTime>;

/// A length of time, not a point in one. Neither field is capped — a duration
/// of `{ minutes: 150 }` and one of `{ hours: 2, minutes: 30 }` are the same
/// length — and either may be left out, so `{ hours: 1 }` needs no `minutes: 0`.
export const duration = z.object({
	hours: z.number().int().min(0).optional(),
	minutes: z.number().int().min(0).optional(),
});
export type Duration = z.infer<typeof duration>;

/// Used to define natural keys for resources nested under courses
export const courseScope = z.object({
	discipline: z.string().min(1),
	instructor: username,
	edition: editionSlug,
});
export type CourseScope = z.infer<typeof courseScope>;
