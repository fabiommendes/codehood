import type { z } from "zod";
import { type Actor, SYSTEM, type UserActor } from "@/auth/actor";
import { hasPerm } from "@/auth/permissions";
import {
	type ActionCode,
	ImproperBehavior,
	InvalidData,
	NotAllowed,
	raise,
} from "@/core/error";
import type { CourseId } from "@/core/schemas/base";
import {
	courseCreate,
	courseFilter,
	type courseNaturalKey,
	coursePK,
	courseSchema,
	courseStatisticsSchema,
	courseUpdate,
	instructorStatisticsFilter,
} from "@/core/schemas/course";
import {
	type Page,
	type PageParams,
	pageOf,
	pageParams,
} from "@/core/schemas/page";
import type { ServiceOptsWithoutTx } from "@/db/base-service";
import {
	checkExpectedUpdatedAt,
	guardedDelete,
	guardedUpdate,
} from "@/db/conditional-write";
import { defineService, op } from "@/db/define-service";
import { m } from "@/i18n";
import type { FillUndefineds } from "@/typing";
import { cutPage, decodeCursor, encodeCursor, seekOf } from "@/utils/cursor";
import type { Prisma, PrismaClient, PrismaTx } from "../client";
import { recomputeEventTimes } from "../event-times";
import { courseRefWhere, invalidIfExists, valueOrNotFound } from "../utils";
import { isEditionOpen } from "./edition.service";
import { courseStatistics } from "./instructor-statistics";

export type { CourseId } from "@/core/schemas/base";

//
// Type definitions
//
export type Course = z.infer<typeof courseSchema>;
export type CourseCreate = z.infer<typeof courseCreate>;
export type CourseFilter = z.infer<typeof courseFilter>;
export type CoursePK = z.infer<typeof coursePK>;
export type CourseUpdate = z.infer<typeof courseUpdate>;
export type CourseNaturalKey = z.infer<typeof courseNaturalKey>;
export type InstructorStatisticsFilter = z.infer<
	typeof instructorStatisticsFilter
>;
export type CourseStatistics = z.infer<typeof courseStatisticsSchema>;

type DbCourse = Prisma.CourseGetPayload<{ include: typeof courseInclude }>;

/**
 * What every returned course carries: its discipline and instructor (every
 * view that shows a course shows both), and its `ACTIVE` enrollments — needed
 * by the `course.read` permission to decide visibility without a second
 * query, and by `fromDb` for the headcount shown on course cards. The roster
 * itself never leaves this module: `fromDb` collapses it to
 * `enrollmentCount` before it reaches the public {@link Course} shape.
 */
const courseInclude = {
	discipline: true,
	edition: {
		select: { slug: true, name: true },
	},
	instructor: {
		select: { username: true, name: true },
	},
	enrollments: {
		where: { status: "ACTIVE" as const },
		select: {
			username: true,
			createdAt: true,
			user: { select: { name: true } },
		},
	},
} satisfies Prisma.CourseInclude;

const SYSTEM_TO_INSTRUCTOR_ERROR =
	"If actor is SYSTEM, you must provide an instructor";

/// The CRUD shape of the course service.
type CourseT = {
	entity: Course;
	pkFilter: CoursePK;
	create: CourseCreate;
	filter: CourseFilter;
	update: CourseUpdate;
};

/// The courses that match `filter` among those `actor` may read.
function listWhere(
	filter: CourseFilter,
	actor: Actor,
): Prisma.CourseWhereInput {
	return {
		AND: [
			filter.instructor ? { instructorId: filter.instructor } : {},
			filter.discipline ? { disciplineSlug: filter.discipline } : {},
			filter.edition ? { editionSlug: filter.edition } : {},
			filter.member
				? {
						OR: [
							{ instructorId: filter.member },
							{
								enrollments: {
									some: { username: filter.member, status: "ACTIVE" },
								},
							},
						],
					}
				: {},
			courseWhere(actor),
		],
	};
}

const buildCourseService = defineService<CourseT>()(() => {
	/**
	 * Creates a course.
	 *
	 * Rejects an unknown edition, rejects an instructor creating one outside
	 * that edition's active window, and rejects an instructor naming
	 * somebody else as the course's instructor — an admin (or `SYSTEM`, e.g.
	 * `manage create-course`) may do both of the latter on any instructor's
	 * behalf.
	 */
	const create = op({
		args: [courseCreate],
		returns: courseSchema,
		run: async (
			tx: PrismaTx,
			input: CourseCreate,
			opts: ServiceOptsWithoutTx,
		): Promise<Course> => {
			await assertCanCreateCourse(tx, input, opts, { enforceWindow: true });

			const row = await invalidIfExists(tx.course.create, {
				data: {
					disciplineSlug: input.discipline,
					instructorId:
						input.instructor ??
						(opts.actor as UserActor).username ??
						raise(new ImproperBehavior(SYSTEM_TO_INSTRUCTOR_ERROR)),
					editionSlug: input.edition,
					...(input.description !== undefined && {
						description: input.description,
					}),
					...(input.rev !== undefined && { rev: input.rev }),
					startDate: input.startDate,
					endDate: input.endDate,
				},
				include: courseInclude,
			});
			return fromDb(row, opts.actor);
		},
	});

	/**
	 * Finds a single course by id or by its URL reference.
	 *
	 * Throws `FORBIDDEN` if the course exists but `actor` may not see it (see
	 * the `course.read` permission); returns `null` if it does not exist.
	 */
	const findOne = op({
		transaction: false,
		args: [coursePK],
		returns: courseSchema.nullable(),
		run: async (
			tx: PrismaTx,
			filter: CoursePK,
			opts: ServiceOptsWithoutTx,
		): Promise<Course | null> => {
			const row = await loadRow(tx, filter, opts);
			return row && fromDb(row, opts.actor);
		},
	});

	/**
	 * Finds many courses, narrowed to what `actor` may see (see
	 * {@link courseWhere}).
	 *
	 * For `SYSTEM`/`ADMIN`, every course; for anyone else, the courses they
	 * teach plus the courses they are enrolled in. `/courses` calls this
	 * with no extra filter and gets back exactly that actor's course list.
	 */
	const findMany = op({
		transaction: false,
		args: [courseFilter],
		returns: courseSchema.array(),
		run: async (
			tx: PrismaTx,
			filter: CourseFilter,
			opts: ServiceOptsWithoutTx,
		): Promise<Course[]> => {
			const rows = await tx.course.findMany({
				where: listWhere(filter, opts.actor),
				include: courseInclude,
				orderBy: { createdAt: "desc" },
			});
			for (const row of rows) {
				if (!hasPerm(opts.actor, "course.read", row)) {
					throw new NotAllowed("course.read");
				}
			}
			return rows.map((row) => fromDb(row, opts.actor));
		},
	});

	/**
	 * Lists one page of the courses `actor` may read, oldest first.
	 *
	 * @throws {@link InvalidData} When `filter.after` or `filter.before` is not a cursor of this list.
	 */
	const findPage = op({
		transaction: false,
		args: [courseFilter.extend(pageParams.shape)],
		returns: pageOf(courseSchema),
		run: async (
			tx: PrismaTx,
			filter: CourseFilter & PageParams,
			opts: ServiceOptsWithoutTx,
		): Promise<Page<Course>> => {
			const seek = seekOf(filter);
			const id =
				seek.cursor === undefined
					? undefined
					: (decodeCursor(
							seek.cursor,
							seek.back ? "before" : "after",
						) as CourseId);
			const rows = await tx.course.findMany({
				where: {
					AND: [
						listWhere(filter, opts.actor),
						id === undefined ? {} : { id: seek.back ? { lt: id } : { gt: id } },
					],
				},
				include: courseInclude,
				orderBy: { id: seek.back ? "desc" : "asc" },
				take: seek.limit + 1,
			});
			for (const row of rows) {
				if (!hasPerm(opts.actor, "course.read", row)) {
					throw new NotAllowed("course.read");
				}
			}
			const { page, next, prev } = cutPage(rows, seek, (row) =>
				encodeCursor(row.id),
			);
			return {
				items: page.map((row) => fromDb(row, opts.actor)),
				next,
				prev,
			};
		},
	});

	/** Counts the courses `actor` may read that match `filter`. */
	const count = op({
		transaction: false,
		args: [courseFilter],
		run: async (
			tx: PrismaTx,
			filter: CourseFilter,
			opts: ServiceOptsWithoutTx,
		): Promise<number> =>
			tx.course.count({ where: listWhere(filter, opts.actor) }),
	});

	/** Counts the courses `actor` may read under each discipline or edition, by slug. */
	const countBy = op({
		transaction: false,
		run: async (
			tx: PrismaTx,
			key: "discipline" | "edition",
			opts: ServiceOptsWithoutTx,
		): Promise<Map<string, number>> => {
			const column = key === "discipline" ? "disciplineSlug" : "editionSlug";
			const groups = await tx.course.groupBy({
				by: [column],
				where: courseWhere(opts.actor),
				_count: { _all: true },
			});
			return new Map(groups.map((group) => [group[column], group._count._all]));
		},
	});

	/**
	 * Updates a course's editable fields.
	 *
	 * A new `startDate` also recomputes the times of the course's events, each of
	 * which gets a new `updatedAt`.
	 */
	const update = op({
		args: [coursePK, courseUpdate],
		returns: courseSchema,
		run: async (
			tx: PrismaTx,
			filter: CoursePK,
			fields: CourseUpdate,
			opts: ServiceOptsWithoutTx,
		): Promise<Course> => {
			const found = await loadRow(tx, filter, opts);
			if (!found) checkExpectedUpdatedAt(null, opts.expectedUpdatedAt);
			const target = valueOrNotFound("course", found);
			if (!hasPerm(opts.actor, "course.update", target))
				throw new NotAllowed("course.update");

			const row = await guardedUpdate(
				tx,
				"course",
				{ id: target.id },
				fields,
				opts,
				{ include: courseInclude },
			);
			// Event times are derived from the course's start.
			if (fields.startDate) {
				await recomputeEventTimes(tx, { courseId: target.id });
			}
			return fromDb(row, opts.actor);
		},
	});

	/**
	 * Upserts a course keyed on `{discipline, instructor, edition}`.
	 *
	 * PUT semantics: {@link assertCanCreateCourse}'s permission (unknown
	 * edition, unknown instructor, or an instructor naming someone else) is
	 * enforced on the update branch too — but not the edition-window rule,
	 * which is state-dependent rather than permission-dependent and stays
	 * `create`-branch-only, or last term's material would become permanently
	 * un-syncable.
	 */
	const upsert = op({
		args: [courseCreate],
		returns: courseSchema,
		run: async (
			tx: PrismaTx,
			input: CourseCreate,
			opts: ServiceOptsWithoutTx,
		): Promise<Course> => {
			const pk: CoursePK = {
				discipline: input.discipline,
				instructor:
					input.instructor ??
					(opts.actor as UserActor).username ??
					raise(new ImproperBehavior(SYSTEM_TO_INSTRUCTOR_ERROR)),
				edition: input.edition,
			};

			let existing: Course | null;
			try {
				existing = await findOne(tx, pk, opts);
			} catch (error) {
				throw error instanceof NotAllowed ? error.as("course.create") : error;
			}
			if (!existing) {
				checkExpectedUpdatedAt(null, opts.expectedUpdatedAt);
				return create(tx, input, opts);
			}

			await assertCanCreateCourse(tx, input, opts, {
				action: "course.create",
			});
			return update(tx, pk, input, opts);
		},
	});

	/**
	 * Deletes a course.
	 *
	 * @throws {@link NotAllowed} (409) When the course still has exams, passphrases or question links.
	 */
	const remove = op({
		args: [coursePK],
		run: async (
			tx: PrismaTx,
			filter: CoursePK,
			opts: ServiceOptsWithoutTx,
		): Promise<void> => {
			const found = await loadRow(tx, filter, opts);
			if (!found) checkExpectedUpdatedAt(null, opts.expectedUpdatedAt);
			const target = valueOrNotFound("course", found);
			if (!hasPerm(opts.actor, "course.delete", target))
				throw new NotAllowed("course.delete");

			// These relations have no `onDelete: Cascade`: the database would refuse with a 500.
			const where = { courseId: target.id };
			const [exams, passphrases, questionLinks] = await Promise.all([
				tx.exam.count({ where }),
				tx.passphrase.count({ where }),
				tx.questionForCourse.count({ where }),
			]);
			if (exams + passphrases + questionLinks > 0) {
				throw new NotAllowed("course.delete", {
					status: 409,
					message: `The course still has ${exams} exam(s), ${passphrases} passphrase(s) and ${questionLinks} question link(s). Remove them first.`,
				});
			}

			await guardedDelete(tx, "course", { id: target.id }, opts);
		},
	});

	/**
	 * What the instructor's home counts in each course: per attempt of a
	 * visible graded exam its timing, whether it is empty and its pending
	 * answers; the questions with problems; the open regrade requests by exam.
	 *
	 * Counts `filter.courses`, in that order, or every course `actor` teaches,
	 * newest first. Never reads an answer's payload, a grading pass's text or
	 * notes, nor any document but the latest version of each question (see
	 * `src/db/services/instructor-statistics.ts`). Action-only: no REST route.
	 *
	 * @throws {@link NotFound} When a course of `filter.courses` does not exist.
	 * @throws {@link NotAllowed} When `actor` does not teach one of them
	 * (`course.update-contents`): an admin who does not teach it included.
	 */
	const instructorStatistics = op({
		transaction: false,
		args: [instructorStatisticsFilter],
		returns: courseStatisticsSchema.array(),
		run: async (
			tx: PrismaTx,
			filter: InstructorStatisticsFilter,
			opts: ServiceOptsWithoutTx,
		): Promise<CourseStatistics[]> => {
			const select = {
				id: true,
				disciplineSlug: true,
				editionSlug: true,
				instructor: { select: { username: true } },
			} satisfies Prisma.CourseSelect;
			const actor = opts.actor;
			const rows =
				filter.courses !== undefined
					? await Promise.all(
							filter.courses.map(async (ref) =>
								valueOrNotFound(
									"course",
									await tx.course.findUnique({
										where: courseRefWhere(ref),
										select,
									}),
								),
							),
						)
					: actor === SYSTEM
						? []
						: await tx.course.findMany({
								where: { instructorId: actor.username },
								select,
								orderBy: { createdAt: "desc" },
							});
			for (const row of rows) {
				if (!hasPerm(actor, "course.update-contents", row)) {
					throw new NotAllowed("course.update-contents");
				}
			}
			return Promise.all(
				rows.map(async (row) => {
					const counted = await courseStatistics(tx, row.id);
					return {
						course: {
							discipline: row.disciplineSlug,
							instructor: row.instructor.username,
							edition: row.editionSlug,
						},
						enrolled: counted.enrolled,
						questionsWithProblems: counted.questionsWithProblems,
						exams: [...counted.attempts].map(([exam, attempts]) => ({
							exam,
							attempts,
						})),
						regrades: [...counted.regrades].map(([exam, queue]) => ({
							exam,
							...queue,
						})),
					};
				}),
			);
		},
	});

	return {
		create,
		findOne,
		findMany,
		findPage,
		count,
		countBy,
		update,
		upsert,
		delete: remove,
		instructorStatistics,
	};
});

/** The course service of `client` (the shared client by default). */
export const makeCourseService = (client?: PrismaClient) => ({
	...buildCourseService(client),

	/** The `discipline/instructor_edition` text identifying a course. */
	naturalKey(courseRef: CourseNaturalKey): string {
		return `${courseRef.discipline}/${courseRef.instructor}_${courseRef.edition}`;
	},
});

/** The course service, as built by {@link makeCourseService}. */
export type CourseService = ReturnType<typeof makeCourseService>;

/**
 * Loads the raw db row for `filter`, enforcing `course.read`.
 *
 * Shared by `findOne`, `update`, and `delete` — the latter two need the
 * row itself (not the public {@link Course}, which no longer carries
 * `enrollments`) to check `course.update`/`course.delete` against
 * `CourseWithEnrollment`.
 */
async function loadRow(
	tx: PrismaTx,
	filter: CoursePK,
	opts: ServiceOptsWithoutTx,
): Promise<DbCourse | null> {
	let row: DbCourse | null = null;
	const by = filter as FillUndefineds<CoursePK>; // zod doesn't narrow to a single field, so we do it here

	if (by.id !== undefined) {
		row = await tx.course.findUnique({
			where: { id: by.id },
			include: courseInclude,
		});
	} else if (by.discipline && by.instructor && by.edition) {
		row = await tx.course.findUnique({
			where: {
				disciplineSlug_instructorId_editionSlug: {
					disciplineSlug: by.discipline,
					instructorId: by.instructor,
					editionSlug: by.edition,
				},
			},
			include: courseInclude,
		});
	}

	if (!row) return null;

	const viewAllowed = hasPerm(opts.actor, "course.read", row);
	if (!viewAllowed) throw new NotAllowed("course.read");

	return row;
}

//
// Auxiliary functions
//

/** Prisma `where` fragment implementing the same rule as the `course.read` permission. */
export function courseWhere(actor: Actor): Prisma.CourseWhereInput {
	if (actor === SYSTEM || actor.role === "ADMIN") return {};
	return {
		OR: [
			{ instructor: { username: actor.username } },
			{ enrollments: { some: { username: actor.username, status: "ACTIVE" } } },
		],
	};
}

/**
 * Prisma `where` fragment implementing the same rule as the
 * `course.read-contents` permission.
 */
export function courseContentsWhere(actor: Actor): Prisma.CourseWhereInput {
	return courseWhere(actor);
}

/**
 * Assert user can create course for edition and for instructor.
 */
async function assertCanCreateCourse(
	client: PrismaTx,
	input: Pick<CourseCreate, "edition" | "instructor">,
	opts: ServiceOptsWithoutTx,
	options: { action?: ActionCode; enforceWindow?: boolean } = {},
) {
	const { action = "course.create", enforceWindow = false } = options;

	const edition = await client.edition.findUnique({
		where: { slug: input.edition },
		select: { startDate: true, endDate: true },
	});
	if (!edition) {
		throw new InvalidData({
			edition: [
				{ code: "not-exists", message: m.errors_course_edition_missing() },
			],
		});
	}
	if (
		enforceWindow &&
		!isEditionOpen(edition) &&
		!hasPerm(opts.actor, "course.create-outside-window")
	) {
		throw new InvalidData({
			edition: [
				{ code: "not-allowed", message: m.errors_course_edition_closed() },
			],
		});
	}

	if (!input.instructor && opts.actor === SYSTEM) {
		throw new ImproperBehavior(SYSTEM_TO_INSTRUCTOR_ERROR);
	}

	const instructorUser = await client.user.findUnique({
		where: { username: input.instructor ?? (opts.actor as UserActor).username },
	});
	if (!instructorUser) {
		throw new InvalidData({
			instructor: [
				{ code: "not-exists", message: m.errors_course_invalid_instructor() },
			],
		});
	}

	if (
		!hasPerm(opts.actor, "course.create", {
			instructor: { username: instructorUser.username },
		})
	) {
		throw new NotAllowed(action);
	}

	return { edition, instructor: instructorUser };
}

// The date `actor` joined the course: SYSTEM and anyone without an
// enrollment row (the instructor, or an admin just looking) join at course
// creation; anyone else joins when their own enrollment was created.
function joinedAtFor(row: DbCourse, actor: Actor): Date {
	if (actor === SYSTEM) return row.createdAt;
	const enrollment = row.enrollments.find((e) => e.username === actor.username);
	return enrollment?.createdAt ?? row.createdAt;
}

// Convert a database course record (with its `courseInclude` relations) to the public-facing course type.
function fromDb(row: DbCourse, actor: Actor): Course {
	// Destructured out rather than left in the `...rest` spread: the validator
	// only checks its `returns` schema, it does not strip what the schema
	// doesn't declare, so the raw roster would otherwise still ride along on
	// the returned object under its own name.
	const { enrollments, ...rest } = row;
	return {
		...rest,
		id: row.id,
		instructor: row.instructor,
		enrollmentCount: enrollments.length,
		joinedAt: joinedAtFor(row, actor),
	};
}
