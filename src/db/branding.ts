/**
 * This module is used to add branded ids for most generated Prisma files.
 *
 * A branded ID is a proof that some object was retrieved from the database.
 * It might not exist anymore, but it ensure some level of consistent.
 *
 * Different tables have different branded types, so we cannot mix them by
 * accident.
 */

/**
 * Declare mappings from Prisma models to their branded types
 */
export interface Brand {
	field: string;
	/// The type Prisma generates for the field: "number" or "string".
	from: string;
	/// A type exported by src/core/schemas/base.ts.
	to: string;
}

export const BRANDING: Record<string, Brand[]> = {
	AnswerEditBatch: [
		{ field: "id", from: "number", to: "AnswerEditBatchId" },
		{ field: "fieldId", from: "number", to: "AnswerEditFieldId" },
	],
	AnswerEditField: [
		{ field: "id", from: "number", to: "AnswerEditFieldId" },
		{ field: "historyId", from: "number", to: "AnswerEditHistoryId" },
		{ field: "questionId", from: "number", to: "QuestionRefId" },
	],
	AnswerEditGap: [
		{ field: "id", from: "number", to: "AnswerEditGapId" },
		{ field: "fieldId", from: "number", to: "AnswerEditFieldId" },
	],
	AnswerEditHistory: [
		{ field: "id", from: "number", to: "AnswerEditHistoryId" },
		{ field: "responseId", from: "number", to: "ResponseId" },
	],
	ApiKey: [
		{ field: "id", from: "number", to: "ApiKeyId" },
		{ field: "createdById", from: "string", to: "UserId" },
	],
	Assignment: [
		{ field: "id", from: "number", to: "AssignmentId" },
		{ field: "courseId", from: "number", to: "CourseId" },
		{ field: "templateId", from: "number", to: "RepositoryId" },
	],
	Attachment: [
		{ field: "id", from: "number", to: "AttachmentId" },
		{ field: "uploaderId", from: "string", to: "UserId" },
	],
	AttemptEventBatch: [
		{ field: "id", from: "number", to: "AttemptEventBatchId" },
		{ field: "historyId", from: "number", to: "AnswerEditHistoryId" },
	],
	Attendance: [
		{ field: "id", from: "number", to: "AttendanceId" },
		{ field: "rollCallId", from: "number", to: "RollCallId" },
		{ field: "username", from: "string", to: "UserId" },
	],
	CalendarEvent: [
		{ field: "id", from: "number", to: "CalendarEventId" },
		{ field: "courseId", from: "number", to: "CourseId" },
		{ field: "timeSlotId", from: "number", to: "TimeSlotId" },
	],
	CalendarEventRepository: [
		{ field: "courseId", from: "number", to: "CourseId" },
		{ field: "eventId", from: "number", to: "CalendarEventId" },
		{ field: "repositoryId", from: "number", to: "RepositoryId" },
	],
	CalendarFeed: [{ field: "username", from: "string", to: "UserId" }],
	Component: [
		{ field: "id", from: "number", to: "ComponentId" },
		{ field: "courseId", from: "number", to: "CourseId" },
		{ field: "servedBuildId", from: "number", to: "ComponentBuildId" },
	],
	ComponentBuild: [{ field: "id", from: "number", to: "ComponentBuildId" }],
	Course: [
		{ field: "id", from: "number", to: "CourseId" },
		{ field: "instructorId", from: "string", to: "UserId" },
		{ field: "startDate", from: "string", to: "IsoDate" },
		{ field: "endDate", from: "string", to: "IsoDate" },
	],
	Edition: [
		{ field: "startDate", from: "string", to: "IsoDate" },
		{ field: "endDate", from: "string", to: "IsoDate" },
	],
	Enrollment: [
		{ field: "id", from: "number", to: "EnrollmentId" },
		{ field: "username", from: "string", to: "UserId" },
		{ field: "courseId", from: "number", to: "CourseId" },
	],
	Exam: [
		{ field: "id", from: "number", to: "ExamId" },
		{ field: "courseId", from: "number", to: "CourseId" },
		{ field: "authorId", from: "string", to: "UserId" },
	],
	ExamAdjustment: [
		{ field: "id", from: "number", to: "ExamAdjustmentId" },
		{ field: "responseId", from: "number", to: "ResponseId" },
		{ field: "questionRefId", from: "number", to: "QuestionRefId" },
		{ field: "createdById", from: "string", to: "UserId" },
		{ field: "revokedById", from: "string", to: "UserId" },
	],
	ExamException: [
		{ field: "id", from: "number", to: "ExamExceptionId" },
		{ field: "examId", from: "number", to: "ExamId" },
		{ field: "username", from: "string", to: "UserId" },
	],
	ExamTags: [{ field: "examId", from: "number", to: "ExamId" }],
	Feedback: [
		{ field: "id", from: "number", to: "FeedbackId" },
		{ field: "submissionId", from: "number", to: "SubmissionId" },
		{ field: "graderId", from: "string", to: "UserId" },
		{ field: "rubricId", from: "number", to: "RubricId" },
	],
	FeedbackRubricItem: [
		{ field: "feedbackId", from: "number", to: "FeedbackId" },
		{ field: "itemId", from: "number", to: "RubricItemId" },
	],
	GitObject: [{ field: "repositoryId", from: "number", to: "RepositoryId" }],
	GradeColumn: [
		{ field: "id", from: "number", to: "GradeColumnId" },
		{ field: "courseId", from: "number", to: "CourseId" },
	],
	GradeValue: [
		{ field: "id", from: "number", to: "GradeValueId" },
		{ field: "columnId", from: "number", to: "GradeColumnId" },
		{ field: "username", from: "string", to: "UserId" },
	],
	GradingJob: [
		{ field: "id", from: "number", to: "GradingJobId" },
		{ field: "submissionId", from: "number", to: "SubmissionId" },
	],
	Group: [{ field: "id", from: "number", to: "GroupId" }],
	GroupMembership: [
		{ field: "id", from: "number", to: "GroupMembershipId" },
		{ field: "groupId", from: "number", to: "GroupId" },
		{ field: "username", from: "string", to: "UserId" },
	],
	Invite: [
		{ field: "id", from: "number", to: "InviteId" },
		{ field: "courseId", from: "number", to: "CourseId" },
		{ field: "createdById", from: "string", to: "UserId" },
	],
	InviteRedemption: [
		{ field: "id", from: "number", to: "InviteRedemptionId" },
		{ field: "inviteId", from: "number", to: "InviteId" },
		{ field: "username", from: "string", to: "UserId" },
	],
	Passphrase: [
		{ field: "id", from: "number", to: "PassphraseId" },
		{ field: "courseId", from: "number", to: "CourseId" },
	],
	QuestionData: [
		{ field: "id", from: "number", to: "QuestionDataId" },
		{ field: "refId", from: "number", to: "QuestionRefId" },
	],
	QuestionForCourse: [
		{ field: "courseId", from: "number", to: "CourseId" },
		{ field: "questionId", from: "number", to: "QuestionRefId" },
	],
	QuestionRef: [
		{ field: "id", from: "number", to: "QuestionRefId" },
		{ field: "courseId", from: "number", to: "CourseId" },
		{ field: "latestId", from: "number", to: "QuestionDataId" },
		{ field: "groupId", from: "number", to: "GroupId" },
	],
	QuestionTags: [{ field: "questionId", from: "number", to: "QuestionRefId" }],
	QuestionsForExam: [
		{ field: "examId", from: "number", to: "ExamId" },
		{ field: "questionRefId", from: "number", to: "QuestionRefId" },
	],
	RegradeRequest: [
		{ field: "id", from: "number", to: "RegradeRequestId" },
		{ field: "submissionId", from: "number", to: "SubmissionId" },
		{ field: "feedbackId", from: "number", to: "FeedbackId" },
		{ field: "resolvedById", from: "string", to: "UserId" },
	],
	Report: [
		{ field: "id", from: "number", to: "ReportId" },
		{ field: "courseId", from: "number", to: "CourseId" },
		{ field: "authorId", from: "string", to: "UserId" },
		{ field: "triagedById", from: "string", to: "UserId" },
	],
	Repository: [
		{ field: "id", from: "number", to: "RepositoryId" },
		{ field: "courseId", from: "number", to: "CourseId" },
	],
	Resource: [
		{ field: "id", from: "number", to: "ResourceId" },
		{ field: "courseId", from: "number", to: "CourseId" },
		{ field: "attachmentId", from: "number", to: "AttachmentId" },
		{ field: "eventId", from: "number", to: "CalendarEventId" },
	],
	Response: [
		{ field: "id", from: "number", to: "ResponseId" },
		{ field: "examId", from: "number", to: "ExamId" },
		{ field: "authorId", from: "string", to: "UserId" },
		{ field: "createdById", from: "string", to: "UserId" },
	],
	RollCall: [
		{ field: "id", from: "number", to: "RollCallId" },
		{ field: "eventId", from: "number", to: "CalendarEventId" },
	],
	Rubric: [
		{ field: "id", from: "number", to: "RubricId" },
		{ field: "examId", from: "number", to: "ExamId" },
		{ field: "questionRefId", from: "number", to: "QuestionRefId" },
	],
	RubricItem: [
		{ field: "id", from: "number", to: "RubricItemId" },
		{ field: "rubricId", from: "number", to: "RubricId" },
	],
	Session: [
		{ field: "id", from: "number", to: "SessionId" },
		{ field: "username", from: "string", to: "UserId" },
	],
	Submission: [
		{ field: "id", from: "number", to: "SubmissionId" },
		{ field: "responseId", from: "number", to: "ResponseId" },
		{ field: "questionId", from: "number", to: "QuestionRefId" },
		{ field: "createdById", from: "string", to: "UserId" },
	],
	Team: [
		{ field: "id", from: "number", to: "TeamId" },
		{ field: "assignmentId", from: "number", to: "AssignmentId" },
	],
	TeamMember: [
		{ field: "assignmentId", from: "number", to: "AssignmentId" },
		{ field: "teamId", from: "number", to: "TeamId" },
		{ field: "username", from: "string", to: "UserId" },
	],
	TeamPush: [
		{ field: "id", from: "number", to: "TeamPushId" },
		{ field: "teamId", from: "number", to: "TeamId" },
		{ field: "username", from: "string", to: "UserId" },
	],
	TimeSlot: [
		{ field: "id", from: "number", to: "TimeSlotId" },
		{ field: "courseId", from: "number", to: "CourseId" },
	],
	User: [{ field: "username", from: "string", to: "UserId" }],
};

/**
 * Ids and foreign keys that stay plain on purpose, each with the reason.
 * `scripts/check-branding.ts` fails on any id or foreign key that is in
 * neither this map nor {@link BRANDING}.
 */
const PUBLIC_ID =
	"Random string handed to clients (PublicId); never mixed with numeric ids.";
const SLUG = "Human-readable natural key (Slug); never mixed with numeric ids.";

export const UNBRANDED: Record<string, Record<string, string>> = {
	Attachment: {
		hash: "Content hash of the Blob: a natural key, never mixed with numeric ids.",
		attachedToId:
			"Polymorphic: the id of whichever table `attachedTo` names, so no single brand fits.",
	},
	AnswerEditBatch: {
		batchId: "Client-generated idempotency key, opaque string.",
		sessionId: "Client-generated editor session key, not a Session row.",
		pageId: "Client-generated page load key, opaque string.",
	},
	AnswerEditGap: {
		clientId: "Client-generated key, opaque string.",
		pageId: "Client-generated page load key, opaque string.",
	},
	ApiKey: { publicId: PUBLIC_ID },
	AttemptEventBatch: {
		batchId: "Client-generated idempotency key, opaque string.",
		pageId: "Client-generated page load key, opaque string.",
	},
	Blob: { hash: "Content hash: a natural key, never mixed with numeric ids." },
	Course: { disciplineSlug: SLUG, editionSlug: SLUG },
	Discipline: { slug: SLUG },
	Edition: { slug: SLUG },
	ExamAdjustment: { publicId: PUBLIC_ID },
	Feedback: { botId: "Name of the grading bot, not a row of any table." },
	Group: { publicId: PUBLIC_ID },
	Invite: { publicId: PUBLIC_ID },
	QuestionRef: { publicId: PUBLIC_ID },
	RegradeRequest: { publicId: PUBLIC_ID },
	Report: { publicId: PUBLIC_ID },
	Response: { publicId: PUBLIC_ID },
	Submission: { publicId: PUBLIC_ID },
	Team: { publicId: PUBLIC_ID },
	User: {
		schoolId: "External enrollment number, free text, not a row of any table.",
		githubId: "External GitHub login, not a row of any table.",
	},
};

/**
 * Brand source
 */
export function brandSource(args: { model: string; source: string }): string {
	let source = args.source;
	const model = args.model;
	const indexes = BRANDING[model];
	if (!indexes) return source;

	for (const item of indexes) {
		const { field, from: srcType, to: destType } = item;
		const regex = new RegExp(`(\\b${field}[?]?:\\s*)(${srcType})`, "g");
		source = source.replaceAll(
			regex,
			`$1import("@/core/schemas/base").${destType}`,
		);
	}

	return `// BRANDED TYPES\n\n${source}\n\n// BRANDED TYPES`;
}
