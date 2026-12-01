/**
 * The four fixed sections of the student exam list, and which exams go in
 * each. Pure: the page loads the exams and the student's own exceptions.
 */

import type { Exam } from "@/db";
import { m } from "@/i18n";
import {
	type ExceptionTiming,
	examPhase,
	hiddenFromStudents,
	viewerTiming,
} from "./exam-state";

/** One of the four fixed groups the student exam list renders, empty groups omitted. */
export interface ExamGroup {
	key: "open" | "practice" | "upcoming" | "past";
	label: string;
	exams: Exam[];
}

/** Whether `exam` belongs to the group `key`, per the spec's status/type table. */
function belongsTo(key: ExamGroup["key"], exam: Exam, now: Date): boolean {
	const phase = examPhase(exam, now);
	switch (key) {
		case "open":
			return phase === "open" && exam.type !== "PRACTICE";
		case "practice":
			return exam.type === "PRACTICE" && phase !== "closed";
		case "upcoming":
			return phase === "upcoming" && exam.type !== "PRACTICE";
		case "past":
			return phase === "closed";
	}
}

/** Orders entries within a group by their personal timing, unscheduled exams sorted last. */
function sortGroup<T extends { personal: Exam }>(
	key: ExamGroup["key"],
	entries: T[],
): T[] {
	if (key === "practice") {
		return [...entries].sort((a, b) =>
			a.personal.title.localeCompare(b.personal.title),
		);
	}

	const dirMul = key === "past" ? -1 : 1;
	return [...entries].sort((a, b) => {
		const [x, y] = [a.personal.scheduledAt, b.personal.scheduledAt];
		if (x === null && y === null) return 0;
		if (x === null) return 1;
		if (y === null) return -1;
		return dirMul * (x.getTime() - y.getTime());
	});
}

/** Display order and label for each `ExamGroup` key — never authored, see the spec. */
const GROUP_ORDER: { key: ExamGroup["key"]; label: string }[] = [
	{ key: "open", label: m.exams_group_open() },
	{ key: "practice", label: m.exams_group_practice() },
	{ key: "upcoming", label: m.exams_group_upcoming() },
	{ key: "past", label: m.exams_group_past() },
];

/**
 * Groups exams into the four fixed sections the student exam list renders.
 *
 * Section order fixed (Open, Practice, Upcoming, Past exams and grades), each
 * ordered per the spec's table, empty sections absent. `DRAFT` and `ARCHIVED`
 * exams are dropped here too, not just by the service that narrows what an
 * actor may see, so a draft cannot leak into a student-shaped section if this
 * function is ever reused. Exported as a pure function so the grouping/
 * ordering is unit-testable independent of the database.
 *
 * Membership follows {@link examPhase} at `now`, not the stored status alone:
 * a `SCHEDULED` exam whose window has passed is in "Past", one inside its
 * window is in "Open".
 *
 * With `exceptions` (the viewing student's own, by exam slug), membership and
 * order follow `viewerTiming(exam, exception)`, while the groups still hold
 * the exams themselves.
 */
export function groupExamsForStudent(
	exams: Exam[],
	now: Date = new Date(),
	exceptions: ReadonlyMap<string, ExceptionTiming> = new Map(),
): ExamGroup[] {
	const visible = exams
		.filter((exam) => !hiddenFromStudents(exam.status))
		.map((exam) => ({
			exam,
			personal: viewerTiming(exam, exceptions.get(exam.slug)),
		}));

	const groups: ExamGroup[] = [];
	for (const { key, label } of GROUP_ORDER) {
		const inGroup = sortGroup(
			key,
			visible.filter(({ personal }) => belongsTo(key, personal, now)),
		);
		if (inGroup.length > 0) {
			groups.push({ key, label, exams: inGroup.map(({ exam }) => exam) });
		}
	}
	return groups;
}
