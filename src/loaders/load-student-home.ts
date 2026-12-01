import type { UserActor } from "@/auth/actor";
import { db } from "@/db";
import { loadResultPolicy } from "@/db/result-policy";
import { adjustmentsByResponse, examResult } from "@/services/exam-result";
import { examSchedule, released } from "@/services/exam-state";
import {
	type HomeCourse,
	type HomeEvent,
	type HomeExam,
	type HomeRegrade,
	recentRegrades,
	type StudentHome,
	studentHome,
} from "@/services/student-home";
import { urls } from "@/urls";
import { startOfLocalDay } from "@/utils/schedule-time";
import { loadCourseExceptions } from "./load-exam-exceptions";

/// An open roll call of a course the student takes that they have not checked in to yet.
export interface HomeCheckIn {
	course: HomeCourse;
	closesAt: Date;
}

/**
 * Loads what `actor` takes as a student and builds their home page sections at `now`.
 *
 * Courses the actor teaches are left out. Each course costs one query per
 * kind of data, never one per exam.
 */
export async function loadStudentHome(
	actor: UserActor,
	now: Date,
): Promise<StudentHome & { regrades: HomeRegrade[]; checkIns: HomeCheckIn[] }> {
	const courses = (
		await db.course.findMany({ member: actor.username }, { actor })
	).filter((course) => course.instructor.username !== actor.username);

	const perCourse = await Promise.all(
		courses.map(async (course) => {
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
			};
			const [
				exams,
				attempts,
				feedback,
				sanctions,
				exceptions,
				requests,
				policyOf,
				rollCalls,
			] = await Promise.all([
				db.exam.findMany({ course: course.id }, { actor }),
				db.response.findMany(
					{ course: course.id, author: actor.username, practice: false },
					{ actor },
				),
				db.feedback.findMany(
					{ course: course.id, author: actor.username },
					{ actor },
				),
				db.examAdjustment.findMany(
					{ course: course.id, author: actor.username },
					{ actor },
				),
				loadCourseExceptions(course.id),
				db.regradeRequest.findMany(
					{ course: course.id, author: actor.username },
					{ actor },
				),
				loadResultPolicy(course.id),
				db.rollCall.findMany({ course: course.id }, { actor }),
			]);

			const sanctionsOf = adjustmentsByResponse(sanctions);
			const homeExams: HomeExam[] = exams.map((exam) => {
				const attempt = attempts.find((entry) => entry.exam === exam.slug);
				const schedule = examSchedule(exam, exceptions.get(exam.slug));
				return {
					course: home,
					exam,
					attempt: attempt ?? null,
					author: actor.username,
					exceptions: schedule.exceptions,
					result:
						attempt && released(schedule, now)
							? examResult(
									exam.questions,
									attempt.submissions,
									feedback,
									sanctionsOf.get(attempt.publicId) ?? [],
									policyOf(exam),
								)
							: null,
				};
			});
			const resolved = requests.filter((request) => request.status !== "OPEN");
			const titlesOf = new Map(
				await Promise.all(
					[...new Set(resolved.map((request) => request.exam))].map(
						async (examSlug) =>
							[
								examSlug,
								await db.examQuestion.titles(
									{ course: course.id, exam: examSlug },
									{ actor },
								),
							] as const,
					),
				),
			);
			const regrades: HomeRegrade[] = resolved.flatMap((request) => {
				const exam = exams.find((entry) => entry.slug === request.exam);
				const questionTitle = titlesOf.get(request.exam)?.[request.question];
				return exam
					? [
							{
								course: home,
								exam,
								request,
								...(questionTitle ? { questionTitle } : {}),
							},
						]
					: [];
			});
			// A student reads only their own attendance, so an open roll call
			// with none still waits for them, whatever its meeting's day.
			const checkIns: HomeCheckIn[] = rollCalls
				.filter(
					(r) => r.closesAt > now && Object.keys(r.attendances).length === 0,
				)
				.map((r) => ({ course: home, closesAt: r.closesAt }));
			return { course, home, homeExams, regrades, checkIns };
		}),
	);

	const homeByCourse = new Map(
		perCourse.map(({ course, home }) => [course.id, home]),
	);
	const events =
		courses.length > 0
			? await db.calendarEvent.findMany(
					{
						courseIds: courses.map((course) => course.id),
						from: startOfLocalDay(now),
					},
					{ actor },
				)
			: [];
	const homeEvents: HomeEvent[] = events.flatMap((event) => {
		const course = homeByCourse.get(event.courseId);
		if (!course) return [];
		return [
			{ course, title: event.title, kind: event.kind, startAt: event.startAt },
		];
	});

	return {
		...studentHome(
			perCourse.flatMap(({ homeExams }) => homeExams),
			homeEvents,
			now,
		),
		regrades: recentRegrades(
			perCourse.flatMap(({ regrades }) => regrades),
			now,
		),
		checkIns: perCourse
			.flatMap(({ checkIns }) => checkIns)
			.sort((a, b) => a.closesAt.getTime() - b.closesAt.getTime()),
	};
}
