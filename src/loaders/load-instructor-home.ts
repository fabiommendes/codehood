import type { UserActor } from "@/auth/actor";
import { type Course, db } from "@/db";
import {
	type InstructorHome,
	instructorHome,
	type RegradeQueueItem,
	sortRegradeQueue,
	type TaughtCourse,
	type TaughtEvent,
	type TaughtExam,
} from "@/services/instructor-home";
import type { HomeCourse } from "@/services/student-home";
import { urls } from "@/urls";
import { durationToMinutes, startOfLocalDay } from "@/utils/schedule-time";
import { loadCourseExceptions } from "./load-exam-exceptions";

/**
 * Loads the courses `actor` teaches and builds their home page sections at `now`.
 *
 * Each course costs one query per kind of data, never one per exam or student.
 * The attempts come counted by `db.course.instructorStatistics`: their pending
 * answers, never the answers themselves or the grading passes.
 * Meetings, roll calls and reports are left out when building for `only`.
 *
 * @param only Builds the sections for this course alone, which the caller
 *   has already checked `actor` may manage.
 */
export async function loadInstructorHome(
	actor: UserActor,
	now: Date,
	only?: Course,
): Promise<InstructorHome & { regrades: RegradeQueueItem[] }> {
	const courses = only
		? [only]
		: await db.course.findMany({ instructor: actor.username }, { actor });

	const codes = courses.map((course) => course.discipline.slug);
	const repeated = new Set(
		codes.filter((code, i) => codes.indexOf(code) !== i),
	);

	const statistics = await db.course.instructorStatistics(
		{ courses: courses.map((course) => course.id) },
		{ actor },
	);

	const loaded = await Promise.all(
		courses.map(async (course, index) => {
			const counted = statistics[index];
			if (!counted) throw new Error(`no statistics for course ${course.id}`);
			const ref = {
				discipline: course.discipline.slug,
				instructor: course.instructor.username,
				edition: course.edition.slug,
			};
			const home: HomeCourse = {
				href: urls.course(ref).index(),
				ref,
				code: course.discipline.slug,
				name: course.discipline.name,
				...(repeated.has(course.discipline.slug) && {
					edition: course.edition.slug,
				}),
			};
			const [exams, exceptions] = await Promise.all([
				db.exam.findMany({ course: course.id }, { actor }),
				loadCourseExceptions(course.id),
			]);
			const attemptsOf = new Map(
				counted.exams.map(({ exam, attempts }) => [exam, attempts]),
			);
			const taughtExams: TaughtExam[] = exams.map((exam) => {
				const examExceptions = exceptions.get(exam.slug);
				return {
					course: home,
					exam,
					enrolled: counted.enrolled,
					...(examExceptions !== undefined && { exceptions: examExceptions }),
					attempts: (attemptsOf.get(exam.slug) ?? []).map(
						({ pending, ...attempt }) => ({ attempt, result: { pending } }),
					),
				};
			});
			const [rollCalls, openReports] = only
				? [[], 0]
				: await Promise.all([
						db.rollCall.findMany({ course: course.id }, { actor }),
						db.report.countOpen(course.id, { actor }),
					]);
			const taughtCourse: TaughtCourse = {
				course: home,
				questionsWithProblems: counted.questionsWithProblems,
				openReports,
			};
			const queued = new Map(
				counted.regrades.map(({ exam, ...queue }) => [exam, queue]),
			);
			const regrades: RegradeQueueItem[] = exams.flatMap((exam) => {
				const queue = queued.get(exam.slug);
				return queue ? [{ course: home, exam, ...queue }] : [];
			});
			return { course, home, taughtExams, taughtCourse, regrades, rollCalls };
		}),
	);

	const events =
		only || courses.length === 0
			? []
			: await db.calendarEvent.findMany(
					{
						courseIds: courses.map((course) => course.id),
						from: startOfLocalDay(now),
					},
					{ actor },
				);
	const byCourse = new Map(loaded.map((entry) => [entry.course.id, entry]));
	const taughtEvents: TaughtEvent[] = events.flatMap((event) => {
		const entry = byCourse.get(event.courseId);
		if (!entry) return [];
		const rollCall = entry.rollCalls.find(
			(r) => r.week === event.week && r.timeSlot === event.timeSlot.slug,
		);
		return [
			{
				course: entry.home,
				title: event.title,
				kind: event.kind,
				startAt: event.startAt,
				endsAt: new Date(
					event.startAt.getTime() +
						durationToMinutes(event.timeSlot.duration) * 60_000,
				),
				meeting: {
					discipline: entry.course.discipline.slug,
					course: `${entry.course.instructor.username}_${entry.course.edition.slug}`,
					week: event.week,
					timeSlot: event.timeSlot.slug,
				},
				rollCallClosesAt: rollCall?.closesAt ?? null,
			},
		];
	});

	return {
		...instructorHome(
			loaded.flatMap(({ taughtExams }) => taughtExams),
			loaded.map(({ taughtCourse }) => taughtCourse),
			now,
			taughtEvents,
		),
		regrades: sortRegradeQueue(loaded.flatMap(({ regrades }) => regrades)),
	};
}
