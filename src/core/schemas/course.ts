import { z } from "zod";
import { courseId, isoDate, rev, slug, username } from "./base";
import { disciplineInfo } from "./discipline";
import { editionInfo } from "./edition";
import { userInfo } from "./user";

export const courseSchema = z.object({
	id: courseId,
	description: z.string().nullable(),
	discipline: disciplineInfo,
	edition: editionInfo,
	instructor: userInfo,
	/// Count of `ACTIVE` enrollments. The roster itself is never in this
	/// schema — `enrollmentService.findMany` is the only way to list
	/// classmates, and it enforces `enrollment.read`.
	enrollmentCount: z.number().int(),
	rev: rev.nullable(),

	// Dates
	startDate: isoDate,
	endDate: isoDate,
	createdAt: z.date(),
	updatedAt: z.date(),

	// The date the current user joined the course.
	// SYSTEM joins at course creation.
	joinedAt: z.date(),
});

// Derived from `courseSchema` so a new column shows up here instead of
// drifting: the related entities are named by slug on the way in, and
// `description` is nullish so a create can clear it.
export const courseCreate = courseSchema
	.omit({
		id: true,
		enrollmentCount: true,
		createdAt: true,
		updatedAt: true,
		joinedAt: true,
	})
	.extend({
		discipline: z.string().min(1).describe("Discipline slug"),
		instructor: z.string().min(1).optional().describe("Instructor username"),
		edition: z.string().min(1).describe("Edition slug"),
		description: z.string().nullish(),
		rev: rev.nullish(),
		startDate: isoDate,
		endDate: isoDate,
	});

export const courseUpdate = courseSchema
	.pick({
		description: true,
		startDate: true,
		endDate: true,
	})
	.extend({ startDate: isoDate, endDate: isoDate, rev: rev.nullish() })
	.partial();

/**
 * Simplified representation of a course to be embedded in other entities,
 * e.g. `Question.course`.
 */
export const courseInfo = z.object({
	id: courseId,
	discipline: disciplineInfo,
	edition: editionInfo,
	instructor: userInfo,
});

// Identifies a course the way its URL does — see `src/utils/course-url.ts`.
export const courseNaturalKey = z.object({
	discipline: z.string(),
	instructor: z.string(),
	edition: z.string(),
});

// `id` is a plain number, not the branded `courseId`: callers source it from
// places that never carry the brand (coerced action input, another entity's
// foreign key), the same reasoning as `apiKeyService.revoke`'s `id`.
export const coursePK = z.union([z.object({ id: courseId }), courseNaturalKey]);

/**
 * Refers to a course either by its numeric id or by its natural key.
 *
 * The one shape every course-scoped service input uses under `course`, in
 * create, upsert, filter and composite-key schemas alike.
 */
export const courseRef = z.union([courseId, courseNaturalKey]);
export type CourseRef = z.infer<typeof courseRef>;

export const courseFilter = z
	.object({
		instructor: username,
		discipline: slug,
		edition: slug,
		/// Courses this user teaches or holds an `ACTIVE` enrollment in. Narrows
		/// what the actor may see, never widens it.
		member: username,
	})
	.partial();

/// The URL segments that identify a course in a form or action: the discipline slug and `<instructor>_<edition>`.
export const courseParams = z.object({
	discipline: z.string().min(1),
	course: z.string().min(1),
});

/// The input of the `course.instructorStatistics` action: the courses by their URL segments, or, left out, every course the caller teaches.
export const instructorStatisticsInput = z.object({
	courses: z.array(courseParams).optional(),
});

/// Whose courses `course.instructorStatistics` counts: the ones named, or, left out, every course the actor teaches.
export const instructorStatisticsFilter = z.object({
	courses: z.array(courseRef).optional(),
});

/// One graded attempt as the instructor's home counts it.
export const attemptStatisticsSchema = z.object({
	/// The attempt's `publicId`.
	attempt: z.string(),
	/// The student's username.
	author: z.string(),
	createdAt: z.date(),
	acceptingSubmissions: z.boolean(),
	/// The instructor created it and the student sent nothing to it.
	empty: z.boolean(),
	/// Answers without a verdict, as the exam result counts them.
	pending: z.number().int().nonnegative(),
});

/// What the instructor's home counts in one course they teach.
export const courseStatisticsSchema = z.object({
	course: courseNaturalKey,
	/// Students actively enrolled.
	enrolled: z.number().int().nonnegative(),
	/// Questions whose latest document breaks a rule of the mdq spec.
	questionsWithProblems: z.number().int().nonnegative(),
	/// The graded attempts of each visible, non-practice exam that has any.
	exams: z.array(
		z.object({ exam: slug, attempts: z.array(attemptStatisticsSchema) }),
	),
	/// The exams with `OPEN` regrade requests: how many, and when the oldest was made.
	regrades: z.array(
		z.object({
			exam: slug,
			open: z.number().int().positive(),
			oldest: z.date(),
		}),
	),
});
