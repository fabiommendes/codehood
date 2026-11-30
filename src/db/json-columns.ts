/**
 * The shape each `Json` column of `prisma/schema.prisma` stores, as the code
 * that writes and reads it guarantees: one Zod schema per column, keyed by
 * `Model.field`. `manage check-json` validates every row against it, and a
 * test fails when a `Json` column of the schema has no entry here, or an
 * entry names a column that is not `Json`.
 *
 * Optional columns (`Json?`) accept `null`.
 */
import { Attachment, RunnerReport } from "mdq";
import { z } from "zod";
import { RuleViolation } from "@/core/error";
import {
	assignmentCheckpoint,
	assignmentRestrictions,
} from "@/core/schemas/assignment";
import { attemptEventTuple } from "@/core/schemas/attempt-event";
import { slug } from "@/core/schemas/base";
import { examFiles } from "@/core/schemas/exam";
import { blankGrade } from "@/core/schemas/feedback";
import { questionFiles } from "@/core/schemas/question";
import { submissionPayload } from "@/core/schemas/submission";
import { storedQuestionDocument } from "@/mdq";
import { publicQuestionSchema } from "@/mdq/public-schema";
import { editTuple } from "@/services/answer-edits/checkpoint";

export const JSON_COLUMNS = {
	/// Parsed with this schema by `assignment-access.ts` on every read.
	"Assignment.restrictions": assignmentRestrictions.nullable(),
	/// Parsed with this schema by `assignment-access.ts` on every read.
	"Assignment.checkpoints": z.array(assignmentCheckpoint).nullable(),
	/// `publicForm` of the document in `privatePayload`, what a student reads.
	"QuestionData.publicPayload": publicQuestionSchema,
	/// The whole mdq document; grading and the instructor pages read it as one.
	/// A version stored by 0.2 holds only the private half here, and fails.
	"QuestionData.privatePayload": storedQuestionDocument,
	/// Link attachment name to blob hash, as the question write takes it.
	"QuestionData.files": questionFiles.nullable(),
	/// The response of a student, whose shape depends on the question's type:
	/// the service checks it against the question when it is created, which a
	/// row alone cannot repeat. `submissionPayload` is the schema every write
	/// goes through, and it admits any JSON value, so this column has no
	/// guarantee stricter than valid JSON.
	"Submission.payload": submissionPayload,
	/// Stored only after `checkReport` accepted it, which parses it with mdq's
	/// `RunnerReport` before checking it against the question.
	"Submission.runnerReport": RunnerReport.nullable(),
	/// The instructor's grade of each pending blank, by blank id.
	"Feedback.blanks": z.record(slug, blankGrade).nullable(),
	/// The `attachments` list of the exam's mdq document, `origin` included.
	"Exam.attachments": z.array(Attachment).nullable(),
	/// Link attachment name to blob hash, as the exam write takes it.
	"Exam.files": examFiles.nullable(),
	/// The tuples of the request, stored as received once `decodeEdits`
	/// accepted them and they replayed to the snapshot; `editTuple` holds the
	/// same per-tuple checks.
	"AnswerEditBatch.edits": z.array(editTuple).min(1),
	/// The events of the request, as `attemptEventBatchInput` parsed them.
	"AttemptEventBatch.events": z.array(attemptEventTuple).min(1),
} as const satisfies Record<string, z.ZodType>;

/// A column of {@link JSON_COLUMNS}, as `Model.field`.
export type JsonColumn = keyof typeof JSON_COLUMNS;

/**
 * The first problem of `value` as a value of `column`, as
 * `path: message`, or `null` when it fits.
 */
export function jsonColumnIssue(
	column: JsonColumn,
	value: unknown,
): string | null {
	const parsed = JSON_COLUMNS[column].safeParse(value);
	if (parsed.success) return null;
	const [issue] = parsed.error.issues;
	if (!issue) return "invalid";
	return `${issue.path.join(".") || "$"}: ${issue.message}`;
}

/// What a row's `column` holds, once {@link parseJsonColumn} accepted it.
export type JsonColumnValue<C extends JsonColumn> = z.output<
	(typeof JSON_COLUMNS)[C]
>;

/// {@link JSON_COLUMNS} typed so that indexing it with a generic column keeps
/// that column's output type, which indexing the `as const` object loses.
const SCHEMA_OF: { [C in JsonColumn]: z.ZodType<JsonColumnValue<C>> } =
	JSON_COLUMNS;

/**
 * `value`, read from `column`, parsed with the column's schema.
 *
 * A row that does not fit is a bug or an unmigrated row (see
 * `manage check-json`), not a user error.
 *
 * @throws {RuleViolation} If `value` does not fit the column's schema.
 */
export function parseJsonColumn<C extends JsonColumn>(
	column: C,
	value: unknown,
): JsonColumnValue<C> {
	const parsed = SCHEMA_OF[column].safeParse(value);
	if (parsed.success) return parsed.data;
	const [issue] = parsed.error.issues;
	const where = issue
		? `${issue.path.join(".") || "$"}: ${issue.message}`
		: "invalid";
	throw new RuleViolation({
		message: `${column} holds a value its schema refuses (${where}); run \`manage check-json\``,
	});
}
