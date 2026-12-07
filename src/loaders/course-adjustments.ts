import type { Actor } from "@/auth/actor";
import type { CourseId } from "@/core/schemas/base";
import { db, type ExamAdjustment } from "@/db";
import { type AdjustmentOp, reducesGrade } from "@/services/exam-result";

/// What the page lists: sanctions only, or every adjustment.
export type AdjustmentKind = "sanctions" | "all";
/// Which adjustments the page lists by state.
export type AdjustmentStatus = "active" | "revoked" | "all";

/// The filters of the course adjustments page, read from its query string.
export interface AdjustmentFilters {
	kind: AdjustmentKind;
	status: AdjustmentStatus;
	/// The username of the student the list is narrowed to, or `null` for everyone.
	student: string | null;
}

/// The part of an adjustment the filters read.
interface Filterable {
	id: number;
	author: string;
	op: AdjustmentOp;
	value: string;
	createdAt: Date;
	revokedAt: Date | null;
}

/** Whether the adjustment is a sanction: one that lowers the grade, see {@link reducesGrade}. */
export function isSanction(adjustment: Pick<Filterable, "op" | "value">) {
	return reducesGrade(adjustment);
}

/** The filters in `params`: active sanctions of every student unless the query says otherwise. */
export function parseAdjustmentFilters(
	params: URLSearchParams,
): AdjustmentFilters {
	const kind = params.get("kind");
	const status = params.get("status");
	return {
		kind: kind === "all" ? "all" : "sanctions",
		status: status === "revoked" || status === "all" ? status : "active",
		student: params.get("student") || null,
	};
}

/** The adjustments `filters` let through, the most recent first. */
export function filterAdjustments<T extends Filterable>(
	adjustments: readonly T[],
	filters: AdjustmentFilters,
): T[] {
	return adjustments
		.filter(
			(entry) =>
				(filters.kind === "all" || isSanction(entry)) &&
				(filters.status === "all" ||
					(filters.status === "active") === (entry.revokedAt === null)) &&
				(filters.student === null || entry.author === filters.student),
		)
		.sort(
			(a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
		);
}

/** How many active sanctions each student has; students without any are left out. */
export function countActiveSanctions(
	adjustments: readonly Filterable[],
): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const entry of adjustments) {
		if (entry.revokedAt !== null || !isSanction(entry)) continue;
		counts[entry.author] = (counts[entry.author] ?? 0) + 1;
	}
	return counts;
}

/// An adjustment of the course with the names the page shows beside it.
export interface CourseAdjustment {
	entry: ExamAdjustment;
	/// The student's name, or their username when they are no longer enrolled.
	student: string;
	/// The title of the exam.
	exam: string;
	/// The title of the question the adjustment hits, or `null` for the whole exam.
	question: string | null;
}

/**
 * Reads every adjustment of the course, revoked ones included, with the names the page shows.
 *
 * Staff only: the adjustments service refuses anyone else the private fields.
 */
export async function loadCourseAdjustments(
	course: CourseId,
	actor: Actor,
): Promise<CourseAdjustment[]> {
	const opts: { actor: Actor } = { actor };
	const [adjustments, exams, students] = await Promise.all([
		db.examAdjustment.findMany({ course, revoked: true }, opts),
		db.exam.findMany({ course }, opts),
		db.enrollment.findMany({ course }, opts),
	]);
	const slugs = [
		...new Set(adjustments.flatMap(({ question }) => question ?? [])),
	];
	const questions =
		slugs.length === 0
			? []
			: await db.question.findMany({ course, public: false, slugs }, opts);
	const examTitles = new Map(exams.map((exam) => [exam.slug, exam.title]));
	const questionTitles = new Map(
		questions.map((stored) => [
			stored.slug,
			stored.question.title ?? stored.slug,
		]),
	);
	const names = new Map(
		students.map((student) => [student.username, student.name]),
	);
	return adjustments.flatMap((entry) =>
		"notes" in entry
			? [
					{
						entry,
						student: names.get(entry.author) ?? entry.author,
						exam: examTitles.get(entry.exam) ?? entry.exam,
						question:
							entry.question === null
								? null
								: (questionTitles.get(entry.question) ?? entry.question),
					},
				]
			: [],
	);
}
