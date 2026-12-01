/**
 * Properties of the exam timing rules in `src/services/exam-state.ts`.
 *
 * The example cases live in `exam-state.spec.ts`; here random exams, exceptions
 * and attempts are drawn with dates a few hours apart, so class windows,
 * makeups and attempts overlap, and `now` often lands exactly on a window edge
 * (every date sits on a whole minute, and `now` is a whole minute moved by
 * -1, 0 or +1 ms).
 *
 * The release invariant of `dev/models/exam-lifecycle` (NobodyAnswersAfterRelease)
 * holds for an `EXAM` only through the release protocol: `resultsReleased`
 * trusts `gradesReleasedAt`, and it is {@link gradeReleaseBlocker} that keeps
 * the instructor from setting it while a window is open. The properties check
 * the invariant on exams released that way.
 */

import { expect, test } from "@playwright/test";
import fc from "fast-check";
import type { Duration } from "@/core/schemas/base";
import {
	type AttemptTiming,
	answeredAfterDeadline,
	attemptDeadline,
	attemptOf,
	attemptState,
	type BaseTiming,
	canReopenAttempt,
	type ExamPhase,
	type ExamSchedule,
	type ExamTiming,
	type ExceptionTiming,
	examPhase,
	examSchedule,
	gradeReleaseBlocker,
	hiddenFromStudents,
	lastWindowEnd,
	openExceptionCount,
	openWindowAuthors,
	personalTiming,
	previewAttemptState,
	previewTiming,
	released,
	releaseMoment,
	resultsReleased,
	timingFor,
	windowEnd,
} from "@/services/exam-state";

const MINUTE = 60_000;
const START = new Date("2026-03-10T10:00:00Z").getTime();

/// Fixed seed so a failure reproduces; a hundred cases per property keeps the file to a few seconds.
const OPTIONS = { seed: 20261125, numRuns: 100 };

const types = ["PRACTICE", "QUIZ", "EXAM"] as const;
const statuses = [
	"DRAFT",
	"ARCHIVED",
	"SCHEDULED",
	"ONGOING",
	"COMPLETED",
] as const;

/// `START` moved by `minutes` and `ms`.
function at(minutes: number, ms = 0): Date {
	return new Date(START + minutes * MINUTE + ms);
}

function minutesOf(length: Duration | null): number {
	return length ? (length.hours ?? 0) * 60 + (length.minutes ?? 0) : 0;
}

/// A duration in any of the shapes the schema accepts, the empty one (zero minutes) included.
const durationArb: fc.Arbitrary<Duration> = fc.oneof(
	fc.record({ minutes: fc.integer({ min: 0, max: 180 }) }),
	fc.record({
		hours: fc.integer({ min: 0, max: 3 }),
		minutes: fc.integer({ min: 0, max: 59 }),
	}),
	fc.record({ hours: fc.integer({ min: 0, max: 3 }) }),
	fc.constant({}),
);

/// A whole minute within ten hours of `START`.
const momentArb = fc.integer({ min: -600, max: 600 }).map((m) => at(m));

/// Any instant near the windows, often exactly on a minute or one ms off it.
const nowArb = fc
	.tuple(fc.integer({ min: -900, max: 900 }), fc.constantFrom(-1, 0, 0, 1))
	.map(([minutes, ms]) => at(minutes, ms));

/// A release moment, half the time late enough that most windows have closed, so the release protocol often allows it.
const releaseArb = fc.oneof(
	nowArb,
	fc.integer({ min: 300, max: 1200 }).map((minutes) => at(minutes)),
);

const option = <T>(arb: fc.Arbitrary<T>) =>
	fc.option(arb, { nil: null, freq: 3 });

const timingArb: fc.Arbitrary<ExamTiming> = fc.record({
	type: fc.constantFrom(...types),
	status: fc.constantFrom(...statuses),
	scheduledAt: option(momentArb),
	duration: option(durationArb),
	extraTime: option(durationArb),
	gradesReleasedAt: option(momentArb),
});

const exceptionArb: fc.Arbitrary<ExceptionTiming> = fc.record({
	extraTime: option(durationArb),
	scheduledAt: option(momentArb),
	dropped: fc.boolean(),
});

const exceptionsArb = fc.array(exceptionArb, { maxLength: 4 });

const attemptArb: fc.Arbitrary<AttemptTiming> = fc.record({
	createdAt: momentArb,
	acceptingSubmissions: fc.boolean(),
	preview: fc.boolean(),
});

/// The schedule of `exam` with `exceptions` held by `u0`, `u1`, ...
function sched(
	exam: BaseTiming,
	exceptions: readonly ExceptionTiming[],
): ExamSchedule {
	return examSchedule(
		exam,
		new Map(exceptions.map((entry, index) => [`u${index}`, entry])),
	);
}

/// Every student whose window counts for the release: one with no exception, and each exception holder who did not drop.
function counted(
	exceptions: readonly ExceptionTiming[],
): (ExceptionTiming | null)[] {
	return [null, ...exceptions.filter((exception) => !exception.dropped)];
}

const PHASE_RANK: Record<ExamPhase, number> = {
	draft: -1,
	archived: -1,
	upcoming: 0,
	open: 1,
	closed: 2,
};

const answering = (phase: ExamPhase) =>
	phase === "upcoming" || phase === "open";

// ---------------------------------------------------------------------------
// examPhase and windowEnd
// ---------------------------------------------------------------------------

test("examPhase: as now moves forward the phase never moves back (property)", () => {
	fc.assert(
		fc.property(timingArb, nowArb, nowArb, (exam, a, b) => {
			const [early, late] = a <= b ? [a, b] : [b, a];
			const before = examPhase(exam, early);
			const after = examPhase(exam, late);
			if (PHASE_RANK[before] < 0) {
				expect(after).toBe(before);
			} else {
				expect(PHASE_RANK[after]).toBeGreaterThanOrEqual(PHASE_RANK[before]);
			}
		}),
		OPTIONS,
	);
});

test("examPhase: the stored status alone decides DRAFT, ARCHIVED, COMPLETED and PRACTICE (property)", () => {
	fc.assert(
		fc.property(timingArb, nowArb, (exam, now) => {
			const phase = examPhase(exam, now);
			if (exam.status === "DRAFT") expect(phase).toBe("draft");
			else if (exam.status === "ARCHIVED") expect(phase).toBe("archived");
			else if (exam.status === "COMPLETED") expect(phase).toBe("closed");
			else if (exam.type === "PRACTICE") expect(phase).toBe("open");
		}),
		OPTIONS,
	);
});

// The window is closed on both ends: `now === windowEnd` is still `open`
// (the code closes strictly after the end, as `exam-state.spec.ts` pins).
test("examPhase: a dated SCHEDULED exam is open exactly in [scheduledAt, windowEnd] (property)", () => {
	fc.assert(
		fc.property(
			timingArb.filter(
				(exam) =>
					exam.status === "SCHEDULED" &&
					exam.type !== "PRACTICE" &&
					exam.scheduledAt !== null,
			),
			nowArb,
			(exam, now) => {
				const start = exam.scheduledAt as Date;
				const end = windowEnd(exam);
				const expected: ExamPhase =
					now < start ? "upcoming" : end && now > end ? "closed" : "open";
				expect(examPhase(exam, now)).toBe(expected);
			},
		),
		OPTIONS,
	);
});

test("examPhase: a non-PRACTICE ONGOING exam is open until its window end, or forever without one (property)", () => {
	fc.assert(
		fc.property(
			timingArb.filter(
				(exam) => exam.status === "ONGOING" && exam.type !== "PRACTICE",
			),
			nowArb,
			(exam, now) => {
				const end = windowEnd(exam);
				expect(examPhase(exam, now)).toBe(end && now > end ? "closed" : "open");
			},
		),
		OPTIONS,
	);
});

test("windowEnd: scheduledAt + duration + extraTime, never before scheduledAt + duration (property)", () => {
	fc.assert(
		fc.property(timingArb, (exam) => {
			const end = windowEnd(exam);
			if (!exam.scheduledAt || !exam.duration) {
				expect(end).toBeNull();
				return;
			}
			const base =
				exam.scheduledAt.getTime() + minutesOf(exam.duration) * MINUTE;
			expect(end?.getTime()).toBe(base + minutesOf(exam.extraTime) * MINUTE);
			expect(end?.getTime()).toBeGreaterThanOrEqual(base);
		}),
		OPTIONS,
	);
});

// ---------------------------------------------------------------------------
// personalTiming and previewTiming
// ---------------------------------------------------------------------------

test("personalTiming: no exception, or a PRACTICE exam, keeps the class timing (property)", () => {
	fc.assert(
		fc.property(timingArb, exceptionArb, (exam, exception) => {
			expect(personalTiming(exam, null)).toEqual(exam);
			if (exam.type === "PRACTICE") {
				expect(personalTiming(exam, exception)).toEqual(exam);
			}
		}),
		OPTIONS,
	);
});

test("personalTiming: leaves the exam and the exception untouched (property)", () => {
	fc.assert(
		fc.property(timingArb, exceptionArb, (exam, exception) => {
			const examCopy = structuredClone(exam);
			const exceptionCopy = structuredClone(exception);
			personalTiming(exam, exception);
			expect(exam).toEqual(examCopy);
			expect(exception).toEqual(exceptionCopy);
		}),
		OPTIONS,
	);
});

test("personalTiming: an empty exception changes neither the phase nor the window (property)", () => {
	fc.assert(
		fc.property(timingArb, nowArb, (exam, now) => {
			const personal = personalTiming(exam, {
				extraTime: null,
				scheduledAt: null,
			});
			expect(examPhase(personal, now)).toBe(examPhase(exam, now));
			expect(windowEnd(personal)).toEqual(windowEnd(exam));
		}),
		OPTIONS,
	);
});

test("personalTiming: extra time alone adds its minutes to the window and keeps the status (property)", () => {
	fc.assert(
		fc.property(timingArb, option(durationArb), (exam, extraTime) => {
			fc.pre(exam.type !== "PRACTICE");
			const personal = personalTiming(exam, { extraTime, scheduledAt: null });
			expect(personal.status).toBe(exam.status);
			expect(personal.scheduledAt).toEqual(exam.scheduledAt);
			const classEnd = windowEnd(exam);
			const ownEnd = windowEnd(personal);
			if (!classEnd) {
				expect(ownEnd).toBeNull();
				return;
			}
			expect(ownEnd?.getTime()).toBe(
				classEnd.getTime() + minutesOf(extraTime) * MINUTE,
			);
		}),
		OPTIONS,
	);
});

test("personalTiming: extra time never closes a window earlier than the class's (property)", () => {
	fc.assert(
		fc.property(
			timingArb,
			option(durationArb),
			nowArb,
			(exam, extraTime, now) => {
				const personal = personalTiming(exam, { extraTime, scheduledAt: null });
				if (examPhase(personal, now) === "closed") {
					expect(examPhase(exam, now)).toBe("closed");
				}
			},
		),
		OPTIONS,
	);
});

test("personalTiming: a makeup reopens a visible exam as SCHEDULED at its own date, for at least the exam's duration (property)", () => {
	fc.assert(
		fc.property(timingArb, exceptionArb, momentArb, (exam, exception, date) => {
			fc.pre(exam.type !== "PRACTICE");
			const makeup = { ...exception, scheduledAt: date };
			const personal = personalTiming(exam, makeup);
			expect(personal.scheduledAt).toEqual(date);
			expect(personal.status).toBe(
				hiddenFromStudents(exam.status) ? exam.status : "SCHEDULED",
			);
			const end = windowEnd(personal);
			if (!exam.duration) {
				expect(end).toBeNull();
				return;
			}
			expect(end?.getTime()).toBe(
				date.getTime() +
					(minutesOf(exam.duration) +
						minutesOf(exam.extraTime) +
						minutesOf(exception.extraTime)) *
						MINUTE,
			);
			expect(end?.getTime()).toBeGreaterThanOrEqual(
				date.getTime() + minutesOf(exam.duration) * MINUTE,
			);
		}),
		OPTIONS,
	);
});

test("personalTiming: a hidden exam stays hidden whatever the exception (property)", () => {
	fc.assert(
		fc.property(timingArb, exceptionArb, nowArb, (exam, exception, now) => {
			fc.pre(hiddenFromStudents(exam.status));
			const personal = personalTiming(exam, exception);
			expect(personal.status).toBe(exam.status);
			expect(attemptState(personal, null, now)).toEqual({
				kind: "not-open",
				opensAt: null,
			});
		}),
		OPTIONS,
	);
});

test("previewTiming: the simulation is open at any moment and timed from the attempt's start (property)", () => {
	fc.assert(
		fc.property(timingArb, attemptArb, nowArb, (exam, attempt, now) => {
			const preview = previewTiming(exam);
			expect(examPhase(preview, now)).toBe("open");
			expect(windowEnd(preview)).toBeNull();
			const deadline = attemptDeadline(preview, attempt);
			if (!exam.duration) {
				expect(deadline).toBeNull();
			} else {
				expect(deadline?.getTime()).toBe(
					attempt.createdAt.getTime() +
						(minutesOf(exam.duration) + minutesOf(exam.extraTime)) * MINUTE,
				);
			}
			const state = previewAttemptState(exam, attempt, now);
			expect(["can-start", "in-progress", "results"]).toContain(state.kind);
		}),
		OPTIONS,
	);
});

// ---------------------------------------------------------------------------
// attemptDeadline, answeredAfterDeadline, attemptState
// ---------------------------------------------------------------------------

test("attemptDeadline: the class window end when there is one, else createdAt + window, else none (property)", () => {
	fc.assert(
		fc.property(timingArb, attemptArb, (exam, attempt) => {
			const deadline = attemptDeadline(exam, attempt);
			const end = windowEnd(exam);
			if (end) expect(deadline).toEqual(end);
			else if (!exam.duration) expect(deadline).toBeNull();
			else
				expect(deadline?.getTime()).toBe(
					attempt.createdAt.getTime() +
						(minutesOf(exam.duration) + minutesOf(exam.extraTime)) * MINUTE,
				);
		}),
		OPTIONS,
	);
});

test("answeredAfterDeadline: late exactly when strictly after attemptDeadline (property)", () => {
	fc.assert(
		fc.property(timingArb, attemptArb, nowArb, (exam, attempt, answeredAt) => {
			const deadline = attemptDeadline(exam, attempt);
			expect(answeredAfterDeadline(deadline, answeredAt)).toBe(
				deadline !== null && answeredAt.getTime() > deadline.getTime(),
			);
		}),
		OPTIONS,
	);
});

test("attemptState: an open, accepting attempt is in progress exactly when an answer now would not be late (property)", () => {
	fc.assert(
		fc.property(timingArb, attemptArb, nowArb, (exam, attempt, now) => {
			fc.pre(examPhase(exam, now) === "open" && attempt.acceptingSubmissions);
			const deadline = attemptDeadline(exam, attempt);
			const state = attemptState(exam, attempt, now);
			expect(state.kind === "in-progress").toBe(
				!answeredAfterDeadline(deadline, now),
			);
			if (state.kind === "in-progress")
				expect(state.deadline).toEqual(deadline);
		}),
		OPTIONS,
	);
});

test("attemptState: each kind appears only in the phase the docs give it (property)", () => {
	fc.assert(
		fc.property(
			timingArb,
			fc.option(attemptArb, { nil: null }),
			nowArb,
			fc.option(fc.boolean(), { nil: undefined }),
			(exam, attempt, now, releasedFlag) => {
				const phase = examPhase(exam, now);
				const state = attemptState(exam, attempt, now, {
					...(releasedFlag !== undefined && { released: releasedFlag }),
				});
				switch (state.kind) {
					case "not-open":
						expect(["upcoming", "draft", "archived"]).toContain(phase);
						expect(state.opensAt).toEqual(
							phase === "upcoming" ? exam.scheduledAt : null,
						);
						break;
					case "can-start":
						expect(phase).toBe("open");
						expect(attempt).toBeNull();
						break;
					case "in-progress":
						expect(phase).toBe("open");
						expect(attempt?.acceptingSubmissions).toBe(true);
						break;
					case "missed":
						expect(phase).toBe("closed");
						expect(attempt).toBeNull();
						break;
					case "submitted":
					case "results":
						expect(attempt).not.toBeNull();
						expect(["open", "closed"]).toContain(phase);
						expect(state.kind === "results").toBe(
							releasedFlag ?? resultsReleased(exam, now),
						);
						break;
				}
			},
		),
		OPTIONS,
	);
});

test("canReopenAttempt: only while the personal window is open or upcoming and the attempt's deadline has not passed (property)", () => {
	fc.assert(
		fc.property(
			timingArb,
			option(exceptionArb),
			attemptArb,
			nowArb,
			(exam, exception, attempt, now) => {
				const personal = attempt.preview
					? previewTiming(exam)
					: personalTiming(exam, exception);
				const deadline = attemptDeadline(personal, attempt);
				expect(canReopenAttempt(exam, exception, attempt, now)).toBe(
					["open", "upcoming"].includes(examPhase(personal, now)) &&
						!answeredAfterDeadline(deadline, now),
				);
			},
		),
		OPTIONS,
	);
});

// ---------------------------------------------------------------------------
// Release
// ---------------------------------------------------------------------------

test("resultsReleased: once released, a fixed schedule stays released (property)", () => {
	fc.assert(
		fc.property(
			timingArb,
			exceptionsArb,
			nowArb,
			nowArb,
			(exam, exceptions, a, b) => {
				const [early, late] = a <= b ? [a, b] : [b, a];
				if (resultsReleased(exam, early, exceptions)) {
					expect(resultsReleased(exam, late, exceptions)).toBe(true);
				}
			},
		),
		OPTIONS,
	);
});

test("openExceptionCount: counts the non-dropped exceptions still upcoming or open, as openWindowAuthors lists them (property)", () => {
	fc.assert(
		fc.property(timingArb, exceptionsArb, nowArb, (exam, exceptions, now) => {
			const schedule = sched(exam, exceptions);
			const expected = exceptions.filter(
				(exception) =>
					!exception.dropped &&
					answering(examPhase(personalTiming(exam, exception), now)),
			).length;
			expect(openExceptionCount(schedule, now)).toBe(expected);
			expect(openWindowAuthors(schedule, now)).toHaveLength(expected);
		}),
		OPTIONS,
	);
});

test("gradeReleaseBlocker: an unreleased EXAM may be released exactly when a QUIZ with its timing would release on its own (property)", () => {
	fc.assert(
		fc.property(timingArb, exceptionsArb, nowArb, (timing, exceptions, now) => {
			const exam = { ...timing, type: "EXAM" as const, gradesReleasedAt: null };
			const quiz = { ...exam, type: "QUIZ" as const };
			const blocker = gradeReleaseBlocker(exam, [], now, exceptions);
			expect(blocker === null).toBe(resultsReleased(quiz, now, exceptions));
			expect(blocker === "exception-open").toBe(
				examPhase(exam, now) === "closed" &&
					openExceptionCount(sched(exam, exceptions), now) > 0,
			);
		}),
		OPTIONS,
	);
});

/// Checks NobodyAnswersAfterRelease at `now`: no counted student can start, answer or reopen. Collects the breaches so one `expect` reports them all.
function expectNobodyAnswers(
	exam: BaseTiming,
	exceptions: readonly ExceptionTiming[],
	attempt: AttemptTiming,
	now: Date,
): void {
	const schedule = sched(exam, exceptions);
	const studentAttempt = { ...attempt, preview: false };
	const breaches: string[] = [];
	for (const author of [null, ...schedule.exceptions.keys()]) {
		const exception = author ? schedule.exceptions.get(author) : undefined;
		if (exception?.dropped) continue;
		const who = author ?? "a student with no exception";
		const phase = examPhase(timingFor(schedule, author), now);
		if (answering(phase)) breaches.push(`${who}: phase ${phase}`);
		if (canReopenAttempt(exam, exception ?? null, studentAttempt, now)) {
			breaches.push(`${who}: can reopen`);
		}
		for (const held of [null, studentAttempt]) {
			const { kind } = attemptOf(schedule, author, held, now);
			if (kind === "can-start" || kind === "in-progress") {
				breaches.push(`${who}: ${kind}`);
			}
		}
	}
	expect(breaches).toEqual([]);
}

test("NobodyAnswersAfterRelease: an EXAM released when gradeReleaseBlocker allowed it lets no one answer afterwards (property)", () => {
	fc.assert(
		fc.property(
			timingArb,
			exceptionsArb,
			releaseArb,
			fc.integer({ min: 0, max: 1200 }),
			attemptArb,
			(timing, exceptions, releaseAt, later, attempt) => {
				const exam = {
					...timing,
					type: "EXAM" as const,
					gradesReleasedAt: null,
				};
				fc.pre(gradeReleaseBlocker(exam, [], releaseAt, exceptions) === null);
				const releasedExam = { ...exam, gradesReleasedAt: releaseAt };
				const now = new Date(releaseAt.getTime() + later * MINUTE);
				expect(released(sched(releasedExam, exceptions), now)).toBe(true);
				expectNobodyAnswers(releasedExam, exceptions, attempt, now);
			},
		),
		OPTIONS,
	);
});

test("NobodyAnswersAfterRelease: a QUIZ releases only once no counted student can answer (property)", () => {
	fc.assert(
		fc.property(
			timingArb,
			exceptionsArb,
			releaseArb,
			attemptArb,
			(timing, exceptions, now, attempt) => {
				const quiz = { ...timing, type: "QUIZ" as const };
				fc.pre(resultsReleased(quiz, now, exceptions));
				expectNobodyAnswers(quiz, exceptions, attempt, now);
			},
		),
		OPTIONS,
	);
});

test("releaseMoment: a QUIZ releases at lastWindowEnd, and only once it passed (property)", () => {
	fc.assert(
		fc.property(timingArb, exceptionsArb, nowArb, (timing, exceptions, now) => {
			const schedule = sched({ ...timing, type: "QUIZ" }, exceptions);
			const moment = releaseMoment(schedule, now);
			if (moment === null) return;
			expect(moment).toEqual(lastWindowEnd(schedule));
			expect(moment.getTime()).toBeLessThanOrEqual(now.getTime());
		}),
		OPTIONS,
	);
});

// Weakened: an EXAM the instructor COMPLETED by hand is `closed` before its
// window ends, so it may be released before `lastWindowEnd`; the property
// covers exams closed by the clock.
test("releaseMoment: an EXAM released through gradeReleaseBlocker, closed by the clock, releases no earlier than lastWindowEnd (property)", () => {
	fc.assert(
		fc.property(
			timingArb.filter((exam) => exam.status !== "COMPLETED"),
			exceptionsArb,
			releaseArb,
			fc.integer({ min: 0, max: 1200 }),
			(timing, exceptions, releaseAt, later) => {
				const exam = {
					...timing,
					type: "EXAM" as const,
					gradesReleasedAt: null,
				};
				fc.pre(gradeReleaseBlocker(exam, [], releaseAt, exceptions) === null);
				const schedule = sched(
					{ ...exam, gradesReleasedAt: releaseAt },
					exceptions,
				);
				const now = new Date(releaseAt.getTime() + later * MINUTE);
				const moment = releaseMoment(schedule, now);
				expect(moment).toEqual(releaseAt);
				const last = lastWindowEnd(schedule);
				if (last) expect(releaseAt.getTime()).toBeGreaterThan(last.getTime());
			},
		),
		OPTIONS,
	);
});

test("lastWindowEnd: no earlier than any counted window, and null when one of them has no end (property)", () => {
	fc.assert(
		fc.property(timingArb, exceptionsArb, (exam, exceptions) => {
			const last = lastWindowEnd(sched(exam, exceptions));
			const ends = counted(exceptions).map((exception) =>
				windowEnd(personalTiming(exam, exception)),
			);
			if (ends.some((end) => end === null)) {
				expect(last).toBeNull();
				return;
			}
			const latest = Math.max(...ends.map((end) => (end as Date).getTime()));
			expect(last?.getTime()).toBe(latest);
		}),
		OPTIONS,
	);
});

test("hiddenFromStudents: exactly DRAFT and ARCHIVED (property)", () => {
	fc.assert(
		fc.property(fc.constantFrom(...statuses), (status) => {
			expect(hiddenFromStudents(status)).toBe(
				status === "DRAFT" || status === "ARCHIVED",
			);
		}),
		OPTIONS,
	);
});
