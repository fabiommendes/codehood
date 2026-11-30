/**
 * When the schedule offers to open a meeting's roll call, and when it offers a
 * student the check-in.
 *
 * Check-in needs the code projected in class, so a roll call only makes sense
 * on the meeting's own day. Opening one is still possible through the API at
 * any time; this rule only decides where the schedule shows the button.
 *
 * Checking in, on the other hand, follows the roll call alone: while it is
 * open, the student is offered the check-in whatever the meeting's day and
 * whether or not they were counted absent before.
 */
import { localDateOf, SERVER_TZ } from "@/utils/schedule-time";

/**
 * Whether a meeting's roll call may be opened at `now`: from the start of the
 * meeting's local day in `zone` until the meeting ends.
 *
 * @example
 * // A meeting on Friday 14:00-18:00 in São Paulo, seen on Friday at 11:50.
 * rollCallOpenable(
 *   { startAt: new Date("2026-10-16T17:00Z"), endAt: new Date("2026-10-16T21:00Z") },
 *   new Date("2026-10-16T14:50Z"),
 *   "America/Sao_Paulo",
 * ); // true
 */
export function rollCallOpenable(
	meeting: { startAt: Date; endAt: Date },
	now: Date,
	zone: string = SERVER_TZ,
): boolean {
	return (
		localDateOf(meeting.startAt, zone) === localDateOf(now, zone) &&
		now < meeting.endAt
	);
}

/**
 * The meetings, as `<week>/<timeSlot>`, whose roll call is open at `now` and
 * holds no attendance of the student reading it.
 *
 * Takes roll calls as a student reads them, with their own attendance only.
 *
 * @example
 * pendingCheckIns(
 *   [{ week: 3, timeSlot: "mon", closesAt: new Date("2026-10-16T15:00Z"), attendances: {} }],
 *   new Date("2026-10-16T14:50Z"),
 * ); // Set { "3/mon" }
 */
export function pendingCheckIns(
	rollCalls: readonly {
		week: number;
		timeSlot: string;
		closesAt: Date;
		attendances: Readonly<Record<string, unknown>>;
	}[],
	now: Date,
): Set<string> {
	return new Set(
		rollCalls
			.filter(
				(r) => r.closesAt > now && Object.keys(r.attendances).length === 0,
			)
			.map((r) => `${r.week}/${r.timeSlot}`),
	);
}
